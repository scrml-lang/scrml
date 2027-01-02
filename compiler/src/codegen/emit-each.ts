/* SPDX-License-Identifier: MIT
 *
 * S130 HU-1 iteration Landing 1 — `<each>` element codegen (SPEC §17.X NEW).
 *
 * Mirrors the engine-decl + match-block codegen pattern:
 *   - emitEachMountHtml(node, ctx)      — per-each static placeholder in HTML
 *   - emitEachBodyRenderForFile(...)    — per-each render function + dispatcher
 *
 * Per Q3 RE-RATIFICATION, per-item element openers admit SPEC §4.14
 * `:`-shorthand body for single-expression bodies. The template walk
 * inside `templateChildren` honors both bare-body and `:`-shorthand
 * per-item element shapes.
 *
 * Two iteration shapes per Q6 ratification:
 *   - <each in=@cell ...>  — collection iteration (subscribes to @cell)
 *   - <each of=N ...>      — count iteration (range emission; @. = index)
 *
 * The optional `<empty>` sub-element (per Q4 ratification) provides
 * fallback content rendered when the collection is empty or count is 0.
 *
 * The optional `as name` override (per Q6 ratification) binds the current
 * iteration value to a meaningful name in the body scope (aliased with @.).
 *
 * `key=` inference (per Q5 ratification):
 *   - Items with a `.id` field → auto-infer `key=item.id`
 *   - No-id items → W-EACH-KEY-001 info-lint at lint stage; runtime falls
 *     back to positional index
 *   - <each of=N> defaults to `key=@.` (the index itself)
 *   - Explicit `key=expr` overrides; `key=__index__` is the canonical
 *     suppress-lint sentinel for "positional intentional"
 *
 * Runtime primitives consumed (existing — runtime-template.js):
 *   - `_scrml_reconcile_list(container, items, keyFn, createFn)` — keyed
 *     list reconciliation
 *   - `_scrml_effect_static(fn)` — fire on dep change
 *   - `_scrml_reactive_get(name)` — read cell with auto-dep-tracking
 */

import { commentText } from "./comment-text.ts";
import type { CompileContext } from "./context.ts";
import { colorActiveHandler, recordListenerSource, activeHandlerStatementListColor } from "./js-async-analysis.ts";
import { guardDetachedListener } from "./detached-listener.ts";
import type { EncodingContext } from "./context.ts";
import type { EngineRewriteCtx } from "./emit-control-flow.ts";

/** S469 — lazy (emit-control-flow imports this module's dependents): see `hasFailableMatchStamp`. */
function hasFailableMatchStamp(node: unknown): boolean {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return (require("./emit-control-flow.ts") as { hasFailableMatchStamp: (n: unknown) => boolean }).hasFailableMatchStamp(node);
}
import { emitStringFromTree } from "../expression-parser.ts";
import { sliceTemplateText } from "../interpolation-extent.ts";
import { isRcdataElement } from "../html-elements.js";
import { ifChainChildNodes } from "../ast-if-chain.js";
import { CGError } from "./errors.ts";
import { recordRefusedLowering, refuseElementLowering, refuseRawContentLowering, refuseStaticAttrWrite, refuseUnloweredElseChain, refuseIfOnUngatedHost } from "./refused-lowering-errors.ts";
import { ENGINE_IN_ROW_CODE, ENGINE_IN_ROW_REFUSED, ENGINE_HOST_SPAN, engineInEachRowMessage, engineInEachEmptyMessage } from "../engine-in-each-row.ts";
import {
  classifyInterpolatedAttrSink,
  interpolatedAttrSinkMessage,
  ATTR_INTERP_EXECUTABLE_CODE,
  attrSinkKey,
} from "../attr-injection-sink.ts";
import { dataAttrWriteGuard, dynamicUrlAttrNeedsGuard, guardedAttrWrite, quotedUrlAttrNeedsGuard, refuseExecutableDataWrite, urlGuardTarget, wrapUrlGuard } from "./url-attr-guard.ts";
// The markup-return detection (same-file + the transitive fixpoint) lives in one
// shared module so codegen and module-resolver.js classify identically — an
// IMPORTED markup fn is flagged on its export-registry entry and mounts across
// files exactly like a same-file one (g-each-nested-markup-interp-stringifies
// residual 2). `interpMayYieldNode` is the interp-site discriminant reused below.
import {
  collectMarkupReturningFnNames,
  interpMayYieldNode,
  resolveImportedMarkupLocalNames,
} from "../markup-return-scan.js";
import { nsId } from "./chunk-namespace.ts";
import { lowerEqualityOps } from "./string-equality-lowering.ts";
import { rawContentDomLines, isRawContentElement } from "../raw-content-encode.ts";

// ---------------------------------------------------------------------------
// Bug 62 (S156, §51.0.G / §51.0.G.1 / §51.0.S) — engine `.advance(.X)` (state
// AND message plane) and `@engine = .X` direct-write inside a Tier-1 `<each>`
// per-item event handler.
//
// The per-item event-handler emission (renderTemplateAttrToJs case (2)) used
// to route the handler value through `rewriteIterValueExpr` ONLY — iter-scope
// lowering with NO engine awareness. So `@phase.advance(.Active)` and
// `@phase = .Active` survived RAW into the emitted handler body → invalid JS
// (`E-CODEGEN-INVALID-LOGIC: Unexpected character '@'`).
//
// This carrier threads the file's engine codegen context (built once in
// emitEachBodyRenderForFile from `ctx.fileAST`, mirroring emit-event-wiring.ts)
// down to the per-item handler emitter so engine transitions lower through the
// SAME canonical machinery the non-each path uses:
//   - `.advance(.X)` (call)   → parseExprToNode → emitExprField(C13 arm) →
//                               `_scrml_engine_advance(...)` (state plane) /
//                               `_scrml_engine_dispatch_message(...)` (message plane)
//   - `@engine = .X` (assign) → rewriteBlockBody(engineRewriteCtx) →
//                               `_scrml_engine_direct_set(...)`
// (`emitAssign` has NO engine-binding interception, so the assign form MUST
// take the rewriteBlockBody path — same split emit-event-wiring.ts uses.)
//
// Composition with iter-scope: the two rewrites target DISJOINT `@`-forms —
// `@.field` / `as`-name are iter-locals (lowered to `col`/`col.field` BEFORE
// the engine pass via rewriteContextualSigil), while `@engineVar` is a
// file-scope engine var (preserved through rewriteContextualSigil, which only
// matches `@.`). `@cell` reactive reads are left for emit-expr / rewriteBlockBody
// to lower (`_scrml_reactive_get`). When the file declares no engines the
// carrier is null and the handler path is byte-identical to pre-fix.
// ---------------------------------------------------------------------------
export interface EachEngineCtx {
  /** For the assign form (`@engine = .X`) — rewriteBlockBody write-guard ctx. */
  engineRewriteCtx: EngineRewriteCtx | null;
  /** For the advance form (`@engine.advance(.X)`) — EmitExprContext spread. */
  engineExprCtxExtras: Record<string, unknown>;
  /** Bare engine var names — cheap gate before parse / write-guard routing. */
  engineVarNames: Set<string> | null;
}

// ---------------------------------------------------------------------------
// SPEC §4.17 raw-content elements (`<pre>` / `<code>`). Inside a raw-content
// element body, `${...}` is NOT interpolation — the literal `$`, `{`, `}`
// characters pass through as text (§4.17 line 1101, normative). The block
// splitter captures the body as a single text run, so inside an `<each>` body a
// `<code>${@.id}</code>` child surfaces as a `text` node whose value is the
// verbatim `${@.id}`. The per-item text emit path MUST NOT run
// `rewriteContextualSigil` on such text (doing so half-rewrites `@.id` to
// `_scrml_each_item.id` and corrupts the §4.17 verbatim literal into
// `${_scrml_each_item.id}` — GITI-030). Mirrors `RAW_CONTENT_ELEMENTS` in
// block-splitter.js + `RAW_CONTENT_NAMES` in lint-w-interp-in-raw-content.js.
// ---------------------------------------------------------------------------
const RAW_CONTENT_ELEMENT_NAMES = new Set(["pre", "code"]);

// §17.7.3 — an `<each>` body is scoped to the `@.` sigil + optional `as` alias, NOT
// author-declared locals. These declaration kinds BIND A RUNTIME LOCAL that a later
// `${name}` reference would dangle on: the each-body factory silently drops the decl,
// so the reference throws at render (the whole list renders empty, no diagnostic).
// Fail closed on ALL of them, at ANY body position (bryan #508 review F2+F3, S340-peter).
// `tilde-decl` covers BOTH `~name` and the `var name = …` keyword (both parse to
// tilde-decl): at a NON-first position `var nm = 1` is SILENT — the belief that `~`/`var`
// "fail loud" held only for the first-position case the old `body[0]` guard happened to
// inspect (bryan delta-log [1437], PA-verified on main post-#515). Only `type-decl` stays
// EXCLUDED (compile-time-only — no runtime binding to dangle).
const EACH_BODY_UNSUPPORTED_DECL_KINDS = new Set([
  "let-decl", "const-decl", "function-decl", "lin-decl", "tilde-decl",
]);
const EACH_BODY_DECL_KEYWORD: Record<string, string> = {
  "let-decl": "let", "const-decl": "const", "function-decl": "function",
  "lin-decl": "lin", "tilde-decl": "var/~",
};

// ---------------------------------------------------------------------------
// s328 — RCDATA (`<textarea>`) is the one content model where an each per-item
// element's body must NOT receive a mounted element child.
//
// SPEC §4.14 line 1021 is the governing sentence:
//
//   "a `:`-shorthand body IS the element's single-expression body, byte-identical
//    to the bare-body form `<tag>${expr}</tag>`"
//
// and §17.7.6 lines 12176-12177 carry that rule verbatim into `<each>` body
// scope ("No `<each>`-specific extension to the §4.14 grammar is introduced").
// The `:`-shorthand branch and the bare-body branch below therefore read ONE
// local (`_isRcdataBody`) rather than each asking `isRcdataElement` separately.
//
// WHY RCDATA AND NOTHING ELSE — this scope was narrowed after being measured too
// wide, and the measurement is the argument:
//
//   `<textarea>` LOSES DATA. HTML defines its value as its child TEXT content, so
//   with an element child `textarea.value` is "" in a conformant browser and the
//   adopter's string is gone. MEASURED in real Chromium, not inferred.
//
//   `<option>` DOES NOT. Its content model is Text and a `<span>` child is
//   invalid HTML, but the DOM API accepts it and the label still reads through:
//   base emission `<option>${badge(it)}</option>` renders the label "alpha" in
//   real Chromium. Lowering it to `.textContent = String(expr)` "fixed" the shape
//   and BROKE the label — `String(<an element>)` is "[object HTMLElement]", so
//   the user saw that instead of their text, with zero diagnostic. That trades a
//   silent-wrong SHAPE for a silent-wrong LABEL, which is worse: the label is what
//   the user reads. `<option>` (and `<title>`, same reasoning) are therefore left
//   on the mounting path exactly as they were.
//
// The residual this leaves is real and deliberate: a markup-ONLY-returning call
// in a `<textarea>` still stringifies to "[object HTMLElement]" via `.value`.
// That is the pre-existing bare-body behaviour (base and head are byte-identical
// there — verified), so this change extends nothing; the right answer is a §34
// diagnostic ("a markup-returning call has no valid rendering in an RCDATA
// content model"), which needs its own row and its own ruling.
//
// ⚠ WHAT THIS LOCAL DOES **NOT** ESTABLISH. It is shared by the two branches
// named above and by nothing else. Three other answers to "may this body receive
// an element child?" exist and are NOT routed through it:
//
//   1. IN THIS FILE — `eachRcdataValueExpr` returns null on a child shape it
//      cannot concatenate, and that null falls through to the flow recursion,
//      which mounts. So `<textarea>${it.name}<b>x</b></textarea>` still gets an
//      element child. A surviving second gate, pre-existing, not closed here.
//   2. `emit-html.ts` — the top-level (non-`<each>`) path runs its own
//      `isRcdataElement(tag)` check for the same carve-out, and it is also where
//      `W-RCDATA-BIND-VALUE-CONTENT-CONFLICT` fires; the `<each>` path is silent.
//   3. The Tier-0 `lift` path answers separately again.
//
// Do not read the shared local as "the compiler now has one content-model
// decision" — it does not, and an overstated invariant here would mislead the
// next reader more than no comment would.
//
// `<style>` / `<script>` never reach this emission path at all (measured: a
// per-item `<style>`/`<script>` child emits no `createElement`, and `<style>` is
// ghost-linted toward `#{}` per §9), so no lowering is defined for them.
// ---------------------------------------------------------------------------

// GITI-032 — recursively detect a `markup-value` leaf anywhere in a parsed
// ExprNode tree (markup-as-value in expression position, Pillar 1 §1.4/§7.4).
// Used to defer the per-item interpolation case the each path does not yet lower
// with iter-var scope (see the bare-expr branch in renderTemplateChildToJs).
function exprNodeHasMarkupValue(node: any): boolean {
  if (node === null || node === undefined || typeof node !== "object") return false;
  if (node.kind === "markup-value") return true;
  for (const key of Object.keys(node)) {
    const v = (node as Record<string, unknown>)[key];
    if (Array.isArray(v)) {
      for (const item of v) {
        if (exprNodeHasMarkupValue(item)) return true;
      }
    } else if (v && typeof v === "object") {
      if (exprNodeHasMarkupValue(v)) return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// #161 follow-on — nested each-interp of a markup-RETURNING fn call.
//
// A standalone `${fn(...)}` NESTED inside an each per-item element (e.g.
// `<li>${badge(it.name)}</li>`) whose callee returns markup (a DOM node) was
// emitted as `textContent = String(fn(...))` → the node stringified to the
// literal `[object HTMLSpanElement]` (Pillar 1 §1.4/§7.4 markup-as-value
// violation, silent wrong render). The fix mounts such an interp via the same
// `<span data-scrml-mv>` mount-or-text wrapper the item-root path uses — but
// ONLY when the value is genuinely a DOM node (a call to a KNOWN markup-
// returning fn, or a ternary/match whose value-branches are such calls). It
// must NOT fire for a string-returning call (`${formatMoney(it.p)}`): wrapping
// a string in a `<span>` regresses restricted parents (`<span>` inside
// `<option>`/`<textarea>` is invalid HTML). Discriminant = "callee returns
// markup", NOT "is a call".
//
// The markup-returning-fn NAME set is collected once per file (mirroring the
// `_eachBindSupportCtx` / `_eachReconcileCtxStack` module-state pattern —
// codegen is synchronous + single-threaded, so this is safe) and cleared in
// the `emitEachBodyRenderForFile` finally.
//
// CLOSED (S361): a same-file fn that returns markup only TRANSITIVELY (`fn
// wrap(n){ return badge(n) }`) IS detected — `collectMarkupReturningFnNames`
// runs a fixpoint over `fnBodyReturnsCallToMarkupFn` so a chain wrap→badge→…
// closes fully.
//
// CLOSED (S367): cross-file IMPORTED markup fns are now detected too. The scan
// moved to the shared `../markup-return-scan.js`; module-resolver.js runs it per
// module and flags each markup-returning export `returnsMarkup:true` on its
// export-registry entry. `collectImportedMarkupFnSeed` resolves this file's
// import specifiers to those flags and seeds the set BEFORE the fixpoint, so a
// cross-file `${badge(it)}` — and a local wrapper of an imported markup fn —
// mounts. Fail-safe throughout: a string-returning fn is never flagged.
//
// RESIDUAL (documented):
//   - Markup-typed struct FIELDS used bare (`${it.badge}`) are not detected —
//     mounting a bare member-access interp is a newly-accepting language-surface
//     decision (bryan's lane), not a codegen hole.
// ---------------------------------------------------------------------------

// Module-level, set once per file at emitEachBodyRenderForFile entry, cleared
// in its finally. Null when the each path is reached WITHOUT going through that
// entry (e.g. the Tier-0 `${for…lift}` path) — detection then returns false
// (byte-identical to pre-fix, no regression).
let _eachMarkupFnNames: Set<string> | null = null;

// exprYieldsMarkupValue / fnBodyReturnsMarkup / fnBodyReturnsCallToMarkupFn /
// interpMayYieldNode / collectMarkupReturningFnNames now live in the shared
// ../markup-return-scan.js (imported above) so codegen and module-resolver.js
// classify markup-returning fns identically. collectMarkupReturningFnNames now
// takes an optional seed set (the IMPORTED markup fns) folded in before the
// transitive fixpoint — see the emitEachBodyRenderForFile entry.

/**
 * The IMPORTED markup-returning fns in scope for this file, by LOCAL name
 * (g-each-nested-markup-interp-stringifies residual 2). MOD flags each export
 * whose body returns markup with `returnsMarkup:true` on its export-registry
 * entry; here we walk this file's import specifiers and collect the local names
 * bound to such exports. Seeded into `collectMarkupReturningFnNames` BEFORE its
 * fixpoint so a local `fn wrap(n){ return badge(n) }` wrapping an imported
 * `badge` also closes. Empty (fail-safe: no seed) when MOD's graph/registry are
 * absent — e.g. unit-test compiles with no importGraph.
 */
function collectImportedMarkupFnSeed(ctx: CompileContext): Set<string> {
  const ig = ctx.importGraph;
  const er = ctx.exportRegistry as
    | Map<string, Map<string, { returnsMarkup?: boolean }>>
    | null
    | undefined;
  const fp = ctx.filePath;
  if (!ig || !er || !fp) return new Set<string>();
  const entry = ig.get(fp);
  if (!entry || !Array.isArray(entry.imports)) return new Set<string>();
  // Same import→markup-local-name resolution module-resolver's cross-module
  // fixpoint uses, sharing the one helper so the two classifications can't drift.
  return resolveImportedMarkupLocalNames(
    entry.imports,
    (absSource, importedName) => er.get(absSource)?.get(importedName)?.returnsMarkup === true,
  );
}

// ---------------------------------------------------------------------------
// AST shape (each-block) — mirrors ast-builder.js dispatch output
// ---------------------------------------------------------------------------

interface EachBlockAstNode {
  id: number;
  kind: "each-block";
  iterShape: "in" | "of" | null;
  inExprRaw: string | null;
  ofExprRaw: string | null;
  asName: string | null;
  /**
   * §59.8 / §14.11 (S169) — the optional 2-name positional destructure
   * `as (k, v)` on a `<each in=@m.entries()>` opener. When present, the
   * iterated entry struct's fields bind positionally: `asNames[0] ← .key`,
   * `asNames[1] ← .value`. The iterated value remains the `{ key, value }`
   * struct; this is terseness sugar over `as e` + `e.key`/`e.value`. Null for
   * the single-name `as e` form (the common case) and when no `as` is present.
   */
  asNames: [string, string] | null;
  keyExprRaw: string | null;
  /**
   * §17.1.2 — the opener's `if=` render gate: `ifRaw` the verbatim source, `ifCond`
   * the §5.2 attribute VALUE (ast-builder `captureStructuralIfAttr`; for an `<each>`
   * from lifted markup, `eachBlockFromMarkupNode`). Absent when there is no `if=`.
   * A top-level each is gated by emit-html's mount controller; a row-scoped one by
   * `lowerRowScopedEachIfGate`.
   */
  ifRaw?: string;
  ifCond?: any;
  bodyChildren: any[];      // full walkable body AST (includes <empty>)
  templateChildren: any[];  // bodyChildren minus the <empty> sub-element
  emptyChild: any | null;   // the <empty> sub-element node, or null
  bodyRaw: string;
  span: any;
  openerHadSpaceAfterLt?: boolean;
  /**
   * R28-1b-analogue (each-in-enclosing-scope, S153) — set by collectEachBlocks
   * when this each-block is nested inside ANOTHER each's per-item template
   * (templateChildren). A nested each's iteration source (e.g. `g.items`) and
   * its `@.`-body reference the OUTER each's iter var, which is bound ONLY inside
   * the outer per-item factory — never at module scope. So a nested each gets NO
   * module-scope render fn / dispatcher (emitEachBodyRenderForFile skips it); it
   * is emitted ENTIRELY INLINE inside the outer factory by renderTemplateChildToJs's
   * each-block branch. (Distinct from the match case, whose render fns ARE
   * item-agnostic and CAN stay module-scope — only the trigger is suppressed.)
   */
  isNested?: boolean;
  /** The OUTER each's iter var name (set alongside isNested). */
  enclosingEachIterVar?: string | null;
  /**
   * g-each-over-arm-payload-binding-unbound (2026-06-17) — set at LIFT time by
   * emit-match's buildMatchArms / emit-engine's buildEngineArms when this
   * each-block's `in=` iterable is the ENCLOSING match-/engine-arm's PAYLOAD
   * BINDING (e.g. arm `.Loaded(rows)` → body `<each in=rows>`). After arm-body
   * flattening the each loses its arm association, so `collectEachBlocks`
   * (post-flatten) cannot see the binding; the each render fn is a top-level
   * no-arg fn and `const _items = rows;` would reference an UNBOUND name →
   * `ReferenceError` at mount. With this stamp, emitEachBodyRenderForFile
   * resolves the iterable from the reactive cell instead — the binding value
   * lives at `_scrml_reactive_get(cellName).data[fieldName]` when the current
   * variant is `variantTag`. ONE shared mechanism for match + engine arms
   * (emitted shape is identical). Null/absent for every non-arm-payload each.
   */
  armPayloadBinding?: {
    /** Reactive cell name driving the arm (match on= cell / engine var). */
    cellName: string;
    /** The variant tag whose payload carries this binding. */
    variantTag: string;
    /** The runtime data key (declared variant field name, position-resolved). */
    fieldName: string;
  } | null;
}

// ---------------------------------------------------------------------------
// Walker — collect each-block nodes from anywhere in the file AST
// ---------------------------------------------------------------------------

/**
 * Recursive walker that returns every each-block AST node in the file.
 * Each-blocks can appear inside pages, components, engine arm bodies,
 * match arm bodies, other each-blocks (nested iteration is legal — outer
 * `as name` makes inner `@.` disambiguate-able).
 */
export function collectEachBlocks(fileAST: any): EachBlockAstNode[] {
  const found: EachBlockAstNode[] = [];
  const seen = new WeakSet<object>();
  // `enclosingEachIterVar` carries the OUTER each's iter var when the walk is
  // currently INSIDE another each's per-item template (templateChildren). It is
  // null at file scope and inside an <empty> body (not iter-scoped). When an
  // each-block is reached with a non-null enclosing iter var, it is NESTED:
  // emitEachBodyRenderForFile must NOT emit a module-scope render fn for it
  // (its source + @. reference the outer iter var, bound only in the outer
  // factory). renderTemplateChildToJs's each-block branch emits it inline.
  function walk(node: any, enclosingEachIterVar: string | null): void {
    if (!node || typeof node !== "object") return;
    if (seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const n of node) walk(n, enclosingEachIterVar);
      return;
    }
    if (node.kind === "each-block") {
      // Stamp nesting state (idempotent across re-walks). A non-null enclosing
      // iter var means this each lives inside another each's per-item template.
      (node as EachBlockAstNode).enclosingEachIterVar = enclosingEachIterVar;
      (node as EachBlockAstNode).isNested =
        typeof enclosingEachIterVar === "string" && enclosingEachIterVar.length > 0;
      found.push(node as EachBlockAstNode);
      // Entering THIS each's per-item template establishes a NEW iter scope: any
      // each nested in templateChildren is iter-scoped to THIS each's iter var
      // (asName override or the synthetic default — mirrors emit-each.ts
      // iterVarName resolution + collectMatchBlocks at emit-match.ts:132).
      const innerIterVar =
        (typeof node.asName === "string" && node.asName.length > 0)
          ? node.asName
          : "_scrml_each_item";
      if (Array.isArray(node.templateChildren)) walk(node.templateChildren, innerIterVar);
      // <empty> body is NOT iter-scoped (renders when the collection is empty,
      // outside any per-item context) — descend with a null enclosing iter var.
      if (node.emptyChild) walk(node.emptyChild, null);
      // bodyChildren shares node refs with templateChildren (now seen-guarded);
      // descend with the OUTER enclosing var for any node reachable only here.
      if (Array.isArray(node.bodyChildren)) walk(node.bodyChildren, enclosingEachIterVar);
      return;
    }
    // §17.1.1 if-chain — an `if=`/`else-if=`/`else` chain (else present) is
    // collapsed by the TAB into an `if-chain` node whose branch bodies live
    // under `branches[].element` (each a markup node with `.children`) +
    // `elseBranch`, NONE of the generic container keys below. Descend
    // explicitly so an `<each>` inside a guarded branch is still collected —
    // otherwise the whole subtree is silently dropped (0 render fns, empty
    // list at exit 0). Branch bodies are NOT a new iteration scope, so the
    // enclosing each iter var carries through unchanged. Mirrors the same
    // descent in component-expander.ts + emit-client.ts walkNodes. The child
    // SHAPE is owned by `ifChainChildNodes` (ast-if-chain.js) so this walk and
    // its six siblings cannot drift; the recursion CONTEXT stays here.
    // (g-each-in-if-else-chain-emits-zero-renderers.)
    if (node.kind === "if-chain") {
      for (const branchBody of ifChainChildNodes(node)) walk(branchBody, enclosingEachIterVar);
      return;
    }
    // Recurse into known container fields. Mirror engine-decl + match-block
    // descent shape. Arm bodies / if-bodies / engine bodies are NOT a new
    // iteration scope, so the enclosing each iter var carries through unchanged.
    for (const key of ["children", "body", "bodyChildren", "nodes", "arms", "templateChildren"]) {
      if (Array.isArray((node as any)[key])) walk((node as any)[key], enclosingEachIterVar);
    }
  }
  // Accept BOTH `fileAST.nodes` (test shape) AND `fileAST.ast.nodes`
  // (pipeline shape) — mirrors collectMatchBlocks pattern at
  // emit-match.ts:118.
  walk(fileAST.nodes ?? fileAST.ast?.nodes ?? fileAST.children ?? fileAST, null);
  return found;
}

// ---------------------------------------------------------------------------
// g-each-over-arm-payload-binding-unbound (2026-06-17) — arm-payload stamp
// ---------------------------------------------------------------------------

/**
 * Walk an arm's renderable body subtree and stamp every `<each in=BINDING>`
 * whose `in=` iterable is a BARE reference to one of the arm's payload bindings
 * with `armPayloadBinding` (cell name + variant tag + runtime field name). This
 * is called at LIFT time — from emit-match's `buildMatchArms` and emit-engine's
 * `buildEngineArms` — where the arm-payload binding context IS known. After the
 * arm-body flatten the each-block loses its arm association (match: lifted into
 * `matchBlock.bodyChildren`; engine: lives in the state-child markup children),
 * so the post-flatten `collectEachBlocks` walker cannot recover it. The stamp
 * survives because it mutates the same node refs `collectEachBlocks` later finds.
 *
 * ONE shared mechanism for BOTH match-arm and engine-arm payload bindings — the
 * emitted shape (`_scrml_reactive_get(cell).data[field]` gated on the variant)
 * is identical. `cellName` is the reactive cell driving the arm (match's `on=`
 * cell / engine var). `payloadBindings[i]` is the local binding name and
 * `payloadFieldNames[i]` its position-resolved runtime data key (defaults to the
 * binding name when field-name resolution was unavailable). Iterables that are
 * NOT a bare payload-binding reference (e.g. `@cell`, `g.items`, a count) are
 * left untouched — they resolve through the existing module-scope paths.
 *
 * The match-side restamp gives lifted each-blocks a big synthetic id; the
 * engine-side each keeps its file-counter id. Either way the node ref is the
 * one `collectEachBlocks` returns, so the stamp is the right node.
 */
export function stampArmPayloadEaches(
  body: any,
  cellName: string,
  variantTag: string,
  payloadBindings: string[],
  payloadFieldNames: string[] | undefined,
): void {
  if (!cellName || !variantTag) return;
  if (!Array.isArray(payloadBindings) || payloadBindings.length === 0) return;
  // binding-name -> runtime field name (default: the binding name itself).
  const fieldFor = new Map<string, string>();
  for (let i = 0; i < payloadBindings.length; i++) {
    const local = payloadBindings[i];
    if (!local) continue;
    const field = (payloadFieldNames && payloadFieldNames[i]) ? payloadFieldNames[i] : local;
    fieldFor.set(local, field);
  }
  if (fieldFor.size === 0) return;

  const seen = new WeakSet<object>();
  function walk(node: any, insideNestedScope: boolean): void {
    if (!node || typeof node !== "object") return;
    if (seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const n of node) walk(n, insideNestedScope);
      return;
    }
    if (node.kind === "each-block") {
      // Only a TOP-LEVEL each (directly in the arm body, NOT nested inside
      // another each's per-item template) reads the arm payload from module
      // scope. A nested each's source references the OUTER each's iter var and
      // is emitted INLINE in the outer factory (where that binding IS in scope),
      // so it must NOT be redirected to the reactive cell.
      const eb = node as EachBlockAstNode;
      if (!insideNestedScope && eb.iterShape === "in") {
        const raw = String(eb.inExprRaw ?? "").trim();
        // The iterable must be a BARE identifier (the payload binding name).
        // `@cell`, `g.items`, `rows.filter(...)` etc. are NOT a bare binding ref
        // — leave them to the existing resolution paths.
        if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(raw) && fieldFor.has(raw)) {
          eb.armPayloadBinding = {
            cellName,
            variantTag,
            fieldName: fieldFor.get(raw)!,
          };
        }
      }
      // Descend into this each's per-item template under a NESTED scope (any
      // each found there is iter-scoped to THIS each, not the arm payload).
      if (Array.isArray(eb.templateChildren)) walk(eb.templateChildren, true);
      // <empty> body is NOT iter-scoped, but it is also not a payload-binding
      // iteration site; descend under the current scope for completeness.
      if (eb.emptyChild) walk(eb.emptyChild, insideNestedScope);
      if (Array.isArray(eb.bodyChildren)) walk(eb.bodyChildren, true);
      return;
    }
    // §17.1.1 if-chain — branch bodies live under `branches[].element` +
    // `elseBranch`, not the generic keys below; descend so an each nested in a
    // guarded branch inside a match arm still receives its arm-payload stamp.
    // Not a new iteration scope → `insideNestedScope` carries through. Child
    // shape via `ifChainChildNodes` (ast-if-chain.js), shared with the six
    // sibling walks. (g-each-in-if-else-chain-emits-zero-renderers, stamp walk.)
    if (node.kind === "if-chain") {
      for (const branchBody of ifChainChildNodes(node)) walk(branchBody, insideNestedScope);
      return;
    }
    // Recurse into known container fields. Arm bodies / nested markup are NOT a
    // new iteration scope, so `insideNestedScope` carries through unchanged.
    for (const key of ["children", "body", "bodyChildren", "nodes", "arms", "templateChildren"]) {
      if (Array.isArray((node as any)[key])) walk((node as any)[key], insideNestedScope);
    }
  }
  walk(body, false);
}

// ---------------------------------------------------------------------------
// HTML mount slot emission
// ---------------------------------------------------------------------------

/**
 * Emit a PARSE-SAFE comment FENCE mount at the `<each>`'s source position in
 * HTML output — `<!--scrml-each:N-->` … (rows inserted here) … `<!--/scrml-each:N-->`.
 *
 * Approach A-unified (g-each-mount-div-foster-parented-in-table): the previous
 * `<div data-scrml-each-mount="each_N">` wrapper was UNCONDITIONAL and
 * context-blind, so under `<table>/<tbody>/<tr>` the HTML tree-builder
 * FOSTER-PARENTED it out of the table (rows landed before `<table>` → 0 rows)
 * and under `<select>/<optgroup>` the "in select" insertion mode is a parse
 * error → the token was DROPPED (no mount → empty dropdown). A COMMENT is
 * inserted normally in EVERY insertion mode (never foster-parented, never
 * dropped, zero layout), so the fence survives; the runtime inserts each row as
 * a SIBLING between the two anchors, landing rows as legal `<option>`/`<tr>`
 * children of the real parent. This mirrors the established `scrml-if-marker:N`
 * comment-marker precedent (`<if>` blocks). The two-comment fence (not a single
 * anchor) bounds the each's keyed-reconcile range against arbitrary static
 * siblings that may precede/follow the each in the SAME parent (e.g. a static
 * `<option value="">Select…</option>` placeholder before the each).
 *
 * Returns "" when the each-block has no per-item template content (rare —
 * structurally requires at least one templateChild OR an emptyChild). The
 * tree-shake `return ""` guard is preserved (no fence emitted → no runtime
 * render fn / SSR fill can target it).
 */
export function emitEachMountHtml(node: EachBlockAstNode, _ctx: CompileContext): string {
  if (!node || node.kind !== "each-block") return "";
  // Tree-shake: empty each-block (no template, no empty) renders nothing.
  if ((!Array.isArray(node.templateChildren) || node.templateChildren.length === 0) && !node.emptyChild) {
    return "";
  }
  // The fence id is CHUNK-NAMESPACED (`<!--scrml-each:<token>_N-->`): the same
  // token the client emit stamps into `_scrml_each_renderers` and the
  // `_scrml_find_each_anchor` argument. Both sides read one per-file state, so
  // the HTML and the JS cannot disagree — an SSR/client token divergence would
  // break rehydration silently.
  return `<!--scrml-each:${nsId(node.id)}--><!--/scrml-each:${nsId(node.id)}-->`;
}

// ---------------------------------------------------------------------------
// Per-item template rendering — converts the templateChildren AST into
// JS that builds DOM nodes for one item.
// ---------------------------------------------------------------------------

/**
 * Serialize a single template-child AST node into JS that constructs the
 * corresponding DOM element. Handles three opener shapes:
 *   1. Bare-body `<tag attrs>...</tag>` — recursively emits children.
 *   2. `:`-shorthand `<tag attrs : expr>` — emits one expression as
 *      textContent. (Captured by ast-builder as a markup node whose
 *      body is unparseable; we detect by checking node.raw for the
 *      `:`-shorthand opener pattern.)
 *   3. Self-closing `<tag attrs/>` — emits a leaf element.
 *
 * For the Landing-1 baseline this produces sufficient JS to render the
 * common cases shown in the HU canonical examples. Edge cases (nested
 * iteration, complex interpolation in attribute values) defer to the
 * generic markup-emit helpers in emit-html / emit-lift.
 *
 * `iterVarName` is the name the per-item iteration value is bound to in
 * the body scope (default "_scrml_each_item" + the `as name` override).
 * `iterIdxName` is the index variable (always "_scrml_each_idx").
 *
 * Per HU-1 Q6, `@.` is the contextual sigil for "the current iteration
 * value." Inside an `in=` form `@.` = current item; inside an `of=` form
 * `@.` = current index. The body-text rewrite step at the bottom of
 * this function substitutes `@.` and the optional `as name` with the
 * runtime-iteration-variable binding.
 */
// ---------------------------------------------------------------------------
// g-each-peritem-markup-value-ternary (GITI-032 follow-on, 2026-06-25) — lower a
// markup-as-value (Pillar 1, SPEC §1.4 / §7.4) that appears in a per-item `<each>`
// interpolation (`${ @.active ? <span>ON ${@.label}</span> : "" }`).
//
// The match/engine arm paths lower a markup-value ternary via emitMarkupValueExpr
// (emit-expr.ts markup-value case). The each per-item path needs TWO extra things
// those paths do not: (a) `@.field` iter-scope must lower to the factory binding,
// and (b) the markup-value must re-render on a keyed reconcile (toggle / replace).
// Pre-fix the each path SKIPPED markup-values entirely (clean compile, non-render).
//
// Lowering (all contained in the each machinery — emit-lift's shared markup-value
// codegen is reused UNCHANGED):
//   1. deep-clone the exprNode (codegen must not mutate the shared AST), then walk
//      it: rewrite every `@.field` ident name -> `<iterVar>.field`, and SPLIT each
//      markup TEXT child carrying `${...}` into alternating text + logic(bare-expr)
//      children so emitCreateElementFromMarkup interpolates them (it renders a raw
//      text child's `${...}` literally — a pre-existing gap that also affects match
//      arms; here the split feeds it parsed, iter-scope-lowered interpolation nodes).
//   2. emit the ternary via emitExprField (the markup arm routes through
//      emitMarkupValueExpr -> a DOM-node IIFE; the string arm stays a string).
//   3. mount a stable per-item wrapper element + a live-keyed `_scrml_effect`
//      (maybeWrapEachPerItemEffect) that re-resolves the item by key, re-evaluates
//      the value, and replaceChildren() with the built node (or text / nothing).
//      The rebuild-on-reconcile is required because the CONDITION can flip
//      (active -> inactive removes the markup), so a single build cannot suffice.
// ---------------------------------------------------------------------------

/**
 * Split a markup-text string into alternating literal / `${expr}` parts.
 *
 * The `${expr}` terminator is found by `{`/`}` depth-counting, but braces INSIDE
 * a string literal (`"…"`, `'…'`, backtick) are DATA, not structure — so the
 * scan tracks an active string-delimiter and skips braces within it (respecting
 * `\`-escapes). Without this, a lone/unmatched brace in a string literal (e.g.
 * `${ @.k == "a" ? "}" : @.p }`) truncated the expr at the wrong `}` → the
 * emitter shipped malformed JS → E-CODEGEN-INVALID-LOGIC (GITI-033 review #1).
 * SHARED by `splitEachMarkupTextChildren` — that path is hardened identically.
 */
function splitMarkupTextInterp(value: string): Array<{ type: "text" | "expr"; v: string }> {
  const parts: Array<{ type: "text" | "expr"; v: string }> = [];
  let i = 0;
  const n = value.length;
  let buf = "";
  while (i < n) {
    if (value[i] === "$" && i + 1 < n && value[i + 1] === "{") {
      if (buf) { parts.push({ type: "text", v: buf }); buf = ""; }
      let depth = 1;
      let j = i + 2;
      let quote: string | null = null; // active string-literal delimiter, or null
      while (j < n && depth > 0) {
        const c = value[j];
        if (quote !== null) {
          // Inside a string literal — the matching UNESCAPED delimiter ends it;
          // braces here are data and do NOT move the structural depth.
          if (c === "\\") { j += 2; continue; }
          if (c === quote) quote = null;
          j++;
          continue;
        }
        if (c === '"' || c === "'" || c === "`") { quote = c; j++; continue; }
        if (c === "{") { depth++; j++; continue; }
        if (c === "}") { depth--; if (depth === 0) break; j++; continue; }
        j++;
      }
      parts.push({ type: "expr", v: value.slice(i + 2, j) });
      i = j + 1;
    } else {
      buf += value[i];
      i++;
    }
  }
  if (buf) parts.push({ type: "text", v: buf });
  return parts;
}

/**
 * Replace markup TEXT children carrying `${...}` with alternating text + logic
 * (bare-expr) children, iter-scope-lowering each interpolation interior so
 * `@.field` -> `<iterVar>.field`. emitCreateElementFromMarkup renders the logic
 * children as interpolated text nodes (the raw-text path would emit `${...}`
 * literally). On a parse failure the interior is kept as a literal (best effort).
 */
function splitEachMarkupTextChildren(children: any[], iterVarName: string): any[] {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { parseExprToNode } = require("../expression-parser.ts") as {
    parseExprToNode: (r: string, f: string, o: number) => any;
  };
  const out: any[] = [];
  for (const ch of children) {
    if (ch && ch.kind === "text" && typeof ch.value === "string" && ch.value.includes("${")) {
      for (const p of splitMarkupTextInterp(ch.value)) {
        if (p.type === "text") {
          if (p.v) out.push({ kind: "text", value: p.v });
        } else {
          const lowered = rewriteContextualSigil(p.v.replace(/@\s*\.\s*/g, "@."), iterVarName);
          let node: any = null;
          try { node = parseExprToNode(lowered, "", 0); } catch { node = null; }
          if (node && typeof node === "object" && node.kind !== "escape-hatch") {
            out.push({ kind: "logic", body: [{ kind: "bare-expr", exprNode: node }] });
          } else {
            // Unparseable interior — keep the (lowered) literal rather than drop it.
            out.push({ kind: "text", value: "${" + lowered + "}" });
          }
        }
      }
    } else {
      out.push(ch);
    }
  }
  return out;
}

/**
 * Recursively rewrite a (cloned) markup-value-bearing exprNode for the each
 * per-item scope: lower `@.field` ident names to the iter binding and split
 * markup-text `${...}` interpolations into parsed, iter-scope-lowered children.
 */
function rewriteEachScopeInExprNode(n: any, iterVarName: string): void {
  if (!n || typeof n !== "object") return;
  if (Array.isArray(n)) { for (const x of n) rewriteEachScopeInExprNode(x, iterVarName); return; }
  if (n.kind === "ident" && typeof n.name === "string" && n.name.includes("@")) {
    n.name = rewriteContextualSigil(n.name.replace(/@\s*\.\s*/g, "@."), iterVarName);
  }
  if (n.kind === "markup") {
    // GITI-033 innermost-scope (§17.7.3) — a NESTED `<each>` REBINDS `@.` to its
    // OWN item, so the enclosing per-item scope must NOT rewrite `@.` inside the
    // inner each's BODY. Rewrite only the each's SOURCE/key attributes (which DO
    // resolve in the enclosing scope, e.g. `in=@.files`), then STOP: the body's
    // `@.` is lowered later against the INNER iter var by renderTemplateChildToJs.
    // Descending here clobbered `<li>${@.}` → `${enclosingIterVar}` (every inner
    // row rendered the OUTER item instead of the inner one).
    const _tag = String((n as any).tag ?? (n as any).name ?? "");
    if (_tag === "each") {
      const _attrs = (n as any).attributes ?? (n as any).attrs;
      if (Array.isArray(_attrs)) rewriteEachScopeInExprNode(_attrs, iterVarName);
      return;
    }
    if (Array.isArray(n.children)) {
      n.children = splitEachMarkupTextChildren(n.children, iterVarName);
    }
  }
  for (const k of Object.keys(n)) {
    const v = (n as Record<string, unknown>)[k];
    if (v && typeof v === "object") rewriteEachScopeInExprNode(v, iterVarName);
  }
}

/**
 * Emit a per-item markup-value interpolation: a stable wrapper element + a
 * live-keyed effect that (re)builds the markup-value into it on reconcile.
 */
function emitEachPerItemMarkupValue(
  exprNode: any,
  iterVarName: string,
  fragmentVar: string,
  lines: string[],
  indent: string,
): void {
  // Deep-clone so the shared AST is not mutated (codegen may revisit it), then
  // lower iter-scope + split markup-text interpolations.
  const clone = JSON.parse(JSON.stringify(exprNode));
  rewriteEachScopeInExprNode(clone, iterVarName);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { emitExprField } = require("./emit-expr.ts") as {
    emitExprField: (n: any, fb: string, c: Record<string, unknown>) => string;
  };
  const valueExpr = emitExprField(clone, "", { mode: "client" });
  const wrapVar = `_scrml_each_mv_${nextLocalId()}`;
  const valVar = `_scrml_mv_v_${nextLocalId()}`;
  lines.push(`${indent}const ${wrapVar} = _scrml_g.document.createElement("span");`);
  lines.push(`${indent}${wrapVar}.setAttribute("data-scrml-mv", "");`);
  lines.push(`${indent}${fragmentVar}.appendChild(${wrapVar});`);
  // The rebuild body re-evaluates the markup-value and swaps the wrapper's
  // content. A DOM node is appended directly; a non-empty string becomes a text
  // node; "" / absence renders nothing (the inactive ternary arm).
  const body = [
    `${indent}const ${valVar} = (${valueExpr});`,
    `${indent}${wrapVar}.replaceChildren();`,
    `${indent}if (${valVar} instanceof _scrml_g.Node) ${wrapVar}.appendChild(${valVar});`,
    `${indent}else if (${valVar} !== null && ${valVar} !== undefined && ${valVar} !== "") ${wrapVar}.appendChild(_scrml_g.document.createTextNode(_scrml_g.String(${valVar})));`,
  ];
  for (const l of maybeWrapEachPerItemEffect(body, iterVarName, indent)) lines.push(l);
}

/**
 * Lower `@.` (the §17.7.3 contextual sigil, "the current iteration value") to
 * the iter binding in a CLONED lift-block statement tree, in every place the
 * logic emitter reads an expression from: ExprNode `ident` names and the raw
 * text fields a statement may carry. Stops at a nested `<each>` — its body
 * rebinds `@.` to its own item (§17.7.3 innermost-scope rule), lowered later
 * against the inner iter var.
 */
function rewriteEachSigilInStmtTree(n: any, iterVarName: string): void {
  if (!n || typeof n !== "object") return;
  if (Array.isArray(n)) { for (const x of n) rewriteEachSigilInStmtTree(x, iterVarName); return; }
  const tag = String((n as any).tag ?? "");
  if ((n.kind === "markup" && tag === "each") || n.kind === "each-block") return;
  if (n.kind === "ident" && typeof n.name === "string" && n.name.includes("@")) {
    n.name = rewriteContextualSigil(n.name.replace(/@\s*\.\s*/g, "@."), iterVarName);
  }
  for (const k of Object.keys(n)) {
    const v = (n as Record<string, unknown>)[k];
    if (typeof v === "string") {
      if ((k === "expr" || k === "raw" || k === "iterable" || k === "condition" || k === "init") && /@\s*\./.test(v)) {
        (n as Record<string, unknown>)[k] = rewriteContextualSigil(v.replace(/@\s*\.\s*/g, "@."), iterVarName);
      }
    } else if (v && typeof v === "object" && k !== "span") {
      rewriteEachSigilInStmtTree(v, iterVarName);
    }
  }
}

/**
 * g-match-inside-each-row-cannot-see-the-row-variable — lower `@.` (§17.7.3,
 * "the current iteration value") to the enclosing row's iter binding in the
 * re-parsed BODY of a `<match>` arm that sits inside an `<each>` row. §17.7.3:
 * `@.field` and `alias.field` "produce identical codegen" — the arm body is part
 * of the row body, so its `@.` is the ROW item (a match arm is not an iteration
 * scope). Pre-fix the arm body's `${@.name}` lowered to
 * `_scrml_reactive_get(".name")` — an empty span at exit 0.
 *
 * Mutates the arm-body AST IN PLACE (it is a per-match re-parse owned by this
 * match-block; see emit-match.ts buildMatchArms). Rewrites every place an arm
 * body carries expression text the arm emitters read:
 *   - ExprNode `ident` names (`${@.name}`, `class:x=(@.hot)` operands);
 *   - raw expression fields (`expr` / `raw` — `attr=(@.x)`, `on…=${…}`);
 *   - call-ref argument strings (`onclick=pick(@.id)`);
 *   - the `${…}` segments of a quoted attribute template (`title="t-${@.name}"`)
 *     — ONLY inside the interpolations, never the literal text around them;
 *   - a nested `<each>`'s `in=` / `of=` source (evaluated in THIS scope).
 * Stops at a nested `<each>`'s own body (templateChildren / bodyChildren /
 * emptyChild / keyExprRaw): there `@.` is the INNER item (innermost-scope rule),
 * lowered later against the inner iter var. Free text (`kind: "text"`) and bare
 * unquoted `variable-ref` attr values are left untouched: the first is display
 * text, the second renders as a static string today (SPEC §5 held-#81) and
 * rewriting its text would not change that.
 */
export function rewriteEachSigilInArmBody(n: any, iterVarName: string): void {
  if (!n || typeof n !== "object") return;
  if (Array.isArray(n)) { for (const x of n) rewriteEachSigilInArmBody(x, iterVarName); return; }
  const lower = (s: string): string =>
    /@\s*\./.test(s) ? rewriteContextualSigil(s.replace(/@\s*\.\s*/g, "@."), iterVarName) : s;
  if (n.kind === "each-block") {
    if (typeof n.inExprRaw === "string") n.inExprRaw = lower(n.inExprRaw);
    if (typeof n.ofExprRaw === "string") n.ofExprRaw = lower(n.ofExprRaw);
    return;
  }
  if (n.kind === "text") return;
  if (n.kind === "variable-ref") return;
  if (n.kind === "ident" && typeof n.name === "string" && n.name.includes("@")) {
    n.name = lower(n.name);
  }
  if (n.kind === "call-ref" && Array.isArray(n.args)) {
    n.args = n.args.map((a: unknown) => (typeof a === "string" ? lower(a) : a));
  }
  if (n.kind === "string-literal" && typeof n.value === "string" && n.value.includes("${")) {
    n.value = rewriteSigilInsideInterpolations(n.value, lower);
  }
  for (const k of Object.keys(n)) {
    if (k === "span") continue;
    const v = (n as Record<string, unknown>)[k];
    if (typeof v === "string") {
      if (k === "expr" || k === "raw" || k === "handlerExpr" || k === "condition") {
        (n as Record<string, unknown>)[k] = lower(v);
      }
    } else if (v && typeof v === "object") {
      rewriteEachSigilInArmBody(v, iterVarName);
    }
  }
}

/**
 * Apply `lower` to the text of each top-level `${…}` interpolation in `s`. S469 (review of
 * d5f5d3ea1, MEDIUM-1): bounded by `sliceTemplateText` — the one boundary reader of quoted
 * attribute text (acorn's, under both goals), shared with the emitters and the failable-call
 * check; before, a brace counter that did not know strings, comments or regular expressions.
 * Text after an interpolation the slicer cannot bound is left as written (the failable-call
 * check refuses such a value).
 */
function rewriteSigilInsideInterpolations(s: string, lower: (x: string) => string): string {
  const { segments, unreadable } = sliceTemplateText(s, { bare: true });
  let out = "";
  const last = segments[segments.length - 1];
  for (const sg of segments) {
    if (sg.kind === "quasi") { out += sg.text; continue; }
    if (unreadable !== null && sg === last) { out += "${" + sg.text; continue; }
    out += "${" + lower(sg.text) + "}";
  }
  return out;
}

/**
 * g-lift-inside-each-row-or-match-arm-silently-dropped — emit a per-row
 * `${ … lift … }` accumulation block (SPEC §10.1) into the row being built.
 *
 * The block is lowered by emit-reactive-wiring's Step 4b through the SAME
 * per-group path as its top-level twin (registered here as a nested lift group
 * — see `NestedLiftGroup`); this site only builds the row's host and drives
 * the group. The group function lives at file scope, so every row-scope name
 * the block reads (the iter var, an enclosing each's iter var) is passed in.
 *
 * Per row: a `<span data-scrml-logic>` host (the top-level twin's host shape),
 * and — under a keyed reconcile — a live-keyed driver effect that re-resolves
 * the row's CURRENT item by its create-time key (the Bug 64 model every other
 * per-item binding uses). The driver restarts the group only when the resolved
 * item changes identity (array-replace / same-key new object), so an unrelated
 * reconcile pass does not rebuild the row; `_scrml_lift_item_run` re-runs the
 * group when what it read changes (`g.items.push(x)` re-renders THIS row only),
 * disposing the previous run's effects each time. When the item's key leaves
 * the list the driver stops the group; inside an `if=` mount the mount scope
 * stops it on unmount.
 */
function emitEachRowLiftGroup(
  stmts: any[],
  iterVarName: string,
  fragmentVar: string,
  lines: string[],
  indent: string,
  span: any,
): void {
  const registry = _eachLiftRegistry;
  if (!registry) {
    // No registry reachable (a caller outside both known entry points). Fail
    // LOUD rather than re-introduce the silent skip this path replaced.
    _eachBindSupportCtx?.errors?.push(new CGError(
      "E-CODEGEN-INVALID-LOGIC",
      "E-CODEGEN-INVALID-LOGIC: a `${ … lift … }` block inside an `<each>` row could not be lowered " +
        "(no binding registry at this emit site) — the row would render without its lifted content. " +
        "This is a compiler defect; please report it.",
      span ?? { start: 0, end: 0 },
      "error",
    ));
    lines.push(`${indent}throw new _scrml_g.Error("scrml: <each> row lift block was not lowered (compiler defect)");`);
    return;
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { genVar } = require("./var-counter.ts") as { genVar: (p: string) => string };

  // Clone so the shared AST is not mutated (the same template can be emitted
  // more than once), then lower `@.` to this row's iter binding.
  const clone: any[] = JSON.parse(JSON.stringify(stmts));
  rewriteEachSigilInStmtTree(clone, iterVarName);

  const cur = currentEachReconcileCtx();
  const live = cur && cur.iterVar === iterVarName ? cur : null;
  // Free-name scan over the serialized statements (identifier names live in
  // JSON string values, so literals are NOT blanked here). Over-inclusion only
  // adds an unused parameter; a missed name would be a ReferenceError.
  const scanText = JSON.stringify(clone);
  const refs = (name: string): boolean => referencesFreeIdent(scanText, name);

  // The row-scope names the group needs, as [name, liveResolveExpr | null].
  // live: the current item + every referenced ENCLOSING item, re-resolved by
  // key (pickReferencedEnclosingCtxs applies the shadowing rules).
  // not live (the `<empty>` body — rendered outside its each's own reconcile
  // ctx): the referenced names in the enclosing factory's scope, by closure.
  const scope: Array<{ name: string; resolve: string | null; destructure: [string, string] | null }> = [];
  if (live) {
    scope.push({ name: live.iterVar, resolve: `_scrml_resolve_item(${live.mountVar}, ${live.keyVar})`, destructure: live.destructure });
    for (const enc of pickReferencedEnclosingCtxs(refs)) {
      scope.push({ name: enc.iterVar, resolve: `_scrml_resolve_item(${enc.mountVar}, ${enc.keyVar})`, destructure: enc.destructure });
    }
  } else {
    const bound = new Set<string>();
    for (let i = _eachReconcileCtxStack.length - 1; i >= 0; i--) {
      const enc = _eachReconcileCtxStack[i];
      const names = [enc.iterVar, ...(enc.destructure ?? [])];
      if (!names.some((n) => bound.has(n)) && names.some((n) => refs(n))) {
        scope.push({ name: enc.iterVar, resolve: null, destructure: enc.destructure });
      }
      for (const n of names) bound.add(n);
    }
  }
  const params = scope.map((s) => s.name);
  // `as (k, v)` re-derivations run INSIDE the group function, under the
  // `_scrml_lift_item_run` effect, so a change to `.value` re-renders the row.
  const prologue: string[] = [];
  for (const s of scope) {
    if (s.destructure) {
      prologue.push(`const ${s.destructure[0]} = ${s.name}.key;`);
      prologue.push(`const ${s.destructure[1]} = ${s.name}.value;`);
    }
  }

  const pid = genVar("logic");
  const fnName = registry.addNestedLiftGroup({ fnName: genVar("lift_nested"), pid, stmts: clone, params, prologue });

  const hostVar = `_scrml_each_lift_host_${nextLocalId()}`;
  lines.push(`${indent}const ${hostVar} = _scrml_g.document.createElement("span");`);
  lines.push(`${indent}${hostVar}.setAttribute("data-scrml-logic", ${JSON.stringify(pid)});`);
  lines.push(`${indent}${fragmentVar}.appendChild(${hostVar});`);

  if (!live) {
    lines.push(`${indent}_scrml_mount_track(_scrml_lift_item_run(${hostVar}, ${fnName}, [${params.join(", ")}]));`);
    return;
  }

  const stopVar = `_scrml_each_lift_stop_${nextLocalId()}`;
  const lastVar = `_scrml_each_lift_last_${nextLocalId()}`;
  const vals = scope.map((_, i) => `_scrml_lv${i}`);
  lines.push(`${indent}let ${stopVar} = null;`);
  lines.push(`${indent}let ${lastVar} = null;`);
  lines.push(`${indent}_scrml_mount_track(function() { if (${stopVar}) { ${stopVar}(); ${stopVar} = null; } ${lastVar} = null; });`);
  lines.push(`${indent}_scrml_mount_track(_scrml_effect(() => {`);
  scope.forEach((s, i) => lines.push(`${indent}  const ${vals[i]} = ${s.resolve};`));
  lines.push(`${indent}  if (${vals.map((v) => `${v} === null`).join(" || ")}) { if (${stopVar}) { ${stopVar}(); ${stopVar} = null; } ${lastVar} = null; return; }`);
  lines.push(`${indent}  if (${lastVar} !== null && ${vals.map((v, i) => `${lastVar}[${i}] === ${v}`).join(" && ")}) return;`);
  lines.push(`${indent}  ${lastVar} = [${vals.join(", ")}];`);
  lines.push(`${indent}  if (${stopVar}) { ${stopVar}(); ${stopVar} = null; }`);
  lines.push(`${indent}  ${stopVar} = _scrml_lift_item_run(${hostVar}, ${fnName}, ${lastVar});`);
  lines.push(`${indent}}));`);
}

/**
 * Emit one `${expr}` interpolation (interior text already extracted) as a
 * per-item text node. Under an active reconcile ctx bound to THIS iter var it is
 * live-keyed (a stable text node + a per-item effect that re-resolves + re-reads
 * on reconcile — Bug 64 / R28-1c); otherwise a static string append. SHARED by
 * the `logic`-child branch AND the GITI-033 text-child `${...}`-split branch so
 * the two emit byte-identical interpolation JS (no fork).
 */
/**
 * 6nz-F4 edge 5 — does an each per-item element carry a `bind:value` binding?
 * When it does, the canonical two-way value binding wins and the RCDATA content
 * carve-out is suppressed (parity with the top-level bind:value-conflict ruling
 * W-RCDATA-BIND-VALUE-CONTENT-CONFLICT; the top-level path emits the warning).
 */
function eachHasBindValue(attrs: any[]): boolean {
  return attrs.some(
    (a) => a && (String(a.name ?? "") === "bind:value" || String(a.name ?? "") === "bind:valueAsNumber"),
  );
}

/**
 * 6nz-F4 edge 5 — build the `.value` concatenation expression for a `<textarea>`
 * (RCDATA element) reactive body in an `<each>` per-item template. Inside RCDATA
 * a child text node / interp is the element's VALUE, not mountable content, so
 * the per-item factory must set `elVar.value` from the concatenated content
 * rather than appending child text nodes. Returns the JS concatenation string,
 * or null when the body carries NO interpolation (pure-static text renders fine
 * as textarea content through the normal recursion) or an unsupported child
 * shape is present (bail to the normal path — no behavior change).
 */
function eachRcdataValueExpr(children: any[], iterVarName: string): string | null {
  const terms: string[] = [];
  let hasInterp = false;
  for (const child of children) {
    if (!child || typeof child !== "object") continue;
    if (child.kind === "text") {
      const txt = String((child as any).value ?? (child as any).text ?? "");
      if (txt.includes("${")) {
        for (const part of splitMarkupTextInterp(txt)) {
          if (part.type === "text") {
            if (part.v) terms.push(JSON.stringify(rewriteContextualSigil(part.v, iterVarName)));
          } else {
            terms.push(`_scrml_g.String(${lowerEachExpr(part.v.replace(/\s*\.\s*/g, "."), iterVarName)})`);
            hasInterp = true;
          }
        }
      } else if (txt) {
        terms.push(JSON.stringify(rewriteContextualSigil(txt, iterVarName)));
      }
      continue;
    }
    if (child.kind === "comment") continue;
    if (
      child.kind === "logic" &&
      Array.isArray((child as any).body) &&
      (child as any).body.length === 1 &&
      (child as any).body[0]?.kind === "bare-expr"
    ) {
      const stmt = (child as any).body[0];
      // Markup-as-value in a textarea body is not a value-text case — bail.
      if (exprNodeHasMarkupValue(stmt.exprNode)) return null;
      const exprText = stmt.expr
        ? String(stmt.expr)
        : (stmt.exprNode ? emitStringFromTree(stmt.exprNode) : "");
      const inner = exprText.replace(/\s*\.\s*/g, ".");
      if (!inner) continue;
      terms.push(`_scrml_g.String(${lowerEachExpr(inner, iterVarName)})`);
      hasInterp = true;
      continue;
    }
    // Unsupported child shape — bail to the normal recursion.
    return null;
  }
  if (!hasInterp) return null;
  return terms.length > 0 ? terms.join(" + ") : `""`;
}

// g-each-inline-value-form-if-interp-dropped — build the RAW ternary string for a
// §17.6 value-form `if … { a } else { b }` (with else-if cascade) whose branches
// are each EXACTLY one NON-markup value `bare-expr`. Returns null when the node is
// not a value-form `if` (a multi-statement branch, or a markup-valued branch —
// the last left to the GITI-032 markup-value path). A missing `else` is ADMITTED
// (§17.6.10) and contributes `""`. Mirrors
// emit-control-flow.ts `_emitIfValueExprInner` in SHAPE, but emits the RAW
// sub-expression text via `emitStringFromTree` (NOT `emitExprField`), so the
// downstream `lowerEachExpr` performs the `@.`/`@cell`/iter-var lowering UNIFORMLY
// — the identical single-lowering path the bare-expr interp already uses.
// ⚠ This is a NARROWER subset of `isValueFormControlFlowStmt` (emit-html.ts), NOT
// lock-step: it additionally REJECTS a markup-valued branch (via
// `exprNodeHasMarkupValue`), which that classifier accepts. That is intentional —
// the each-interp path does not consume the HTML-pass slot allocation, and a
// markup branch needs the (still-open) GITI-032 markup-value-in-each lowering, not
// a raw `emitStringFromTree` of a `<span>`. A future change to the accepted branch
// SHAPES (e.g. permitting `lift`/a new value statement) must be reflected in all
// three copies (here, emit-control-flow `_emitIfValueExprInner`, emit-html
// `isValueFormIfStmt`) or they diverge — the standing near-duplicate-predicate
// hazard; a shared shape-walker parameterized by the leaf emitter would fold them.
function _eachValueFormIfRaw(node: any): string | null {
  if (!node || node.kind !== "if-stmt") return null;
  const thenStr = _eachSoleBareExprRaw(node.consequent ?? node.body ?? null);
  if (thenStr == null) return null;
  const alt = node.alternate;
  let elseStr: string | null;
  if (!alt) {
    // §17.6.10 — no `else`: false path contributes `not` (§17.6.4) → renders as
    // nothing. Kept in lock-step with emit-control-flow `_emitIfValueExprInner`
    // and emit-html `isValueFormIfStmt`, both of which admit the else-less form.
    elseStr = `""`;
  } else {
    const altArr: any[] = Array.isArray(alt) ? alt : [alt];
    if (altArr.length === 1 && altArr[0] && altArr[0].kind === "if-stmt") {
      elseStr = _eachValueFormIfRaw(altArr[0]); // else-if → nested ternary
    } else {
      elseStr = _eachSoleBareExprRaw(altArr);
    }
  }
  if (elseStr == null) return null;
  const condNode = node.condExpr ?? null;
  const cond = condNode ? emitStringFromTree(condNode) : String(node.condition ?? node.test ?? "");
  if (!cond || !cond.trim()) return null;
  return `(${cond} ? ${thenStr} : ${elseStr})`;
}

/** A branch that is EXACTLY one NON-markup value `bare-expr` → its RAW string; else null. */
function _eachSoleBareExprRaw(stmts: any): string | null {
  if (!Array.isArray(stmts) || stmts.length !== 1) return null;
  const only = stmts[0];
  if (!only || only.kind !== "bare-expr") return null;
  if (exprNodeHasMarkupValue(only.exprNode)) return null; // markup branch → GITI-032 path
  const s: string = only.exprNode ? emitStringFromTree(only.exprNode) : (only.expr ?? "");
  return (s && s.trim()) ? s : null;
}

function emitEachInterpExprToJs(
  inner: string,
  iterVarName: string,
  fragmentVar: string,
  lines: string[],
  indent: string,
  markupCapable: boolean = false,
): void {
  const rewritten = lowerEachExpr(inner, iterVarName);
  // g-each-component-and-fn-markup-not-mounted (B) — a STANDALONE `${expr}` in
  // markup position (a `logic`-child, not a `${}` embedded in a text run) can
  // resolve to a DOM node at runtime: markup is a first-class value that renders
  // wherever it lands (Pillar 1), e.g. `${rowMarkup(it.name)}`. `String()`-ing a
  // DOM node yields the literal text `[object HTMLSpanElement]`. Mount into a
  // stable wrapper span with the SAME mount-or-text guard emitEachPerItemMarkupValue
  // uses (:589) and the non-each `<span data-scrml-logic>` + `_scrml_render_value`
  // shape: a Node is appended; a non-empty string becomes a text node; ""/absence
  // renders nothing. A text-embedded interpolation stays a bare text node (textual
  // by grammar position — parity with the non-each text-run interpolation).
  if (markupCapable) {
    const wrapVar = `_scrml_each_mv_${nextLocalId()}`;
    const valVar = `_scrml_mv_v_${nextLocalId()}`;
    lines.push(`${indent}const ${wrapVar} = _scrml_g.document.createElement("span");`);
    lines.push(`${indent}${wrapVar}.setAttribute("data-scrml-mv", "");`);
    lines.push(`${indent}${fragmentVar}.appendChild(${wrapVar});`);
    const body = [
      `${indent}const ${valVar} = (${rewritten});`,
      `${indent}${wrapVar}.replaceChildren();`,
      `${indent}if (${valVar} instanceof _scrml_g.Node) ${wrapVar}.appendChild(${valVar});`,
      `${indent}else if (${valVar} !== null && ${valVar} !== undefined && ${valVar} !== "") ${wrapVar}.appendChild(_scrml_g.document.createTextNode(_scrml_g.String(${valVar})));`,
    ];
    for (const _l of maybeWrapEachPerItemEffect(body, iterVarName, indent)) lines.push(_l);
    return;
  }
  if (currentEachReconcileCtx() && currentEachReconcileCtx()!.iterVar === iterVarName) {
    const _tnVar = `_scrml_each_tn_${nextLocalId()}`;
    lines.push(`${indent}const ${_tnVar} = _scrml_g.document.createTextNode("");`);
    lines.push(`${indent}${fragmentVar}.appendChild(${_tnVar});`);
    for (const _l of maybeWrapEachPerItemEffect(
      [`${indent}${_tnVar}.textContent = _scrml_g.String(${rewritten});`], iterVarName, indent,
    )) lines.push(_l);
  } else {
    lines.push(`${indent}${fragmentVar}.appendChild(_scrml_g.document.createTextNode(_scrml_g.String(${rewritten})));`);
  }
}

// ---------------------------------------------------------------------------
// §17.1.2 — `if=` on an `<each>` positioned INSIDE another each's row
// (g-nested-each-if-guard-dropped-s469).
//
// A top-level `<each if=…>` is gated by the §17.1 mount controller: a `<template>`
// + marker in the HTML and a mount/unmount effect wired at boot (emit-html.ts
// `emitIfMountGate`). A nested `<each>` has no static HTML — its row is built by
// the outer factory at run time — so it cannot take a template. Its gate is the
// row's own inner-list effect instead: while the condition is false the inner
// mount is cleared and the collection is NOT read (§17.1.2.1 — "the iterated
// collection is not read and no rows are reconciled while `expr` is false");
// when it turns true the reconcile runs again and rebuilds the rows. The effect
// reads the condition, so it re-runs whenever a cell in it changes, in both
// directions.
//
// The condition itself is lowered by `lowerMountToggleCondition`
// (if-gate-condition.ts) — the function the top-level mount controller calls —
// from the fields `ifGateConditionFields` derives, so `if=@pw == "x"`,
// `if=fn(@a)` and `if=${ … !{ … } }` read the same here as at top level. The only
// row-specific step is scope: `@.` names the ENCLOSING row's item and a row alias
// (`y`, `y.ok`) is a plain identifier, not a cell. Before this, the nested branch
// never read `ifCond` and the inner rows rendered whatever the condition said.
// ---------------------------------------------------------------------------

/**
 * The file-scoped inputs the `if=` lowering reads (`IfGateLoweringEnv`), set by the
 * entry point that drives the row walk (`emitEachBodyRenderForFile` for Tier-1, the
 * lift lowering for Tier-0) and cleared after it. Same module-state pattern as
 * `_eachRequestIds`; codegen is synchronous.
 */
let _eachIfGateEnv: any | null = null;

/**
 * §59.8 / §59.12 — the file's value-native MAP / SET cell names, so a NESTED `<each>`'s
 * `in=` lowers a map / set iterable exactly as the top-level render fn does
 * (`rewriteMapAwareIterable`). Set by `emitEachBodyRenderForFile`; null elsewhere (the
 * nested iterable then takes the row-scope text lowering, as before).
 */
let _eachMapSetNames: { maps: Set<string>; sets: Set<string> } | null = null;

/**
 * A nested `<each>`'s `in=` source, lowered in the enclosing row's scope. A source that
 * names a value-native map / set cell takes the top level's map/set-aware lowering
 * (after `@.` is resolved to the enclosing item) — the row-scope text lowering left
 * `@m.entries()` as a method call on the plain map object (TypeError) and iterated a bare
 * `@s` as the map object instead of its elements. Every other source is unchanged.
 */
function lowerRowScopedIterable(inExpr: string, enclosingIterVar: string | null): string {
  const names = _eachMapSetNames;
  if (names && names.maps.size > 0 && typeof inExpr === "string") {
    const mentions = [...names.maps].some((n) => new RegExp("@" + _escapeForRegex(n) + "(?![\\w$])").test(inExpr));
    if (mentions) {
      const scoped = enclosingIterVar ? rewriteContextualSigil(inExpr.replace(/@\s*\.\s*/g, "@."), enclosingIterVar) : inExpr;
      return rewriteMapAwareIterable(scoped, names.maps, names.sets);
    }
  }
  return rewriteIterValueExpr(inExpr, enclosingIterVar);
}

/**
 * Set the `if=` lowering inputs for a Tier-0 (`${ for … lift }`) walk; returns the
 * previous value so the caller can restore it.
 */
export function setEachIfGateEnv(env: any | null): any | null {
  const prev = _eachIfGateEnv;
  _eachIfGateEnv = env;
  return prev;
}

/**
 * Set the file's map / set cell names for a Tier-0 (`${ for … lift }`) walk; returns the
 * previous value so the caller can restore it. See `_eachMapSetNames`.
 */
export function setEachMapSetNames(names: { maps: Set<string>; sets: Set<string> } | null): { maps: Set<string>; sets: Set<string> } | null {
  const prev = _eachMapSetNames;
  _eachMapSetNames = names;
  return prev;
}

/** Every name a row binds in the current scope: each enclosing iter var + `as (k, v)` names. */
function _rowScopeNames(enclosingIterVar: string | null): Set<string> {
  const names = new Set<string>();
  if (enclosingIterVar) names.add(enclosingIterVar);
  for (const c of _eachReconcileCtxStack) {
    names.add(c.iterVar);
    if (c.destructure) { names.add(c.destructure[0]); names.add(c.destructure[1]); }
  }
  return names;
}

/**
 * Lower the `if=` of a structural `<each>` or `<match>` that sits inside a row to a JS
 * condition evaluated in the row's scope. Returns null when the node carries no `if=`.
 * (`element` only names the element in the refusal.)
 *
 * Fails CLOSED: an `if=` value this cannot lower is refused (E-CG-003) and the gate
 * is emitted as `false` — never dropped.
 */
export function lowerRowScopedEachIfGate(
  node: any,
  enclosingIterVar: string | null,
  element: "each" | "match" = "each",
): string | null {
  const ifVal = node?.ifCond;
  if (!ifVal) return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ifGateConditionFields, lowerMountToggleCondition } = require("./if-gate-condition.ts") as typeof import("./if-gate-condition.ts");
  const gated = element === "match" ? "dispatched arm" : "list";
  const refuse = (why: string): string => {
    recordRefusedLowering(new CGError(
      "E-CG-003",
      `E-CG-003: the \`if=\` on this \`<${element}>\` inside an \`<each>\` row ${why}, so the compiler cannot gate the ` +
      `${gated}. It is refused rather than emitted ungated (§17.1.2). Write the condition as \`if=@cell\`, ` +
      `\`if=fn(…)\` or \`if=(expression)\`.`,
      ifVal.span ?? node.span ?? { start: 0, end: 0 },
    ), node);
    return "false";
  };
  let fields = ifGateConditionFields(ifVal);
  if (!fields) return refuse(`has a value of kind "${String(ifVal.kind)}"`);

  // Row scope. `@.` names the enclosing row's item; a row alias is a plain identifier.
  const rowNames = _rowScopeNames(enclosingIterVar);
  const hasSigil = (s: unknown): boolean => typeof s === "string" && /@\s*\./.test(s);
  const scopeText = (s: string): string =>
    enclosingIterVar ? rewriteContextualSigil(s.replace(/@\s*\.\s*/g, "@."), enclosingIterVar) : s;
  const scopeNode = (n: any): any => {
    if (!n || typeof n !== "object") return n;
    const clone = structuredClone(n);
    if (enclosingIterVar) rewriteEachScopeInExprNode(clone, enclosingIterVar);
    return clone;
  };
  if (ifVal.kind === "variable-ref") {
    const name = String(ifVal.name ?? "");
    const base = name.split(".")[0];
    // `@.ok` / `y` / `y.ok`: not a cell. Lower it as the expression it is, in row scope.
    if (hasSigil(name) || (!name.startsWith("@") && rowNames.has(base))) {
      fields = { condExpr: scopeText(name), condExprNode: scopeNode(ifVal.exprNode), refs: [] };
    }
  } else if (ifVal.kind === "expr") {
    if (hasSigil(ifVal.raw)) {
      fields = { ...fields, condExpr: scopeText(String(ifVal.raw ?? "")), condExprNode: scopeNode(ifVal.exprNode) };
    }
  } else if (ifVal.kind === "call-ref") {
    if (hasSigil(fields.condExpr)) fields = { ...fields, condExpr: scopeText(String(fields.condExpr)) };
  }

  const env = _eachIfGateEnv ?? { requestIds: _eachRequestIds ?? new Set<string>() };
  let lowered: string | undefined;
  try {
    lowered = lowerMountToggleCondition(fields, env);
  } catch (e) {
    return refuse(`could not be lowered (${String((e as any)?.message ?? e).slice(0, 80)})`);
  }
  if (!lowered) return refuse("has no condition");
  return lowered;
}

/**
 * The gate statement for a row-scoped `<each if=…>`, emitted at the top of the inner
 * list's effect (after the enclosing item is re-resolved, before the collection is
 * read). False → clear the inner mount and stop: no read, no reconcile, no `<empty>`
 * (§17.1.2 gates "the whole iterated list, including `<empty>`"). Because the effect
 * read the condition, it re-runs when the condition changes; true → the reconcile
 * below rebuilds the rows into the cleared mount.
 *
 * A condition that reads an item of an each further out than the immediate row is
 * re-resolved live first (`enclosingResolvePreludeLines`, the S294 mechanism), so a
 * same-key reconcile of that outer list cannot leave the gate reading a stale item.
 */
function emitRowScopedEachIfGateLines(cond: string, mountVar: string, indent: string): string[] {
  const out: string[] = [];
  for (const l of enclosingResolvePreludeLines(cond, indent)) out.push(l);
  out.push(`${indent}// §17.1.2 — this list's if=: while false the list is cleared and its collection is not read.`);
  out.push(`${indent}if (!(${cond})) {`);
  out.push(`${indent}  _scrml_each_clear(${mountVar});`);
  out.push(`${indent}  return;`);
  out.push(`${indent}}`);
  return out;
}

function renderTemplateChildToJs(
  child: any,
  iterVarName: string,
  _iterIdxName: string,
  fragmentVar: string,
  lines: string[],
  indent: string,
  engineCtx: EachEngineCtx | null = null,
  parentIsRawContent: boolean = false,
  // g-each-value-form-if-in-rcdata-body-injects-element-child — true when the
  // IMMEDIATELY enclosing per-item element is RCDATA (`isRcdataElement`, i.e.
  // `<textarea>` — the sole `rcdata: true` row in the html-elements registry).
  // Inside RCDATA a child element is not content: HTML defines the value as the
  // element's child TEXT, so an element child makes `textarea.value` read `""`
  // and the adopter's string is GONE (measured in real Chromium — see the header
  // of tests/browser/g-each-shorthand-rcdata-parent.browser.test.js). This is the
  // bare-body counterpart of the `:`-shorthand's `shMarkupCapable && !_isRcdataBody`
  // mount refusal below, reading the SAME `_isRcdataBody` local (s328) so the two
  // branches cannot drift apart — NOT a second content-model mechanism.
  // ⚠ Scope is RCDATA and nothing else, deliberately: `<option>` does NOT lose
  // data and is left on the mounting path (s328 — routing it to a stringified
  // text write replaced a correct label with "[object HTMLElement]"). Read the
  // `isRcdataElement` block comment above, and domain.map.md's RESTRICTED CONTENT
  // MODELS table, before widening this.
  parentIsRcdata: boolean = false,
  // g-each-component-and-fn-markup-not-mounted (B) — true only for a DIRECT child
  // of the each body (a top-level per-item root, rendered into `_itemFrag`). A
  // standalone `${expr}` there IS the returned reconcile node, so a markup value
  // needs a stable wrapper to be tracked/mounted (a bare text node cannot hold a
  // DOM child; the reconcile list tracks exactly one node per item). A NESTED
  // interpolation (inside an element) stays a bare text node — the common string
  // case, unchanged. See emitEachInterpExprToJs.
  isItemRoot: boolean = false,
  // g-each-tier1-if-reactive-structural — true only when this item root is the
  // SOLE structural (non-whitespace) top-level root of the each body. A per-row
  // `if=` on the sole root is lowered to a REACTIVE structural swap (element ⇄
  // comment placeholder, key transplanted); a per-row `if=` on ONE OF SEVERAL
  // roots (multi-root group) is DEFERRED to the create-time gate (a naive swap
  // would leave the head's static `_scrml_group` array stale — reorder/delete
  // would act on the wrong node). See emit at ~1102 + docs/known-gaps.md.
  isSoleItemRoot: boolean = false,
): void {
  if (!child || typeof child !== "object") return;

  // Text children are typically whitespace-only — skip empty / WS-only runs.
  if (child.kind === "text") {
    // SPEC §67.6 (S462 md phase 2) — a lowered `<md>` text node: `_mdText` is its plain text,
    // written as a text node, never parsed and never interpolated. Kept even when it is only
    // whitespace — a soft break is the `\n` between two words.
    if (typeof (child as any)._mdText === "string") {
      if ((child as any)._mdText !== "") {
        lines.push(`${indent}${fragmentVar}.appendChild(_scrml_g.document.createTextNode(${JSON.stringify((child as any)._mdText)}));`);
      }
      return;
    }
    const txt = String((child as any).value ?? (child as any).text ?? "");
    if (!txt.trim()) return;
    // SPEC §4.17 raw-content (`<pre>`/`<code>`) — emit the body VERBATIM. The
    // block splitter captured `${@.id}` as literal text (no logic node), so
    // running `rewriteContextualSigil` here would half-rewrite `@.id` to
    // `_scrml_each_item.id` and corrupt the §4.17 verbatim literal into the
    // nonsense `${_scrml_each_item.id}` (GITI-030). Top-level `<code>` already
    // ships the body verbatim; this keeps the per-item path parity-correct.
    // §4.17 (S462 Q21) — and as DISPLAY TEXT: `<` / `>` encoded, parsed through an inert
    // <template> so the author's entities (`&lt;b&gt;`) still display as the characters
    // they name and a balanced bare nested <code>/<pre> stays an element. (A text node
    // would show `&lt;b&gt;` literally and the nested wrapper as text.)
    if (parentIsRawContent) {
      for (const l of rawContentDomLines(txt, fragmentVar, () => `_scrml_raw_${nextLocalId()}`, indent)) lines.push(l);
      return;
    }
    // GITI-033 — a lifted-markup TEXT child can carry `${...}` interpolations
    // VERBATIM (the ternary-markup / match-arm markup parser keeps `<li>${@.}` as
    // a literal text child, unlike the for-lift path which hands us a `logic`
    // node). Pre-fix this text branch ran `rewriteContextualSigil` over the whole
    // string and JSON.stringify'd it, so `${@.kind}` shipped into the DOM as the
    // literal text `${_scrml_each_item.kind}` (rendered, not interpolated). Split
    // the text into literal + `${expr}` segments and lower each interpolation to
    // a per-item (live-keyed) text node — the SAME emission as the `logic`-child
    // branch. Guarded on the `${` presence, so a `logic`-node interpolation (the
    // for-lift / Bug 72 path) never reaches here → that path stays byte-identical.
    if (txt.includes("${")) {
      for (const part of splitMarkupTextInterp(txt)) {
        if (part.type === "text") {
          if (part.v) {
            const litRw = rewriteContextualSigil(part.v, iterVarName);
            lines.push(`${indent}${fragmentVar}.appendChild(_scrml_g.document.createTextNode(${JSON.stringify(litRw)}));`);
          }
        } else {
          // Collapse the BS-padded sigil-dot before lowering (mirrors the logic
          // branch's `inner` normalization) so `@ . kind` → `@.kind` lowers.
          // NOT markupCapable: a `${expr}` INTERLEAVED with literal text in a text
          // run stays a bare text node (the common string case; textual by grammar
          // position). A markup-valued `${}` mid-text-run inside <each> (e.g.
          // `<li>x ${fnMarkup()}</li>`) is a distinct, unreported latent parity gap
          // (the non-each path wraps text-run interps in `<span data-scrml-logic>`);
          // scoped out of #161 to keep this fix on the reported logic-child surface.
          emitEachInterpExprToJs(part.v.replace(/\s*\.\s*/g, "."), iterVarName, fragmentVar, lines, indent);
        }
      }
      return;
    }
    // Non-empty literal text: rewrite `@.` to iterVar, then emit as text node.
    const rewritten = rewriteContextualSigil(txt, iterVarName);
    lines.push(`${indent}${fragmentVar}.appendChild(_scrml_g.document.createTextNode(${JSON.stringify(rewritten)}));`);
    return;
  }

  // Markup node — render via createElement.
  if (child.kind === "markup") {
    const tagName = String((child as any).tag ?? (child as any).name ?? "div");
    const raw = String((child as any).raw ?? "");

    // R25-Bug-40 — SPEC §4.14 `:`-shorthand body detection.
    //
    // Two recognition paths:
    //   (a) Authoritative: BS+ast-builder sets `closerForm:"shorthand"`
    //       and `shorthandBodyRaw` (the body expression text) on the
    //       markup AST node. Prefer this when present — no regex re-scan.
    //   (b) Fallback: regex scan over raw (`detectShorthandOpener` /
    //       `extractShorthandExpr`). Maintained for any pre-S136 caller
    //       path that may surface a markup node WITHOUT the explicit
    //       fields (e.g., a future native-parser route that doesn't
    //       populate shorthandBodyRaw on each-block templateChildren).
    const closerForm = (child as any).closerForm;
    const explicitBody = (child as any).shorthandBodyRaw;
    let isShorthand: boolean;
    let shorthandExpr: string | null;
    if (closerForm === "shorthand" && typeof explicitBody === "string") {
      isShorthand = true;
      shorthandExpr = explicitBody;
    } else {
      isShorthand = detectShorthandOpener(raw);
      shorthandExpr = isShorthand ? extractShorthandExpr(raw) : null;
    }

    const elVar = `_scrml_el_${nextLocalId()}`;
    // S464 round 5 — each markup child learns its parent's tag (`refuseStaticAttrWrite`: an SVG
    // animation inside `<image>` animates an image load).
    for (const gc of ((child as any).children ?? []) as any[]) {
      if (gc && typeof gc === "object" && gc.kind === "markup") gc._parentTag = tagName;
    }
    // §4.17 (S462) — codegen backstop: `<script>` / `<style>` are never built, nor a
    // raw-content body holding their start-tag text (pre-Q21 this path asked only the
    // element rule, so such a body in an `<each>` re-parsed at codegen was a silent accept).
    if (refuseElementLowering(tagName, child as { span?: unknown }) || refuseRawContentLowering(child as any)) {
      lines.push(`${indent}${fragmentVar}.appendChild(_scrml_g.document.createComment(""));`);
      return;
    }
    // §17.1.1 (S469 review F4) — no if=/else chain is built in a row template, so an
    // `else` / `else-if=` here would render unconditionally. Refused: the recorded error
    // fails the compile (no artifact ships). The element is still walked, so the other
    // refusals its attributes / children carry are reported too.
    {
      const _attrsForElse = (child as any).attributes ?? (child as any).attrs;
      const _elseAttr = Array.isArray(_attrsForElse)
        ? _attrsForElse.find((a: any) => a && (a.name === "else" || a.name === "else-if"))
        : null;
      if (_elseAttr) refuseUnloweredElseChain(_elseAttr.name, "inside an `<each>` row", (_elseAttr.span ? _elseAttr : child) as { span?: unknown });
    }
    lines.push(`${indent}const ${elVar} = _scrml_g.document.createElement(${JSON.stringify(tagName)});`);

    // S130 HU-1 iteration Landing 2 — per-item element attribute codegen.
    //
    // Landing 1 copied EVERY attribute as an inert literal string
    // (`setAttribute(name, "")`), which silently dropped event handlers
    // (no addEventListener), `class:` bindings (no classList toggle), and
    // literalized `${...}` interpolations to the source text. Landing 2
    // emits real per-item wiring on the freshly-created element, mirroring
    // the lowering shapes the top-level codegen produces (emit-bindings.ts
    // class: toggle, emit-event-wiring.ts addEventListener) but INLINE on
    // `elVar` — the per-item factory builds DOM imperatively, so there is no
    // static-HTML placeholder + querySelector handoff. The each render fn
    // re-runs on collection change via `_scrml_effect_static`, so each item's
    // class:/interpolation re-evaluates against its current value per render
    // (same re-dispatch model the per-item match-block already uses).
    const attrs: any[] = (child as any).attributes ?? (child as any).attrs ?? [];
    // g-each-peritem-if-predicate — a per-item `if=` conditional. Build the
    // element, then gate its append on the lowered predicate below (the each
    // render-fn re-runs on collection change, so the conditional re-evaluates).
    let ifCond: string | null = null;
    for (const attr of attrs) {
      if (attr && String(attr.name ?? "") === "if") {
        const v = attr.value;
        const raw = v && v.kind === "expr" ? String(v.raw ?? "")
          : v && v.kind === "variable-ref" ? String(v.name ?? "")
          : v && v.kind === "call-ref" ? `${v.name}(${(v.args ?? []).join(", ")})`
          : v && v.kind === "string-literal" ? JSON.stringify(String(v.value ?? "")) : "";
        if (raw) {
          ifCond = lowerEachExpr(raw, iterVarName);
        } else {
          // §17.1 — fail CLOSED: an `if=` whose value this cannot read is refused, and
          // the element is gated off, never rendered ungated.
          recordRefusedLowering(new CGError(
            "E-CG-003",
            `E-CG-003: the \`if=\` on this \`<${tagName}>\` inside an \`<each>\` row has a value of kind ` +
            `"${String(v?.kind)}", so the compiler cannot gate the element. It is refused rather than rendered ` +
            `ungated (§17.1). Write the condition as \`if=@cell\`, \`if=fn(…)\` or \`if=(expression)\`.`,
            attr.span ?? (child as any).span ?? { start: 0, end: 0 },
          ), child as { span?: unknown });
          ifCond = "false";
        }
        continue;                                 // conditional, not a setAttribute
      }
      renderTemplateAttrToJs(attr, iterVarName, _iterIdxName, elVar, lines, indent, engineCtx, child);
    }

    // s328 — read ONCE here, consumed by the `:`-shorthand branch AND the
    // bare-body branch below, so those two cannot drift apart. Read the block
    // comment on `isRcdataElement` above for why the scope is RCDATA and nothing
    // else, and for the three OTHER answers to this question that this local
    // does NOT gate.
    const _isRcdataBody = isRcdataElement(tagName);

    // 6nz-F4 edge 5 — RCDATA (<textarea>) reactive body in an each per-item
    // template. Inside RCDATA a child text node IS the element's value, so the
    // per-item factory must set `elVar.value` from the concatenated body rather
    // than appending child text nodes (which would not track `.value` reliably).
    // Suppressed when a `bind:value` binding is present (that wins). Wrapped in
    // the per-item effect so it re-resolves on reconcile.
    //
    // `!isShorthand`: a shorthand body carries its expression in `shorthandExpr`,
    // not in `children`, so this children-driven derivation has nothing to read.
    // The shorthand branch below consumes the SAME `_isRcdataBody` and does its
    // own single-expression lowering.
    const _rcdataValueExpr =
      _isRcdataBody &&
      !isShorthand &&
      !eachHasBindValue(attrs) &&
      Array.isArray((child as any).children) &&
      (child as any).children.length > 0
        ? eachRcdataValueExpr((child as any).children, iterVarName)
        : null;

    if (isShorthand && shorthandExpr !== null) {
      // `:`-shorthand body — the single expression becomes the element's body:
      // mounted for flow content, `.value` for RCDATA (s328), `.textContent`
      // otherwise. Rewrite `@.` to iterVar so `<li : @.name>` → `item.name`.
      // S470 (review F1) — emitted as code below: lower a `.variant` value read.
      const exprRewritten = eachVariantTagReads(rewriteContextualSigil(shorthandExpr, iterVarName));
      // g-each-nested-markup-interp-stringifies residual-1 — a shorthand body
      // that is a CALL to a same-file markup-returning fn (`<li : badge(it)>`)
      // must MOUNT the returned DOM node, at parity with the longhand
      // `<li>${badge(it)}</li>` path (S297). Without this the node stringifies to
      // `[object HTMLSpanElement]` (Pillar 1 §1.4/§7.4, silent wrong render). The
      // discriminant is the SAME `interpMayYieldNode` "callee returns markup"
      // test the longhand site uses: a string-returning shorthand
      // (`<li : plain(it)>`) stays the byte-identical `textContent = String()`
      // text path (never over-wraps → no restricted-parent regression). Markup
      // LITERALS/ternaries in shorthand position are a DIFFERENT disposition
      // (E-CODEGEN-INVALID-LOGIC, out of scope). Guarded by a non-empty
      // `_eachMarkupFnNames` so a file with no markup-returning fns is untouched
      // (byte-identical, no parse) — the same collector the longhand path reads.
      let shMarkupCapable = false;
      if (_eachMarkupFnNames && _eachMarkupFnNames.size > 0) {
        try {
          const { parseExprToNode } = require("../expression-parser.ts") as {
            parseExprToNode: (r: string, f: string, o: number) => any;
          };
          shMarkupCapable = interpMayYieldNode(
            parseExprToNode(shorthandExpr, "", 0), _eachMarkupFnNames,
          );
        } catch { shMarkupCapable = false; }
      }
      // s328 — the mount is refused inside RCDATA, and ONLY inside RCDATA.
      // `shMarkupCapable` is a MAY-analysis: `fnBodyReturnsMarkup` admits a
      // function into `_eachMarkupFnNames` if ANY of its returns is markup, so a
      // MIXED-return `fn label(n) { if n == "" { return <i>none</i> } return n }`
      // is "markup-capable" even on the calls that hand back a plain string.
      // Pre-fix, `<textarea : label(it.name)>` therefore appended a
      // `<span data-scrml-mv>` INSIDE the textarea, and a textarea's value is its
      // child TEXT content — so `textarea.value` was "" and the adopter's string
      // was gone. MEASURED in real Chromium.
      //
      // Widening the analysis to a MUST is a separate, larger design question.
      // Widening the REFUSAL past RCDATA was tried and reverted: see the block
      // comment on `isRcdataElement` above — `<option>` does not lose data, and
      // routing it to `.textContent = String(expr)` replaced a correct label with
      // "[object HTMLElement]".
      //
      // ⚠ The #456 rationale block directly above says a string-returning
      // shorthand "never over-wraps → no restricted-parent regression". That
      // premise is FALSE and is the whole defect: `interpMayYieldNode` cannot
      // tell a string-returning CALL from a markup-returning one when the callee
      // returns both, so "string-returning shorthands stay on the text path" was
      // never something the discriminant could deliver. It is left in place
      // verbatim rather than silently rewritten — that block carries other
      // review findings still awaiting an operator ruling.
      if (shMarkupCapable && !_isRcdataBody) {
        // Mount via the shared mount-or-text wrapper (a stable
        // `<span data-scrml-mv>` child of the shorthand element, re-mounted in
        // the per-item effect). Pass the RAW expr — emitEachInterpExprToJs
        // applies its own lowerEachExpr (a superset of rewriteContextualSigil).
        emitEachInterpExprToJs(shorthandExpr, iterVarName, elVar, lines, indent, true);
      } else if (_isRcdataBody && !eachHasBindValue(attrs)) {
        // RCDATA (`<textarea>`) — the body IS the element's value. This is the
        // counterpart of the `_rcdataValueExpr` `.value` write the bare-body form
        // takes (SPEC §4.14 line 1021 byte-identity); pre-s328 the shorthand wrote
        // `.textContent`, which sets only the DEFAULT value and so stops tracking
        // once the control is dirty.
        for (const _l of maybeWrapEachPerItemEffect(
          [`${indent}${elVar}.value = _scrml_g.String(${exprRewritten});`], iterVarName, indent,
        )) lines.push(_l);
      } else {
        // Cast result to string for textContent assignment. Bug 64 (S159) —
        // live-keyed under a reconcile ctx so same-key reconcile reflects new data.
        for (const _l of maybeWrapEachPerItemEffect(
          [`${indent}${elVar}.textContent = _scrml_g.String(${exprRewritten});`], iterVarName, indent,
        )) lines.push(_l);
      }
    } else if (_rcdataValueExpr !== null) {
      // eachRcdataValueExpr already yields a string (each interp term is
      // String()-wrapped; static runs are JSON string literals), so no outer cast.
      for (const _l of maybeWrapEachPerItemEffect(
        [`${indent}${elVar}.value = ${_rcdataValueExpr};`], iterVarName, indent,
      )) lines.push(_l);
    } else if (Array.isArray((child as any).children) && (child as any).children.length > 0) {
      // Bare-body — recurse into children. SPEC §4.17 — when THIS element is a
      // raw-content element (`<pre>`/`<code>`), its captured text children must
      // emit verbatim (no `${...}` interpolation, no `@.`-sigil rewrite), so
      // flag the child recursion. The flag is local (a raw-content element has
      // a single text run and no further markup descent), so descendants of a
      // non-raw element correctly recurse with the flag cleared.
      const childIsRawContent =
        RAW_CONTENT_ELEMENT_NAMES.has(tagName.toLowerCase()) && isRawContentElement(child);
      const innerFragVar = `_scrml_frag_${nextLocalId()}`;
      lines.push(`${indent}const ${innerFragVar} = _scrml_g.document.createDocumentFragment();`);
      for (const grand of (child as any).children) {
        renderTemplateChildToJs(grand, iterVarName, _iterIdxName, innerFragVar, lines, indent, engineCtx, childIsRawContent, _isRcdataBody);
      }
      lines.push(`${indent}${elVar}.appendChild(${innerFragVar});`);
    }
    // self-closing: no body.

    if (ifCond) {
      // §17.1 — a per-row `if=` is REACTIVE + STRUCTURAL wherever it sits in the row:
      // the element is built once, and EITHER it (cond true) OR a placeholder COMMENT
      // (cond false) is in the DOM. A per-row render-gate effect swaps one for the other
      // in place (`_scrml_ifrow_apply`), so a flip of the condition — a row field, an
      // outer row, or a cell outside the row — adds/removes the element in BOTH
      // directions. The initial node is the correct one for the create-time condition,
      // and `_scrml_ifrow_apply` is a no-op while it still matches, so the synchronous
      // first effect run inside createFn moves nothing.
      //
      //   - the SOLE item root: the reconcile-tracked node; the swap transplants
      //     `_scrml_key` (g-each-tier1-if-reactive-structural).
      //   - a root of a MULTI-root item: a member of the item's node group; the swap
      //     also replaces the node in the group's array (and moves the head's
      //     `_scrml_group`), so a reorder / delete moves the live node
      //     (g-each-peritem-if-multiroot-deferred, S469).
      //   - a NESTED (non-root) element: not reconciler-tracked; a plain in-place swap
      //     (g-each-nested-peritem-if-not-reactive, S469). Before S469 both of these
      //     were a create-time append gate, which kept the element after its guard was
      //     revoked — a fail-open guard.
      const phVar = `_scrml_ph_${nextLocalId()}`;
      const curVar = `_scrml_cur_${nextLocalId()}`;
      lines.push(`${indent}const ${phVar} = _scrml_g.document.createComment("scrml-if-row");`);
      lines.push(`${indent}let ${curVar} = (${ifCond}) ? ${elVar} : ${phVar};`);
      lines.push(`${indent}${fragmentVar}.appendChild(${curVar});`);
      for (const _l of emitRowGateEffectLines(
        [`${indent}${curVar} = _scrml_ifrow_apply(${curVar}, ${elVar}, ${phVar}, (${ifCond}));`],
        iterVarName, indent,
      )) lines.push(_l);
    } else {
      lines.push(`${indent}${fragmentVar}.appendChild(${elVar});`);
    }
    return;
  }

  // Logic child `${...}` — emit as textNode of the expression value.
  // ast-builder produces logic nodes with .body[] of statements; for
  // single-expression `${expr}` the body has one bare-expr whose `expr`
  // field carries the (tokenizer-rejoined) expression text. Fall back to
  // raw scan if body[] is unavailable.
  if (child.kind === "logic") {
    let inner = "";
    // #161 follow-on — the parsed interp expr node, hoisted out of the
    // bare-expr branch so the markupCapable discriminant (interpMayYieldNode)
    // can read it at the emit call site below (where `stmt` is out of scope).
    let interpExprNode: any = null;
    const body: any[] = (child as any).body ?? [];
    if (body.length > 0 && body[0]) {
      const stmt = body[0];
      interpExprNode = (stmt as any).exprNode ?? null;
      // g-each-body-let-alias-silently-dropped (fail-closed, S339-peter) — a
      // declaration inside an `<each>` body interpolation (`${ let nm = @.name }`)
      // is NOT a supported each-body form: it has no `exprNode`/`raw`, so it fell
      // through to `inner=""` and was silently skipped below — yet a later `${nm}`
      // still lowered to a bare `String(nm)`, a dangling reference that throws
      // inside the per-item render factory and renders the WHOLE list empty, with
      // no diagnostic. SPEC §17.7.3 scopes the each body to the `@.` sigil + an
      // optional `as` alias, NOT author-declared locals; SUPPORTING them (replay
      // the binding into the factory closure) is a separate §17.7.3 ruling. Until
      // then, fail CLOSED — reject the decl loudly rather than ship a broken,
      // silently-empty render.
      //
      // S340-peter (bryan #508 review F2+F3, by construction): scan EVERY body
      // position, not just `body[0]` — a decl in a non-first statement
      // (`${ @.id  let nm = @.name }`) slipped through and re-produced the exact
      // silent miscompile one statement over. And key on the full name-binding
      // decl SET (adds `lin-decl`), not the old three-name allowlist. EXCLUDED:
      // `type-decl` (compile-time-only — no runtime local to dangle) and
      // `tilde-decl`/`~` (already fails loud via E-CODEGEN-INVALID-LOGIC).
      const declStmt = body.find(
        (s: any) => s && EACH_BODY_UNSUPPORTED_DECL_KINDS.has(s.kind as string),
      );
      if (declStmt) {
        const _kw = EACH_BODY_DECL_KEYWORD[declStmt.kind as string] ?? "let";
        _eachBindSupportCtx?.errors?.push(new CGError(
          "E-EACH-BODY-DECL-UNSUPPORTED",
          `E-EACH-BODY-DECL-UNSUPPORTED: a \`${_kw}\` declaration inside an \`<each>\` body is not ` +
          `supported — it is dropped, and any later \`\${name}\` reference to it dangles and throws at ` +
          `render (the list renders empty). Read item fields directly in the row template ` +
          `(\`\${@.field}\`, or \`\${x.field}\` with \`as x\`), or compute the value OUTSIDE the \`<each>\` ` +
          `and reference it there. (§17.7.3 — the each-body scope is the \`@.\` sigil + \`as\` alias, not author locals.)`,
          (child as any).span ?? (declStmt as any).span ?? (stmt as any).span ?? { start: 0, end: 0 },
          "error",
        ));
        return;
      }
      // g-lift-inside-each-row-or-match-arm-silently-dropped — a Tier-0
      // `${ for (…) { lift <li/> } }` accumulation block inside a row template.
      // SPEC §10.1: "When `lift` appears in an anonymous `${}` block whose
      // parent is a markup or style context, `lift` appends the value to the
      // block's accumulator array" — the row template is markup (§17.7.1), so
      // this renders. Pre-fix it was neither a bare-expr nor carried `raw`, so
      // it fell to `inner = ""` below and was SILENTLY SKIPPED (exit 0, the
      // row's `<ul>` empty). Checked AFTER the E-EACH-BODY-DECL-UNSUPPORTED
      // gate above, which still rejects a top-level declaration loudly.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { stmtContainsLift } = require("./emit-reactive-wiring.ts") as {
        stmtContainsLift: (n: any) => boolean;
      };
      if (body.some((s: any) => stmtContainsLift(s))) {
        emitEachRowLiftGroup(body, iterVarName, fragmentVar, lines, indent, (child as any).span);
        return;
      }
      // bare-expr is the common shape; lift-expr / fail-expr / etc. exist
      // but are less common in iteration body context. For Landing 1
      // baseline, route bare-expr through; other shapes get a hint.
      if (stmt.kind === "bare-expr") {
        // GITI-032 (deferred sub-case) — a markup-as-value NESTED in this
        // per-item interpolation (`${ @. == "a" ? <span>X</span> : "" }`). The
        // ast-builder gate now hands us a markup-value-bearing exprNode (was a
        // silently-dropped raw html-fragment pre-GITI-032). The match/engine arm
        // paths lower this via emitMarkupValueExpr, but the EACH per-item path
        // needs iter-var (`@.`) scope threaded INTO the markup-value DOM-build
        // (emitCreateElementFromMarkup does not yet rewrite `@.` to the iter
        // binding), so a full lowering is a separate follow-on. Until then,
        // PRESERVE the pre-GITI-032 clean-compile behavior (skip) rather than
        // emit a raw `String(< span > … )` that fails the E-CODEGEN-INVALID-LOGIC
        // gate. Surfaced as a deferred item; NOT a silent correctness change vs.
        // the prior behavior (which also did not render the markup).
        // g-each-peritem-markup-value-ternary (GITI-032 follow-on) — lower the
        // markup-as-value (build DOM, resolve `@.` to the item, live-key on
        // reconcile) instead of skipping. See emitEachPerItemMarkupValue.
        if (exprNodeHasMarkupValue((stmt as any).exprNode)) {
          emitEachPerItemMarkupValue((stmt as any).exprNode, iterVarName, fragmentVar, lines, indent);
          return;
        }
        // ExprNode-preference contract (mirrors emit-html.ts:1888 + the
        // `makeBareExpr` bridge comment in native-parser/translate-stmt.ts:
        // "codegen prefers exprNode"). The legacy ast-builder populates a
        // non-empty `expr` (tokenizer-rejoined text) AND an `exprNode`; the
        // native A1 bridge deliberately sets `expr: ""` and carries the live
        // expression in `exprNode` only. Prefer the non-empty `expr` when
        // present so the LEGACY path stays byte-identical; else fall back to
        // `emitStringFromTree(exprNode)` for the native shape.
        //
        // Uniformly apply the dot-normalization to the resolved string in
        // BOTH branches: the legacy `expr` text carries tokenizer spaces
        // around `.`, and `emitStringFromTree` re-emits the contextual sigil
        // `@.` as `@ .` (a space). `rewriteContextualSigil` only matches the
        // un-spaced `@.`, so collapsing `/\s*\.\s*/` → "." is required for
        // both the legacy `${@.}` form AND the native exprNode-derived form.
        const _exprText = stmt.expr
          ? String(stmt.expr)
          : (stmt.exprNode ? emitStringFromTree(stmt.exprNode) : "");
        inner = _exprText.replace(/\s*\.\s*/g, ".");
      } else if (stmt.kind === "if-stmt") {
        // g-each-inline-value-form-if-interp-dropped — a §17.6 value-form
        // `${ if cond { a } else { b } }` (else-if cascade) as the SOLE interp
        // content lowers to a ternary, exactly like the top-level path
        // (emit-html.ts isValueFormControlFlowStmt → emit-control-flow.ts
        // emitIfValueExpr). Without this it is neither a `bare-expr` nor carries
        // `stmt.raw`, so it fell to `inner = ""` and was SILENTLY DROPPED.
        // `_eachValueFormIfRaw` returns null for a non-value-form `if` (no else /
        // multi-statement branch) OR a MARKUP-valued branch — the latter is a
        // still-open RESIDUAL here (NOT routed anywhere).
        // ⚠ CORRECTED S371-bryan (review floor, PA-verified by execution): this
        // comment previously claimed the case "is captured in `_droppedCFStmt` so
        // the skip below WARNS instead of dropping silently." BOTH HALVES WERE
        // FALSE — `_droppedCFStmt` exists nowhere in the tree (the comment was its
        // only occurrence), and the skip below emits a JS COMMENT into the artifact
        // (`// each: empty logic interpolation skipped`), which is NOT a compiler
        // diagnostic: compile is exit 0 with nothing in `result.warnings`. The drop
        // is still SILENT to the adopter. Tracked at
        // g-each-inline-value-form-match-or-markup-branch-interp-dropped, whose
        // fix direction (b) is the real `W-EACH-VALUE-FORM-CONTROL-FLOW-DROPPED`
        // warning + its §34 catalog row. Do not read this path as loud.
        inner = _eachValueFormIfRaw(stmt) ?? "";
        // g-each-value-form-if-markup-fn-call-branch-stringifies — feed the
        // if-stmt to the markupCapable discriminant below. `_eachValueFormIfRaw`
        // lowers this to the SAME ternary the twin `${cond ? a : b}` form emits,
        // but the if-stmt carries no `exprNode`, so `interpExprNode` stayed null
        // and the interp went down the String() text path → a markup-returning
        // branch call stringified to `[object HTMLSpanElement]`. Setting it here
        // lets `interpMayYieldNode` (now if-stmt-aware) route a markup-yielding
        // value-form-if to the mount path, exactly like the ternary. A non-markup
        // value-form-if returns false there → text path, byte-identical to before.
        interpExprNode = stmt;
      } else if (typeof stmt.raw === "string") {
        inner = stmt.raw;
      } else {
        inner = "";
      }
    } else if (typeof (child as any).raw === "string") {
      // Fallback to raw text — strip `${...}` framing if present.
      const raw = String((child as any).raw ?? "");
      const m = raw.match(/^\s*\$\{\s*([\s\S]*?)\s*\}\s*$/);
      inner = m ? m[1] : raw;
    }
    if (!inner) {
      lines.push(`${indent}// each: empty logic interpolation skipped`);
      return;
    }
    // Rewrite `@.` → iter var; rewrite `@cell` → reactive_get; pass through
    // bare idents (`contact.name` etc. — the iter var binding is the for-arg
    // of the factory closure). lowerEachExpr ADDS §42 predicate lowering
    // (`is some`/`is not`/`not`) when present — g-each-peritem-if-predicate C1.
    // Bug 64 / R28-1c (S159) — inside a reconciled per-item factory this becomes
    // a LIVE-KEYED text node (re-resolve item by key on reconcile); outside a
    // reconcile ctx it is the static string append. Shared emitter (GITI-033).
    // markupCapable discriminant = "the interp value is genuinely a DOM node",
    // by EITHER of two independent facts (NOT by position):
    //   (a) isItemRoot — a standalone `${expr}` that is a DIRECT each-body child
    //       IS the returned reconcile node; a bare text node cannot hold a DOM
    //       child, so it always mounts via the stable wrapper (Pillar 1). This
    //       is a structural requirement of the reconcile list, independent of
    //       the value's type.
    //   (b) interpMayYieldNode — a NESTED interp (inside `<li>`/`<td>`) whose
    //       value calls a KNOWN markup-returning fn (or a ternary/match whose
    //       value-branches do). Previously ALL nested interps went String() →
    //       a markup-returning call stringified to `[object HTMLSpanElement]`
    //       (#161 follow-on). The discriminant is markup-RETURN, not position:
    //       a string-returning nested call (`${formatMoney(it.p)}`) stays a bare
    //       text node — wrapping it in a `<span>` would regress restricted
    //       parents (`<span>` inside `<option>`/`<textarea>` is invalid HTML).
    //   (The statically-visible markup-literal/ternary case is already mounted
    //   above via exprNodeHasMarkupValue → emitEachPerItemMarkupValue; this hole
    //   is specifically a call whose markup-ness lives in the callee's RETURN,
    //   invisible at the interp site.)
    //
    // g-each-value-form-if-in-rcdata-body-injects-element-child — and the mount
    // is REFUSED inside an RCDATA parent, exactly as the `:`-shorthand branch
    // refuses it (`shMarkupCapable && !_isRcdataBody`, same `_isRcdataBody`
    // local). The population this newly skips is precisely `<textarea>` bodies
    // (the sole `rcdata: true` registry row) whose interp reaches this recursion
    // — every member of which loses the adopter's string outright, because a
    // `<textarea>` holding an element child reports `value === ""`. Such an
    // interp falls back to the bare text node, which IS legal RCDATA content and
    // is what this path emitted before `interpExprNode` learned the if-stmt
    // shape. `isItemRoot` is deliberately OUTSIDE the refusal: `parentIsRcdata`
    // is only ever set by the enclosing-element recursion, and an item root has
    // no enclosing per-item element, so the two are mutually exclusive by
    // construction — the reconcile list's one-node-per-item requirement stands.
    // `<option>` is NOT covered here (s328: it does not lose data, and lowering
    // it broke the label instead); read the `isRcdataElement` block comment.
    const markupCapable =
      isItemRoot || (interpMayYieldNode(interpExprNode, _eachMarkupFnNames) && !parentIsRcdata);
    emitEachInterpExprToJs(inner, iterVarName, fragmentVar, lines, indent, markupCapable);
    return;
  }

  // R28-1b (S143) — block-form `<match>` that is a child of this each's body.
  // SPEC §17.7.3 + §18.0.1. Pre-fix this fell through to the unhandled-kind
  // comment (the per-item match was DROPPED) while a phantom module-scope
  // dispatcher referenced the per-item iter var at top level (undefined).
  //
  // emit-match.ts emits the render fns + wire fns (item-agnostic, module-scope)
  // and an ITEM-SCOPED dispatch fn `__scrml_match_match_<id>_dispatch(_mount, _v)`
  // (no module-scope trigger; see emit-variant-guard.ts itemScopedDispatch).
  // Here we render the match PER ITEM: create an item-local mount element,
  // append it to the item fragment, and dispatch on THIS item's discriminant
  // (`@.status` → `<iterVar>.status`, valid in the factory scope where the
  // iter var IS bound). The each render fn re-runs on collection change
  // (_scrml_effect_static), so every item re-dispatches against its current
  // value.
  if (child.kind === "match-block") {
    const matchId = (child as any).id;
    if (matchId == null) {
      lines.push(`${indent}// each: match-block missing id; cannot render per-item`);
      return;
    }
    // The item-scoped dispatch fn name mirrors emit-variant-guard.ts:
    //   `_${renderFnPrefix}_${idPrefix}_dispatch` with renderFnPrefix
    //   "_scrml_match" and idPrefix "match_<id>" → "__scrml_match_match_<id>_dispatch".
    const dispatchFnName = `__scrml_match_match_${nsId(matchId)}_dispatch`;
    const mountAttr = "data-scrml-match-mount";
    const idPrefix = `match_${nsId(matchId)}`;
    // Resolve the per-item discriminant expression from the match's `on=`.
    const discriminant = resolveMatchDiscriminantForItem(child, iterVarName);
    // Item-local mount element. Carries the same data-attr the module-scope
    // form uses (debug parity); the dispatch fn ignores the attr (mount is
    // passed in) but it makes the rendered DOM self-describing.
    const mountVar = `_scrml_match_mount_${nextLocalId()}`;
    lines.push(`${indent}const ${mountVar} = _scrml_g.document.createElement("div");`);
    lines.push(`${indent}${mountVar}.setAttribute(${JSON.stringify(mountAttr)}, ${JSON.stringify(idPrefix)});`);
    lines.push(`${indent}${fragmentVar}.appendChild(${mountVar});`);
    // Per-item dispatch. The dispatch fn tears down any prior wiring on the
    // mount (per-mount dispose) and re-renders the arm for THIS item's value.
    //
    // g-match-per-item-in-each-frozen-on-field-change (S380): the dispatch must
    // RE-FIRE on a same-key reconcile (an item's discriminant field changes), or
    // the arm freezes at its create-time value while the sibling `${item.field}`
    // interpolation updates. A keyed reconcile REUSES the item node without
    // re-running this factory, so a bare create-time call never sees the new
    // value. Route through the SAME per-item effect wrapper the interpolations
    // use (`maybeWrapEachPerItemEffect`): it re-resolves the iter var (and any
    // enclosing-each var the discriminant reads, for a nested each) via
    // `_scrml_resolve_item`, so reading the discriminant tracks it and the effect
    // re-dispatches on a field change. Outside a reconcile ctx it returns the bare
    // line unchanged (matching the interpolation's own behaviour on that path).
    //
    // g-match-inside-each-row-cannot-see-the-row-variable — the arm render /
    // wire fns live at FILE scope, so the row-scope names the arm bodies read
    // (this row's iter var, an enclosing row's, an `as (k, v)` pair) are passed
    // IN as trailing dispatch arguments — the #1022 nested-lift mechanism
    // (instance scope as parameters). emit-match stamped the list
    // (`rowScopeParams`) when it emitted the dispatch fn's matching signature.
    // Placing them on the dispatch line inside the per-item effect means the
    // effect's live re-resolution (current + any referenced enclosing item)
    // binds each to the CURRENT item, and the dispatcher re-renders the arm when
    // one changes identity (same-key replace). Absent stamp → no extra args
    // (byte-identical to pre-fix).
    const _rowScope: string[] = Array.isArray((child as any).rowScopeParams) ? (child as any).rowScopeParams : [];
    const _dispatchArgs = [mountVar, discriminant, ..._rowScope].join(", ");
    const _dispatchLine = `${indent}${dispatchFnName}(${_dispatchArgs});`;
    // §17.1.2 — the match's own `if=` (g-structural-if-inside-each-row-template-fails-open).
    // A top-level `<match if=…>` is gated by the §17.1 mount controller (a `<template>` +
    // marker); a row-scoped one has no static HTML, so its gate is the per-row dispatch
    // effect itself. The condition is lowered by the ONE row-scoped if= lowering (the
    // nested-each gate's, which calls the top-level controller's `lowerMountToggleCondition`)
    // in THIS row's scope. True → dispatch; false → the dispatcher's per-mount teardown
    // (emit-variant-guard `itemScopedTeardown`): the arm's wiring is disposed and its nodes
    // removed, and the discriminant is not read — no arm is dispatched (§17.1.2.1). The
    // effect read the condition, so it re-runs whenever it changes, both ways; it is a
    // render-gate effect (R7-1), so a write that turns the condition false unmounts the arm
    // before user effects run. An unlowerable `if=` is refused (E-CG-003) and gates false.
    const _matchGate = lowerRowScopedEachIfGate(child, iterVarName, "match");
    // The body holds code only (no comment): the enclosing-row re-resolve below scans it
    // for the outer row names the condition reads, and a comment's text would be scanned too.
    if (_matchGate !== null) {
      lines.push(`${indent}// §17.1.2 — the if= on this <match>: while false no arm is dispatched and the mounted arm is torn down.`);
    }
    const _body: string[] = _matchGate === null ? [_dispatchLine] : [
      `${indent}if (!(${_matchGate})) {`,
      `${indent}  __scrml_match_match_${nsId(matchId)}_teardown(${mountVar});`,
      `${indent}} else {`,
      `  ${_dispatchLine}`,
      `${indent}}`,
    ];
    const _wrapped = maybeWrapEachPerItemEffect(_body, iterVarName, indent, _matchGate !== null);
    if (_wrapped === _body && (_matchGate !== null || (child as any).enclosingEachEmpty === true)) {
      // No live-keyed row ctx here — a match in an `<empty>` body. Its dispatcher is
      // item-scoped (emit-match), so nothing at module scope re-dispatches it: the call
      // runs in its own effect, which re-runs when the discriminant or the if= changes.
      lines.push(`${indent}_scrml_mount_track(_scrml_effect(() => {`);
      for (const l of enclosingResolvePreludeLines(_body.join("\n"), `${indent}  `)) lines.push(l);
      for (const l of _body) lines.push("  " + l);
      lines.push(_matchGate !== null ? `${indent}}, true));` : `${indent}}));`);
      return;
    }
    for (const l of _wrapped) lines.push(l);
    return;
  }

  // each-in-enclosing-scope (S153) — a NESTED `<each>` that is a child of THIS
  // each's per-item template. SPEC §17.X + primer §6.3 (`as` alias pattern).
  //
  // The inner each's iteration source (e.g. `g.items`) and its `@.`-body
  // reference the OUTER each's iter var (`iterVarName` here), which is bound ONLY
  // inside this factory closure — never at module scope. So (unlike a top-level
  // each) the inner each gets NO module-scope render fn; collectEachBlocks marked
  // it `isNested` and emitEachBodyRenderForFile skipped it. We emit it ENTIRELY
  // INLINE here: create an item-local mount element, append it to the item
  // fragment, resolve the inner source IN THIS SCOPE (outer iter var bound), and
  // emit the inner reconcile via the SAME `emitEachReconcileLines` helper the
  // module-scope path uses. The inner factory's `@.` resolves to the INNER iter
  // var (innermost scope wins — emitEachReconcileLines passes the inner iter var
  // down to renderTemplateChildToJs). The outer factory re-runs per outer-
  // collection change (the outer each's `_scrml_effect_static`), so the inner
  // list re-renders for each outer item.
  //
  // Mirrors the R28-1b `<match>`-in-`<each>` precedent above (item-local mount +
  // inline per-item dispatch), adapted to an each whose render is non-item-
  // agnostic (the inner source depends on the outer iter var).
  if (child.kind === "each-block") {
    const innerNode = child as EachBlockAstNode;
    // Tree-shake: empty inner each (no template + no empty) renders nothing.
    if ((!Array.isArray(innerNode.templateChildren) || innerNode.templateChildren.length === 0) && !innerNode.emptyChild) {
      return;
    }
    // Resolve the inner iteration source IN THE OUTER FACTORY SCOPE. `iterVarName`
    // here is the OUTER each's iter var (the closure param), so `@.field` in the
    // inner source lowers to `<outerIterVar>.field` and a bare alias (`g.items`)
    // passes through unchanged. `@cell` → `_scrml_reactive_get("cell")`.
    let innerItemsExpr: string;
    if (innerNode.iterShape === "in") {
      innerItemsExpr = lowerRowScopedIterable(innerNode.inExprRaw ?? "[]", iterVarName);
    } else if (innerNode.iterShape === "of") {
      const ofResolved = rewriteIterValueExpr(innerNode.ofExprRaw ?? "0", iterVarName);
      innerItemsExpr = `_scrml_g.Array.from({length: _scrml_g.Number(${ofResolved}) || 0}, (_v, _i) => _i)`;
    } else {
      lines.push(`${indent}// each: nested each iter shape unresolved (neither in= nor of=); skipping`);
      return;
    }
    // The inner each's iter var is its OWN `as` alias or the synthetic default —
    // distinct from the outer iter var so the inner factory's `@.` binds to the
    // inner item. (Mirrors emitEachBodyRenderForFile iterVarName resolution.)
    const innerIterVar = (typeof innerNode.asName === "string" && innerNode.asName.length > 0)
      ? innerNode.asName
      : "_scrml_each_item";
    const innerIdxName = "_scrml_each_idx";
    // Item-local mount for the inner list. Carries the debug data-attr the
    // module-scope form uses (self-describing DOM); the inline reconcile writes
    // directly into it.
    const innerMountVar = `_scrml_each_mount_${nextLocalId()}`;
    const innerItemsVar = `_scrml_each_items_${nextLocalId()}`;
    // The item-local mount is created + appended ONCE (stable DOM node identity
    // across inner re-renders); the inner reconcile writes into it in place.
    lines.push(`${indent}const ${innerMountVar} = _scrml_g.document.createElement("div");`);
    lines.push(`${indent}${innerMountVar}.setAttribute("data-scrml-each-mount", "each_${nsId(innerNode.id)}");`);
    lines.push(`${indent}${fragmentVar}.appendChild(${innerMountVar});`);
    // g-nested-each-no-own-subscription (2026-06-21) — the inner each must own a
    // reactive subscription to ITS source so a post-mount cell update (the
    // load-on-demand case: `@shared` empty at outer-render, populated by a later
    // event) re-renders it. Pre-fix this branch read the source ONCE and ran the
    // reconcile ONCE inline (a bare IIFE) — NO subscription — so the inner list
    // froze at its outer-render-time value (EMPTY in the load-on-demand case).
    //
    // Fix (Approach C): wrap the source-read + reconcile in a PER-ITEM
    // `_scrml_effect`. This closure already binds BOTH the OUTER iter var (so a
    // source depending on the enclosing scope — `<each in=g.items>` — resolves)
    // AND the closure-captured `innerMountVar` (so the effect re-reconciles THIS
    // outer item's own mount — N outer items share the `each_<id>` data-attr, so
    // a single global renderer keyed by that id could not address them
    // individually). `_scrml_effect` un-pauses dependency tracking around its
    // body (runtime-template.js, S139 Bug 11), so the `_scrml_reactive_get(...)`
    // inside `innerItemsExpr` SUBSCRIBES correctly even though this effect is
    // created during the OUTER `_scrml_reconcile_list` pass (which pauses
    // tracking). Lifecycle is identical to the existing per-item text/class
    // effects: when the outer item is removed the effect is not explicitly
    // disposed but goes inert (its mount detached) — no NEW leak class. The
    // `return` in the empty-guard (from emitEachReconcileLines) short-circuits
    // ONLY this effect callback.
    //
    // g-nested-each-outer-key-reuse-inner-frozen (S212 Approach-C residual) — the
    // S212 effect read `innerItemsExpr` (`g.subitems`) off the CREATE-TIME OUTER
    // closure param, never re-resolved by key. So on a keyed reconcile that REUSES
    // the outer row node (same outer key) while the outer item's iterated field
    // changes (array-replace / push into `@.subitems`), the inner each stayed
    // FROZEN at the create-time outer value. Inject the OUTER-item live-keying
    // prelude (the SAME shape maybeWrapEachPerItemEffect uses for text/handlers) so
    // the source read hits the LIVE outer item: `_scrml_resolve_item` tracks the
    // OUTER mount's item slot, so the outer `_scrml_reconcile_list` re-fires this
    // inner effect, and the re-resolved `<outerIter>` re-reads the new field value.
    // The OUTER ctx is captured here (currentEachReconcileCtx() is still the OUTER
    // each's ctx — emitEachReconcileLines pushes the INNER ctx only inside the loop
    // below). _scrml_resolve_item already exists in runtime-template.js — no runtime
    // change. Null/mismatched ctx (defensive) emits the byte-identical S212 shape.
    const _outerCtx = currentEachReconcileCtx();
    // §17.1 — a per-item effect must be owned by the enclosing if= mount, or an
    // <each> inside an if= leaks ONE LIVE EFFECT PER ROW PER TOGGLE CYCLE:
    // `_scrml_mount_wire` calls `_scrml_remount_each`, which re-invokes the
    // renderer and re-creates these, while `_scrml_unmount_scope` drains nothing
    // for them (they were bare `_scrml_effect(...)` — no region-track, no cleanup
    // registration). Measured over 0-4 open/close cycles before this wrap:
    // 1 item -> 1,2,3,4,5 · 2 items -> 1,3,5,7,9 · 5 items -> 1,6,11,16,21. Each
    // leaked effect retains its detached row node and re-runs on every data
    // change. `_scrml_mount_track` is the IDENTITY outside a mount, so an <each>
    // on a page with no if= registers nothing and behaves exactly as before.
    // §17.1.2 — the inner `<each>`'s own `if=` (g-nested-each-if-guard-dropped-s469).
    // Lowered in THIS (outer-row) scope, before the reconcile ctx of the inner list
    // is pushed. See `lowerRowScopedEachIfGate`.
    const _innerGate = lowerRowScopedEachIfGate(innerNode, iterVarName);
    lines.push(`${indent}_scrml_mount_track(_scrml_effect(() => {`);
    if (_outerCtx && _outerCtx.iterVar === iterVarName) {
      lines.push(`${indent}  let ${_outerCtx.iterVar} = _scrml_resolve_item(${_outerCtx.mountVar}, ${_outerCtx.keyVar});`);
      lines.push(`${indent}  if (${_outerCtx.iterVar} === null) return;`);
      for (const l of emitDestructureBindingLines(_outerCtx.destructure, _outerCtx.iterVar, `${indent}  `)) {
        lines.push(l);
      }
    }
    if (_innerGate !== null) {
      for (const l of emitRowScopedEachIfGateLines(_innerGate, innerMountVar, `${indent}  `)) lines.push(l);
    }
    lines.push(`${indent}  const ${innerItemsVar} = ${innerItemsExpr};`);
    for (const l of emitEachReconcileLines(innerNode, innerIterVar, innerIdxName, innerMountVar, innerItemsVar, `${indent}  `, engineCtx)) {
      lines.push(l);
    }
    // S462 round 7 (R7-1): a nested list reconcile (row removal) is a render-gate
    // effect — it runs before the user effects of the write that triggers it, so
    // user code triggered by the write that turns the `if=` false never sees the
    // inner rows still mounted. The Tier-0 sibling (`emitNestedEachFromMarkup`) and
    // the top-level render fn already pass the flag; this branch had been missed.
    lines.push(`${indent}}, true));`);
    return;
  }

  // §51.0.K (S439 ruling #10) — an `<engine>` in a row is refused, never dropped.
  // SYM PASS 13.B refuses every engine in a row the TAB parsed (and marks it); this
  // backstop reaches the rows only codegen parses (an `<each>` in a `<match>` arm),
  // which before it emitted the comment below and rendered no engine at exit 0.
  // gap g-engine-inside-each-row-renders-nothing.
  // An engine reached while rendering an `<empty>` fallback (and not refused by SYM as
  // in a row) is in a NON-row position the renderer still cannot lower: E-CG-003.
  if (child.kind === "engine-decl") {
    const inEmpty = _emptyFallbackDepth > 0;
    if ((child as any)[ENGINE_IN_ROW_REFUSED] !== true) {
      recordRefusedLowering(new CGError(
        inEmpty ? "E-CG-003" : ENGINE_IN_ROW_CODE,
        inEmpty ? engineInEachEmptyMessage((child as any).governedType) : engineInEachRowMessage((child as any).governedType),
        (child as any)[ENGINE_HOST_SPAN] ?? (child as any).span ?? { start: 0, end: 0 },
      ), child);
      (child as any)[ENGINE_IN_ROW_REFUSED] = true;
    }
    lines.push(`${indent}// each: <engine> refused (${inEmpty ? "E-CG-003" : ENGINE_IN_ROW_CODE})`);
    return;
  }

  // Other node kinds — defer to a runtime-error hint so adopters see the
  // missing case (rather than silent skip).
  lines.push(`${indent}// each: unhandled template child kind="${(child as any).kind}"`);
}

// ---------------------------------------------------------------------------
// Per-item element attribute codegen (S130 HU-1 iteration Landing 2)
// ---------------------------------------------------------------------------

/**
 * Rewrite an attribute / handler-arg expression string into JS valid in the
 * each per-item factory scope (where `iterVarName` is bound):
 *   - `@.field` / `@.`  → `<iterVar>.field` / `<iterVar>` (SPEC §17.7.3 sigil)
 *   - bare `@cell`      → `_scrml_reactive_get("cell")` (file-scope reactive read)
 *
 * The BS tokenizer space-pads `.` operators in some positions
 * (`@.id` → `@ . id`); normalize the contextual-sigil dot before lowering so
 * `rewriteContextualSigil` (which matches `@.ident` without interior
 * whitespace) fires. Order matters: lower `@.` FIRST so `rewriteAtCellAccess`
 * does not mis-consume the contextual sigil's `@`.
 */
function rewriteIterValueExpr(text: string, iterVarName: string | null): string {
  if (!text || typeof text !== "string") return text;
  let expr = text.replace(/@\s*\.\s*/g, "@.");
  expr = rewriteContextualSigil(expr, iterVarName);
  expr = rewriteAtCellAccess(expr);
  // §45.1 / §45.4 (S468) — this text path ran NO equality lowering, so a per-item
  // `class=${it == @sel ? "on" : "off"}` shipped JS loose `==` (reference
  // equality for a struct row). Lower `==` / `!=` from the parsed tree, exactly
  // as the client string pipeline's Pass 18 does; unparseable text is left as is.
  expr = lowerEqualityOps(expr, { onUnparsed: "keep" });
  return expr;
}

/**
 * Bug 62 (S156) — iter-scope-ONLY lowering, used to pre-rewrite an engine
 * handler expression BEFORE handing it to the engine-aware structured path
 * (parseExprToNode + emitExprField / rewriteBlockBody).
 *
 * Lowers the iter-local `@`-forms (`@.field` → `col.field`, `@.` → `col`) and
 * collapses the BS-padded sigil-dot, but deliberately does NOT run
 * `rewriteAtCellAccess`: the bare `@cell` / `@engineVar` forms MUST survive
 * here so (a) the engine var sigil is intact for C13 detection and (b) emit-expr
 * / rewriteBlockBody can lower `@cell` reads to `_scrml_reactive_get(...)`
 * downstream. (rewriteIterValueExpr eagerly rewrites `@cell` → `_scrml_reactive_get`,
 * which would clobber `@engineVar` before the engine pass could see it.)
 */
function rewriteIterScopeOnly(text: string, iterVarName: string): string {
  if (!text || typeof text !== "string") return text;
  const expr = text.replace(/@\s*\.\s*/g, "@.");
  return rewriteContextualSigil(expr, iterVarName);
}

/**
 * g-each-peritem-if-predicate-not-lowered — lower a per-item expression that may
 * carry a §42 absence predicate (`is some` / `is not` / `is not not` / `not`).
 * The text-based `rewriteIterValueExpr` lowers iter-scope (`@.field`→iterVar) +
 * `@cell`→reactive-get but does NOT lower predicates, so `String((x is some))`
 * leaks as invalid JS. When a predicate IS present, route the (iter-lowered)
 * text through the STRUCTURED emitter (parseExprToNode → emitExprField), which
 * lowers `is some` → `(v !== null && v !== undefined)` etc.; fall back to the
 * text path on a parse failure or when no predicate is present (common case —
 * avoids the parse round-trip + any emit-expr divergence).
 */
function lowerEachExpr(text: string, iterVarName: string): string {
  const preRewritten = rewriteIterValueExpr(text, iterVarName);
  // g-request-is-some-in-each-loop-attr-misroute — does the RAW reference an id
  // this file registered as a `<request>`? Gated to registered-only (mirrors the
  // `gateToRegisteredRequests=true` regime of the sibling value/bool/class-attr
  // fix): a non-request `<#id>` (input-state ref / typo) is left on its pre-fix
  // path, so EVERY non-request each-attr stays byte-identical. When present, we
  // MUST take the structured `emitExprField` path (below) with `requestIds`
  // threaded so `<#id>` routes to the reactive `_scrml_request_<id>` object
  // (§6.7.7) — the text/predicate gate alone would either leak the `<#…>` raw
  // (no predicate) or mis-route it to the §36 input-state registry (predicate,
  // but requestIds absent → `undefined.data` → runtime TypeError).
  const _requestIds = _eachRequestIds;
  let _hasRegisteredRequest = false;
  if (
    _requestIds != null &&
    _requestIds.size > 0 &&
    typeof text === "string" &&
    text.includes("<#")
  ) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { rawReferencesRegisteredRequest } = require("./emit-expr.ts") as {
      rawReferencesRegisteredRequest: (raw: string, ids: Set<string>) => boolean;
    };
    _hasRegisteredRequest = rawReferencesRegisteredRequest(text, _requestIds);
  }
  // Route through the structured emitter when the text carries a §42 absence
  // predicate (`is some`/`is not`/`is given`/`not`) OR a bare `.Variant` enum
  // literal (leading-dot + uppercase, NOT preceded by an ident-char/`)`/`]`/`.`
  // so member access `card.id` / method-chain `foo().Bar` / `obj.Foo` are
  // EXCLUDED) — g-each-body-bare-variant-arg (S201): emit-expr.ts:295 lowers
  // `.InProgress` → its frozen string `"InProgress"`; the text path does not,
  // so a bare-variant leaked raw into the each-render-fn → E-CODEGEN-INVALID-LOGIC.
  // ...OR the raw references a registered `<#request>` (see above).
  if (
    !_hasRegisteredRequest &&
    !/\bis\s+(?:some|not|given)\b|(?:^|[^.\w@])not\s|(?:^|[^.\w$)\]])\.[A-Z]/.test(preRewritten)
  ) {
    return preRewritten;
  }
  try {
    const { parseExprToNode } = require("../expression-parser.ts") as {
      parseExprToNode: (raw: string, filePath: string, offset: number) => unknown;
    };
    const node = parseExprToNode(preRewritten, "", 0);
    if (!node || typeof node !== "object") return preRewritten;
    const { emitExprField } = require("./emit-expr.ts") as {
      emitExprField: (n: unknown, fallback: string, ctx: Record<string, unknown>) => string;
    };
    // Thread `requestIds` so a registered `<#id>` node routes to
    // `_scrml_request_<id>`. No-op for non-request exprs (emitExpr consults
    // `requestIds` ONLY on a request-ref node), so the predicate/bare-variant
    // path stays byte-identical when the file has no registered request in `text`.
    return eachMapBracketReads(emitExprField(node, preRewritten, { mode: "client", requestIds: _requestIds ?? undefined }));
  } catch (_e) {
    return preRewritten;
  }
}

/**
 * Detect the DOM event name for an event-handler attribute, or null when the
 * attribute is not an event handler.
 *   - `onclick`     → "click"   (canonical §5.2.2 form)
 *   - `on:dblclick` → "dblclick" (namespaced §5.2.3 form)
 * Conservative: `on` alone (no event suffix) and `on-...` are not events.
 */
/**
 * g-each-inline-component-prop-member-unsubstituted (Approach B, step 2/3).
 *
 * Build a JS template literal from a string-literal attr value that may carry
 * `${expr}` interpolations (`href="/x/${@.id}"`, an inlined component root
 * `class="pill ${cls(@.status)}"`). The per-item attr path previously emitted the
 * raw literal via JSON.stringify, so the `${}` shipped UNEVALUATED into the DOM.
 * Each `${...}` segment's interior is lowered via `lowerEachExpr` (iter-scope
 * rewrite + §42-predicate / bare-variant lowering); literal text is escaped for
 * the backtick context. Returns null when the value has no `${}` (caller keeps
 * the plain JSON.stringify set, byte-identical to pre-fix).
 */
function buildEachAttrTemplate(value: string, iterVarName: string): string | null {
  if (!value.includes("${")) return null;
  // S469 (review of d5f5d3ea1, MEDIUM-1) — bounded by `sliceTemplateText`, the one boundary
  // reader the client emitter and the failable-call check share (acorn's, under both goals).
  // Before, a brace counter: `<li data-v="${ /* } */ 'q\'' + 'r' }">` closed at the comment's
  // brace and the rest was emitted as code only the post-emit gate happened to reject. An
  // interpolation the slicer cannot bound is not emitted at all (null → the caller's plain
  // set; the failable-call check refuses the value).
  const { segments, unreadable } = sliceTemplateText(value, { bare: true });
  if (unreadable !== null) return null;
  let tpl = "`";
  for (const sg of segments) {
    if (sg.kind === "expr") { tpl += "${" + lowerEachExpr(sg.text, iterVarName) + "}"; continue; }
    // Literal text, escaped for the backtick context. A `\` is a literal backslash here, and
    // a `$` the slicer kept in literal text (`\${`) is escaped too, so the emitted template's
    // interpolations are EXACTLY the slicer's.
    const q = sg.text;
    for (let i = 0; i < q.length; i++) {
      const c = q[i];
      if (c === "`") tpl += "\\`";
      else if (c === "\\") tpl += "\\\\";
      else if (c === "$" && q[i + 1] === "{") tpl += "\\$";
      else tpl += c;
    }
  }
  tpl += "`";
  return tpl;
}

function eventNameForAttr(aName: string): string | null {
  if (aName.startsWith("on:")) {
    const ev = aName.slice(3);
    return ev.length > 0 ? ev : null;
  }
  if (aName.length > 2 && aName.slice(0, 2).toLowerCase() === "on") {
    // Exclude bind:/class: false hits (they never start with "on") and the
    // bare `on` directive. `onclick` → "click".
    // s456 review round 3 — HTML attribute names are case-insensitive: `ONCLICK=` / `onClick=`
    // ARE the click handler. Matched case-insensitively and mapped to the lowercase DOM event
    // name; before, `ONCLICK=hit(it.name)` was not an event attribute here, so the CALL's result
    // was written as handler text (`setAttribute("ONCLICK", String(hit(…)))`), and `onClick=`
    // registered a "Click" listener that never fires.
    return aName.slice(2).toLowerCase();
  }
  return null;
}


/**
 * g-expr-event-handler-dead-in-each (Family-A Half-2, 2026-06-25) — lower a
 * `${...}` event-handler expression into the INNER listener body statement(s)
 * that go inside the per-item `function(event) { ... }` wrapper.
 *
 * `preLowered` has iter-scope already lowered (`rewriteIterScopeOnly`: `@.field`
 * -> iterVar.field while `@cell` / `@engineVar` survive). Engine transitions are
 * intercepted by emitEngineHandlerBody BEFORE this; here we converge the
 * NON-engine fallback onto the structured emitter (the SAME emitExprField the
 * canonical top-level `buildHandlerExpr` in emit-variant-guard.ts uses), so:
 *   - arrow `(...)=>body` / `fn(params){body}`  -> the function IS the handler ->
 *     INVOKE with the DOM event: `(<fn>)(event);`. (Pre-fix the arrow was emitted
 *     as a DEAD expression statement -> the click was a silent no-op.)
 *   - bare ref `${@h}` / `${handler}`           -> invoke `<ref>(event);`.
 *   - assignment `${@cell = ...}`               -> `_scrml_reactive_set(...)` via
 *     the structured emitter (pre-fix the string-rewriter lowered the LHS to a
 *     GETTER -> `E-CODEGEN-INVALID-LOGIC: Assigning to rvalue`).
 *   - plain expr / call                          -> structured statement.
 *
 * Mirrors buildHandlerExpr's shape dispatch but is a deliberately PARALLEL impl:
 * the iter-scope pre-lowering is each-specific and the each caller supplies its
 * own `function(event){}` wrapper + Bug-73 live-keying prelude
 * (maybeWrapEachPerItemHandler), so sharing buildHandlerExpr (which returns the
 * whole listener function and closes over file-scope engine ctx) would contort
 * both sites. Function-name mangling (`mark` -> `_scrml_mark_N`) is applied by
 * the global post-fn-name-mangle pass (emit-client.ts), so call refs emit raw.
 */
function buildEachExprHandlerBody(
  preLowered: string, iterVarName: string, colorFn: ((fnText: string) => string) | null = null,
): string {
  const raw = preLowered.trim();

  // fn-shorthand `fn(params) { body }` — parseExprToNode drops the block body
  // (it returns a bare `call` to `fn`), so detect + extract the param list and
  // body by hand (the same brace-walk buildHandlerExpr uses), then emit a real
  // function and invoke it with the event.
  if (/^fn\s*\(/.test(raw)) {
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
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { rewriteBlockBody } = require("./emit-control-flow.ts") as {
        rewriteBlockBody: (b: string, d: unknown, e: EngineRewriteCtx | null) => string;
      };
      return `(function(${params}) { ${rewriteBlockBody(body, null, null)}; })(_scrml_event);`;
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { parseExprToNode } = require("../expression-parser.ts") as {
    parseExprToNode: (r: string, f: string, o: number) => any;
  };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { emitExprField } = require("./emit-expr.ts") as {
    emitExprField: (n: any, fb: string, c: Record<string, unknown>) => string;
  };

  let node: any = null;
  try {
    node = parseExprToNode(raw, "", 0);
  } catch {
    node = null;
  }
  if (!node || typeof node !== "object") {
    // Unparseable — fall back to the legacy iter-scope text rewrite (lowers
    // `@cell` too) so the handler at least compiles; the structured cases above
    // cover every shape that previously mis-lowered.
    return `${rewriteIterValueExpr(preLowered, iterVarName)};`;
  }

  return finishEachExprHandler(node, raw, preLowered, iterVarName, colorFn);
}

/**
 * S469 — `buildEachExprHandlerBody` for a value whose OWN node must be lowered (it carries a
 * TS stamp the text re-parse would lose, `hasFailableMatchStamp`): a clone of the node with
 * the row's `@.` / `as`-name idents rewritten structurally (`rewriteEachScopeInExprNode`).
 */
function buildEachExprHandlerBodyFromNode(
  exprNode: unknown, raw: string, preLowered: string, iterVarName: string,
  colorFn: ((fnText: string) => string) | null = null,
): string {
  const clone = structuredClone(exprNode) as any;
  rewriteEachScopeInExprNode(clone, iterVarName);
  return finishEachExprHandler(clone, raw.trim(), preLowered, iterVarName, colorFn);
}

/**
 * An ARROW with a `{ … }` body: an escape hatch carrying acorn's node type. Not a
 * `function` expression: called here a generator would do nothing and `this` would be
 * undefined, both silently (g-function-expression-handler-dead-at-top-level-s491).
 */
function isBlockBodiedArrowNode(node: any): boolean {
  return node.kind === "escape-hatch" && node.nativeKind === "ArrowFunctionExpression";
}

/**
 * `colorFn` applies the §13.2 handler colouring to a block-bodied arrow ITSELF,
 * as the top-level registry and `for … lift` rows do. Coloured only as a call nested in the
 * row listener, its own event parameter is not the handler's, and the
 * E-EVENT-CONTROL-AFTER-AWAIT check never sees `e.preventDefault()` after an await.
 */
function finishEachExprHandler(
  node: any, raw: string, preLowered: string, iterVarName: string,
  colorFn: ((fnText: string) => string) | null,
): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { emitExprField } = require("./emit-expr.ts") as {
    emitExprField: (n: any, fb: string, c: Record<string, unknown>) => string;
  };
  let lowered: string;
  try {
    lowered = emitExprField(node, raw, { mode: "client" });
  } catch {
    return `${rewriteIterValueExpr(preLowered, iterVarName)};`;
  }

  if (node.kind === "lambda") {
    // The arrow IS the handler — invoke it with the DOM event.
    return `(${lowered})(_scrml_event);`;
  }
  if (isBlockBodiedArrowNode(node)) {
    // g-each-block-arrow-handler-never-runs — so is a BLOCK-bodied arrow (`() => { … }`),
    // which the expression parser keeps as an escape hatch, not a `lambda`. It was emitted
    // as a bare expression statement: created on every event and never called.
    return `(${colorFn ? colorFn(lowered) : lowered})(_scrml_event);`;
  }
  if (node.kind === "ident") {
    // Bare handler reference (`${@h}` cell handler / `${localHandler}`).
    return `${lowered}(_scrml_event);`;
  }
  // Plain expression / call / assignment → structured statement.
  return `${lowered};`;
}

/**
 * Lower one per-item element attribute to inline JS on the freshly-created
 * element `elVar`. Handles the four attribute classes that Landing 1 dropped:
 *   1. `class:NAME=expr`  → `elVar.classList.toggle("NAME", !!(expr))`
 *   2. event handlers     → `elVar.addEventListener(ev, fn)`
 *   3. `${...}` / `@.x`   → `elVar.setAttribute("name", String(expr))`
 *   4. literal strings    → `elVar.setAttribute("name", "literal")`
 * plus a defensive comment for directive attrs Landing 2 still defers
 * (`bind:`, `ref=`, `transition:` — these need the reactive-binding registry
 * + static-HTML placeholder model that the per-item factory does not share).
 *
 * `@.`/`@.field` and bare `@cell` are rewritten to the factory-scope binding
 * via `rewriteIterValueExpr`. The render fn re-runs on collection change
 * (`_scrml_effect_static`), so per-item class:/interpolation re-evaluate.
 */
// KNOWN GAP g-request-is-some-in-each-loop-attr-misroute (docs/known-gaps.md) —
// a `<#request>` is-some inside a PER-ITEM `<each>`/`<for>` body attribute (e.g.
// `<li class=${<#req>.data is some ? …}>`) still mis-routes here: the per-item
// lowering (lowerEachExpr / rewriteIterValueExpr / emitExprField below) does not
// thread `requestIds`, so `<#req>` routes to the §36 `_scrml_input_state_registry`
// (which a `<request>` never populates → `undefined.data` → runtime crash) rather
// than `_scrml_request_<id>`. A SILENT MISCOMPILE (compiles clean). A sibling of
// g-request-is-some-in-value-bool-class-attr sharing the escape-hatch substrate;
// NOT fixed in that arc (the real convergent fix is the shouldSkipExprParse
// substrate S312 deliberately did not touch). See the gap entry.
function renderTemplateAttrToJs(
  attr: any,
  iterVarName: string,
  iterIdxName: string,
  elVar: string,
  lines: string[],
  indent: string,
  engineCtx: EachEngineCtx | null = null,
  elNode: any = null,
): void {
  if (!attr || typeof attr !== "object") return;
  const aName = String(attr.name ?? "");
  if (!aName) return;
  const val = attr.value;
  const valKind = val && typeof val === "object" ? String(val.kind ?? "") : "";

  // ---- (0) §5.2 (S464) — a QUOTED event-handler attribute with no `${…}` is never written
  // (E-ATTR-QUOTED-HANDLER). A row inside a `<match>` arm is re-parsed in codegen and never
  // reached VP-3; this is the backstop (one backstop, `refuseStaticAttrWrite`, which also refuses a static executable value).
  if (valKind === "string-literal" &&
      refuseStaticAttrWrite(aName, val.value, attr, elNode && typeof elNode.tag === "string" ? elNode.tag : "",
        elNode && Array.isArray(elNode.attrs) ? elNode.attrs : null,
        elNode && typeof elNode._parentTag === "string" ? elNode._parentTag : null)) {
    lines.push(`${indent}/* E-ATTR-QUOTED-HANDLER: quoted "${aName}" handler refused */`);
    return;
  }

  // ---- (1) class:NAME — conditional classList toggle ----------------------
  if (aName.startsWith("class:")) {
    const className = aName.slice("class:".length);
    if (!className) return;
    // Resolve the condition expression across the value kinds:
    //   variable-ref @.done  → `<iterVar>.done`
    //   call-ref isOk()      → `isOk()` (args rewritten)
    //   expr (@.n == 1)      → the raw expr (rewritten)
    //   string-literal "x"   → degenerate; treat as a constant truthy string
    //
    // g-class-attr-expr-not-lowered (`<each>`-body arm) — the `variable-ref` and
    // `expr` arms use `lowerEachExpr`, NOT the bare `rewriteIterValueExpr`. The
    // bare form does the ITER-SCOPE rewrite only (`@.done` → `<iterVar>.done`); it
    // does NOT lower scrml OPERATORS, so a §42 absence predicate reached the client
    // JS RAW — `classList.toggle("done", !!(_scrml_each_item.done is some))` →
    // E-CODEGEN-INVALID-LOGIC "Unexpected token". Loud-and-closed, but it made an
    // `<each>`-body `class:` with any scrml operator uncompilable.
    //
    // This restores PARITY with the value-attribute arms below (:~1915 / :~1922),
    // which have always used `lowerEachExpr` — the identical expression in the
    // identical `<each>` body compiled green as `data-done=${@.done is some}` and
    // failed as `class:done=${@.done is some}`. The top-level `class:` path lowers
    // correctly too (it routes through the structured emitter), so this arm was the
    // ONLY place the two disagreed.
    //
    // Strictly additive: `lowerEachExpr` calls `rewriteIterValueExpr` FIRST and only
    // routes through the structured emitter (parseExprToNode → emitExprField) when
    // the text actually carries a §42 predicate (`is some`/`is not`/`is given`/
    // `not`) or a bare `.Variant`. Absent those it returns the bare-form result
    // unchanged, so every already-working `class:` condition stays byte-identical.
    //
    // `call-ref` routes the reconstructed call through `lowerEachExpr` (like the
    // sibling `show=` call-ref arm below), NOT the bare `rewriteIterValueExpr`:
    // `lowerEachExpr` does the iter-scope rewrite FIRST and only escalates to the
    // structured emitter when the text carries a §42 operator (`is some`/`not`/…),
    // so a scrml operator inside a call ARG — `class:on=isReady(t.status is some)`
    // — lowers correctly instead of reaching the client JS raw as
    // E-CODEGEN-INVALID-LOGIC (g-each-peritem-class-call-ref-operator-arg-not-lowered,
    // S375). Byte-identical for an operator-free call, since `lowerEachExpr` calls
    // `rewriteIterValueExpr` first and leaves operator-free text unchanged.
    let cond: string;
    if (valKind === "variable-ref") {
      cond = lowerEachExpr(String(val.name ?? ""), iterVarName);
    } else if (valKind === "call-ref") {
      cond = lowerEachExpr(`${String(val.name ?? "")}(${serializeCallArgs(val, iterVarName)})`, iterVarName);
    } else if (valKind === "expr") {
      cond = lowerEachExpr(String(val.raw ?? ""), iterVarName);
    } else if (valKind === "string-literal") {
      cond = JSON.stringify(String(val.value ?? ""));
    } else {
      cond = "false";
    }
    if (!cond) cond = "false";
    // Bug 64 / R28-1c (S159) — was a BARE classList.toggle (sibling-gap #1: not
    // even field-mutation reactive). Now live-keyed so class: re-evaluates on
    // array-replace / reorder / in-place field mutation, matching Tier-0.
    for (const _l of maybeWrapEachPerItemEffect(
      [`${indent}${elVar}.classList.toggle(${JSON.stringify(className)}, !!(${cond}));`], iterVarName, indent,
    )) lines.push(_l);
    return;
  }

  // ---- (1b) show= — per-item reactive visibility toggle (§17.2) ------------
  // g-each-peritem-show-emits-literal-attribute (S375, dog-food): without this
  // arm, `show=` fell through to the generic value-attribute path below and
  // emitted `setAttribute("show", String(cond))` — a no-op HTML attribute — so
  // the element rendered UNCONDITIONALLY (silent-wrong: the condition had zero
  // effect). Mirror the top-level `show=` wiring (`el.style.display = cond ? ""
  // : "none"`) inline on `elVar`, resolving the condition against the iteration
  // item exactly as the sibling `class:` arm above does.
  //
  // REACTIVE (wrapped in maybeWrapEachPerItemEffect), like a per-row `if=` (the
  // element⇄comment swap, S469). `show=` only toggles CSS `display`; it never adds
  // or removes the element, and re-evaluates on in-place field mutation, matching
  // the Tier-0 top-level `show=` and the sibling `class:` binding.
  if (aName === "show") {
    let cond: string;
    if (valKind === "variable-ref") {
      cond = lowerEachExpr(String(val.name ?? ""), iterVarName);
    } else if (valKind === "call-ref") {
      // Route the reconstructed call through `lowerEachExpr` (not the bare
      // `rewriteIterValueExpr` the sibling `class:` call-ref arm uses): it does
      // the iter-scope rewrite FIRST and only escalates to the structured emitter
      // when the text carries a §42 operator (`is some`/`not`/…), so a scrml
      // operator inside a call ARG — `show=isReady(t.status is some)` — lowers
      // correctly instead of reaching the client JS raw as E-CODEGEN-INVALID-LOGIC
      // (the documented hole in the class: arm at ~:2005). Byte-identical for an
      // operator-free call.
      cond = lowerEachExpr(`${String(val.name ?? "")}(${serializeCallArgs(val, iterVarName)})`, iterVarName);
    } else if (valKind === "expr") {
      cond = lowerEachExpr(String(val.raw ?? ""), iterVarName);
    } else if (valKind === "string-literal") {
      cond = JSON.stringify(String(val.value ?? ""));
    } else {
      cond = "false";
    }
    if (!cond) cond = "false";
    for (const _l of maybeWrapEachPerItemEffect(
      [`${indent}${elVar}.style.display = (${cond}) ? "" : "none";`], iterVarName, indent,
    )) lines.push(_l);
    return;
  }

  // ---- (2) event handlers — inline addEventListener -----------------------
  // A QUOTED event attribute (`onclick="hit(it)"`) is refused at (0) above (§5.2, S464 —
  // E-ATTR-QUOTED-HANDLER); a bareword one falls through to the presence path (4) below. Until s456 it entered this branch and its listener body
  // became `/* each: unsupported event handler shape */` — the attribute silently DROPPED.
  const ev = eventNameForAttr(aName);
  if (ev !== null && valKind !== "string-literal" && valKind !== "absent" && val != null) {
    let handlerBody: string;
    const handlerSpan = (attr as { span?: unknown }).span ?? (elNode as { span?: unknown } | null)?.span;
    const boundaryId = `on${ev} <each> row`;
    // Set when the handler is a block-bodied arrow, coloured on its own (finishEachExprHandler).
    let functionValueColored = false;
    if (valKind === "call-ref") {
      const fnName = String(val.name ?? "");
      // Bug 62 (S156) — engine `.advance(.X)` (e.g. `onclick=@phase.advance(.Active)`)
      // parses as a call-ref `{ name:"@phase.advance", args:[".Active"] }`. Reconstruct
      // the call text with iter-scope-lowered args and try the engine path; if it is
      // a recognised engine transition, lower it through the canonical C13 machinery
      // (`_scrml_engine_advance` / `_scrml_engine_dispatch_message`). Otherwise the
      // existing plain-call emission stands (no regression to `onclick=fn(@.id)`).
      const callText = `${fnName}(${serializeCallArgs(val, iterVarName)})`;
      const engineLowered = engineCtx ? emitEngineHandlerBody(callText, engineCtx) : null;
      // NON-engine fallback: lower the args through the STRUCTURED emitter so a
      // bare `.Variant` call-arg (`moveTo(card.id, .InProgress)`) becomes its
      // frozen string — g-each-body-bare-variant-arg (S201). The engine path
      // above keeps the RAW serializeCallArgs callText so emitEngineHandlerBody
      // still sees the intact `.X` for `.advance(.X)` variant detection.
      handlerBody = engineLowered !== null
        ? `${engineLowered};`
        : `${fnName}(${serializeCallArgsLowered(val, iterVarName)});`;
    } else if (valKind === "expr") {
      // `${...}` form — could be an arrow/lambda or a call/assign expression.
      // Bug 62 (S156) — engine direct-write `${@phase = .Active}` (AssignExpr) and
      // engine advance `${@phase.advance(.Active)}` (CallExpr) lower through the
      // canonical write-guard / C13 machinery. The engine path receives the
      // iter-scope-prelowered text (so any `@.field` / `as`-name in args resolves
      // to the factory binding while `@engineVar` survives for engine detection).
      const preLowered = rewriteIterScopeOnly(String(val.raw ?? ""), iterVarName);
      // S437 — a §5.2.3 multi-statement handler (`{ a; b }` / `${a; b}`) carries
      // its PARSED statement list (`val.handlerBlock.stmts`, ast-builder
      // attachHandlerStatementLists). Pre-S437 this site parsed the text as ONE
      // expression and kept only the first statement
      // (g-each-row-event-handler-keeps-only-first-statement). Lower a CLONE of
      // the statement nodes as a function body through the shared
      // emitHandlerStatementList, after rewriting the row's `@.` idents to the
      // factory binding structurally (rewriteEachScopeInExprNode — the same walk
      // per-item markup values use). A 1-statement value has no handlerBlock and
      // takes the existing path below. Bug-73 live-keying still wraps the body.
      let blockBody: string | null = null;
      if (val.handlerBlock && Array.isArray(val.handlerBlock.stmts)) {
        const stmts = structuredClone(val.handlerBlock.stmts);
        rewriteEachScopeInExprNode(stmts, iterVarName);
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { emitHandlerStatementList } = require("./emit-logic.ts") as {
          emitHandlerStatementList: (stmts: any[], extras: Record<string, unknown>) => string;
        };
        blockBody = emitHandlerStatementList(stmts, {
          ...(engineCtx?.engineExprCtxExtras ?? {}),
          engineBindings: engineCtx?.engineRewriteCtx?.engineBindings ?? null,
        });
      }
      const engineLowered = blockBody === null && engineCtx ? emitEngineHandlerBody(preLowered, engineCtx) : null;
      if (blockBody !== null) {
        handlerBody = blockBody;
      } else if (engineLowered !== null) {
        handlerBody = `${engineLowered};`;
      } else {
        // g-expr-event-handler-dead-in-each (Family-A Half-2) — route the
        // NON-engine `${...}` handler through the structured emitter so an arrow
        // / fn-shorthand is INVOKED (was a dead statement), a bare cell ref is
        // invoked, and an assignment LHS lowers to `_scrml_reactive_set` (was a
        // getter-on-LHS -> E-CODEGEN-INVALID-LOGIC). Bug-73 live-keying still wraps
        // this body below so the iter var resolves to the LIVE item at fire-time.
        // S469 (g-match-failable-subject-in-handler-attribute-not-discriminated-s468) — a value
        // holding a `match` TS stamped as a match on a FAILABLE result is lowered from a CLONE of
        // its own node (row idents rewritten structurally, as the statement-list path above
        // does): re-parsing the text loses the stamp and compared the error object as a plain
        // value — `<each …><button onclick=${ @msg = match check("wrong") {…} }>` logged in.
        const colorFn = (fnText: string): string => {
          functionValueColored = true;
          return colorActiveHandler(fnText, handlerSpan, { boundaryId });
        };
        handlerBody = val.exprNode && typeof val.exprNode === "object" && hasFailableMatchStamp(val.exprNode)
          ? buildEachExprHandlerBodyFromNode(val.exprNode, String(val.raw ?? ""), preLowered, iterVarName, colorFn)
          : buildEachExprHandlerBody(preLowered, iterVarName, colorFn);
      }
    } else if (valKind === "variable-ref") {
      // `onclick=@handler` — reference a reactive/handler cell. Rewrite then
      // invoke with the event. (Not an engine transition — bare cell handler.)
      const ref = rewriteIterValueExpr(String(val.name ?? ""), iterVarName);
      handlerBody = `${ref}(_scrml_event);`;
    } else {
      // §2.2.1 — a handler value kind this emitter cannot lower is REFUSED, never a silent
      // no-op listener (run-wide sink, refused-lowering-errors.ts; s456 review).
      recordRefusedLowering(new CGError(
        "E-CG-003",
        `E-CG-003: the \`${aName}=\` event handler inside an \`<each>\` row has a value shape ` +
        `(\`${valKind || "unknown"}\`) the code generator cannot lower. Write it in a §5.2.3 form: ` +
        `a call (\`${aName}=fn(@.id)\`), a handler reference (\`${aName}=@handler\`), or an inline ` +
        `block (\`${aName}={ … }\` / \`${aName}=\${…}\`).`,
        (attr && attr.span) || (val && val.span) || { start: 0, end: 0 },
      ), attr);
      handlerBody = "/* E-CG-003: unsupported event handler shape */";
    }
    // Bug 73 — per-item handler live-keying. If a reconcile ctx is active and
    // the handler reads the iter var, prepend a fire-time re-resolution prelude
    // so the handler runs against the LIVE item (not the create-time snapshot)
    // on same-key reconcile / in-place field mutation. Global handlers and
    // literal-only bodies stay plain (gated by the iter-scope token scan).
    // g-each-mount-form-submit-no-preventdefault (ss20) — mirror the registry /
    // top-level event-wiring path (emit-event-wiring.ts L658/L680): a per-item
    // `<form onsubmit=fn()>` inside an `<each>` must auto-inject
    // `event.preventDefault()` so Enter / submit-button does NOT reload the page.
    // LOCAL injection: the each path builds its own `function(event){...}` string
    // and does NOT share the registry handler-body builder, so there is no
    // double-inject risk. preventDefault is the FIRST statement — BEFORE the
    // Bug-73 live-keying prelude — so it fires even if the prelude early-returns
    // on a stale (reconciled-away) item.
    const preventLine = ev === "submit" ? "_scrml_event.preventDefault(); " : "";
    const wrappedHandlerBody = maybeWrapEachPerItemHandler(handlerBody, iterVarName);
    // s441 (g-server-call-in-inline-handler-condition-unawaited) — a row handler
    // is built as TEXT and never reaches the function-body auto-await, so
    // `onclick=${ if (isOk(x)) {…} }` in an `<each>` tested a Promise. Apply §13.2
    // under the active client emission (js-async-analysis `colorActiveHandler`):
    // await its async calls (the handler becomes `async`), lift clean-family
    // callbacks, fail closed on what cannot be awaited and on an async fn used as
    // a value (S440 F4).
    // S446 (S439 #4) — a statement-list handler awaits a server-call cell write in
    // place, so the next statement sees the resolved value (ColorOpts doc).
    // `{}` (unchanged) below two statements; SSE generator writes keep the skip.
    // S453 (bryan S449 A3) — `boundaryId` so a logged rejection names the row
    // listener (see js-async-analysis `wrapHandlerRejectionLog`).
    const listenerText = `function(_scrml_event) { ${preventLine}${wrappedHandlerBody} }`;
    let handlerFn: string;
    if (functionValueColored) {
      // The function value already awaits its calls and logs its own rejection; the listener
      // around it only re-resolves the row and calls it. It is still recorded, so the
      // E-EVENT-UNBOUND check can report at the attribute.
      recordListenerSource(listenerText, handlerSpan, `on${ev}`);
      handlerFn = listenerText;
    } else {
      handlerFn = colorActiveHandler(listenerText, handlerSpan, {
        ...(valKind === "expr" ? activeHandlerStatementListColor(val.handlerBlock?.stmts) : {}),
        boundaryId,
      });
    }
    lines.push(`${indent}${elVar}.addEventListener(${JSON.stringify(ev)}, ${guardDetachedListener(handlerFn)});`);
    return;
  }

  // ---- bind:* — value-side wiring for OUTER/shared reactive cells (i175) ----
  // SPEC §5.4 mandates a `bind:*` directive generate BOTH the value binding and
  // the write-back handler on `<input>`/`<textarea>`/`<select>`; there is no
  // `<each>` carve-out. Wire the value side by REUSING the root-agnostic
  // `emitBindDirectiveBody` helper (emit-bindings.ts) — the SAME lowering the
  // top-level + match-arm paths use — with an each-specific `acquire` (we already
  // hold the freshly-created element local `elVar`, so no querySelector) and
  // `wrapEffect` (live-key the read-back effect to the reconcile lifecycle).
  //
  // OUT of scope (deferred LOUDLY): a bind RHS rooted in the iteration item
  // (`bind:value=@.field` / `@<iterVar>.field`) — no outer cell to write back to.
  // Emit the W-EACH-BIND-ITEM-FIELD-DEFERRED warning (§34) instead of wiring.
  if (aName.startsWith("bind:")) {
    const _bindSupport = _eachBindSupportCtx;
    // Only a `variable-ref` RHS is wireable (a `bind:` with any other value kind
    // is malformed and handled upstream). No support ctx (Tier-0 lift path) →
    // fall back to the pre-i175 deferred comment (byte-identical).
    if (_bindSupport && valKind === "variable-ref") {
      const bVarRaw = String(val.name ?? "").replace(/^@/, "").trim();
      const _recCtx = currentEachReconcileCtx();
      const _destructure = _recCtx && _recCtx.iterVar === iterVarName ? _recCtx.destructure : null;
      if (bindRhsIsIterationItem(bVarRaw, iterVarName, _destructure)) {
        // Deferred: item-field two-way bind is out of scope for i175.
        if (_bindSupport.errors) {
          _bindSupport.errors.push(new CGError(
            "W-EACH-BIND-ITEM-FIELD-DEFERRED",
            `W-EACH-BIND-ITEM-FIELD-DEFERRED: \`${aName}=@${bVarRaw}\` inside \`<each>\` binds to an ` +
            `iteration-item field. Two-way binding to a per-item field is not yet wired — the input ` +
            `will render but will not write back. Bind to an outer reactive cell (\`${aName}=@cell\`), or ` +
            `track the edit through an event handler for now. See SPEC §5.4 / §34.`,
            (attr && attr.span) ? attr.span : { start: 0, end: 0 },
            "warning",
          ));
        }
        lines.push(`${indent}// each: per-item ${aName}=@${bVarRaw} → item-field binding DEFERRED (W-EACH-BIND-ITEM-FIELD-DEFERRED)`);
        return;
      }
      // Outer / shared reactive cell — wire the value side via the shared helper.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { emitBindDirectiveBody } = require("./emit-bindings.ts") as {
        emitBindDirectiveBody: (bAttr: any, mkNode: any, opts: any) => string[];
      };
      const mkNode = elNode ?? { tag: undefined, attributes: [] };
      const bodyLines = emitBindDirectiveBody(attr, mkNode, {
        // We hold the freshly-created element directly — return it, ignore the
        // `data-scrml-bind-*` selector (there is no static-HTML placeholder here).
        acquire: (_sel: string) => elVar,
        // Live-key the read-back effect to the reconcile lifecycle so it disposes
        // with the item on list-shrink (see wrapEachValueSideEffect).
        wrapEffect: (effectCall: string) => wrapEachValueSideEffect(effectCall),
        enumVarMap: _bindSupport.enumVarMap,
        reactiveTypeMap: _bindSupport.reactiveTypeMap,
        encodingCtx: _bindSupport.encodingCtx,
        compoundLeafKeys: _bindSupport.compoundLeafKeys,
        compoundParentNames: _bindSupport.compoundParentNames,
      });
      if (bodyLines.length > 0) {
        for (const bl of bodyLines) lines.push(`${indent}${bl}`);
        return;
      }
      // Helper returned nothing (unrecognized bind flavor) — fall through to the
      // deferred comment below rather than emitting nothing.
    }
    lines.push(`${indent}// each: per-item directive attr "${aName}" deferred (Landing 2 scope: class:/events/interpolation/literals)`);
    return;
  }

  // ---- ref= / transition: — deferred (needs reactive registry) ------------
  if (aName === "ref" || aName.startsWith("transition:") ||
      aName.startsWith("in:") || aName.startsWith("out:")) {
    lines.push(`${indent}// each: per-item directive attr "${aName}" deferred (Landing 2 scope: class:/events/interpolation/literals)`);
    return;
  }

  // ---- (2.5) i174 — `value` on a form control is the `.value` PROPERTY ------
  // SPEC §5.5.4: `value=` on <input>/<textarea>/<select> owns the `.value`
  // property, not the `value` attribute. setAttribute("value", …) writes only
  // the DEFAULT value, which the browser ignores once the control is dirty, so a
  // per-item reactive value would silently stop applying (same defect the
  // top-level template-attr path carried). Mirrors emitValueAttrApply's caret-
  // safe inequality guard. (<textarea> BODY text is handled separately by the
  // RCDATA `.value` path; this covers the `value=` ATTRIBUTE form.)
  const _elTag = String((elNode && ((elNode.tag as string) ?? (elNode.name as string))) ?? "").toLowerCase();
  // Axiom ① (§5.5.4): `.value` has one wholesale owner. `bind:value` is the
  // sanctioned two-way owner (and already sets `.value` on the per-item path), so
  // only take the property route when `value=` is the sole `.value` writer.
  const _elAttrs = (elNode && (elNode.attributes ?? elNode.attrs)) ?? [];
  if (
    aName === "value" &&
    (_elTag === "input" || _elTag === "textarea" || _elTag === "select") &&
    !eachHasBindValue(_elAttrs as any[]) &&
    (valKind === "expr" || valKind === "variable-ref" || valKind === "call-ref" || valKind === "string-literal")
  ) {
    let _vexpr: string | null = null;
    if (valKind === "expr") {
      _vexpr = `_scrml_g.String(${lowerEachExpr(String(val.raw ?? ""), iterVarName)})`;
    } else if (valKind === "variable-ref") {
      _vexpr = `_scrml_g.String(${lowerEachExpr(String(val.name ?? ""), iterVarName)})`;
    } else if (valKind === "call-ref") {
      // Same call-ref lowering as the `class:`/`show=` arms: route through
      // `lowerEachExpr` (not bare `rewriteIterValueExpr`) so a §42 operator in a
      // call ARG lowers instead of reaching client JS raw. Byte-identical for an
      // operator-free call. (g-each-peritem-class-call-ref-operator-arg-not-lowered
      // class — the `value`-property sibling of the class: arm.)
      _vexpr = `_scrml_g.String(${lowerEachExpr(`${String(val.name ?? "")}(${serializeCallArgs(val, iterVarName)})`, iterVarName)})`;
    } else {
      const sv = String(val.value ?? "");
      const tpl = buildEachAttrTemplate(sv, iterVarName);
      _vexpr = tpl !== null ? tpl : JSON.stringify(sv);
    }
    const _vVar = `_scrml_v_${nextLocalId()}`;
    for (const _l of maybeWrapEachPerItemEffect(
      [
        `${indent}const ${_vVar} = ${_vexpr};`,
        `${indent}if (${elVar}.value !== ${_vVar}) ${elVar}.value = ${_vVar};`,
      ], iterVarName, indent,
    )) lines.push(_l);
    return;
  }

  // ---- (3) ${...} interpolation / @.field value → setAttribute value ------
  // Bug 64 / R28-1c (S159) — per-item attr interpolation is live-keyed too so
  // an attr value bound to item data refreshes on reconcile (matches Tier-0).
  // §5.2 rule 3 (S457) — a URL attribute on this element takes its scheme from the
  // row data, so its write goes through the runtime guard `_scrml_safe_url`.
  // S457 — an SVG animation value (`<set attributeName="href" to=it.url>`) writes the
  // animated URL attribute: guarded with that attribute as the target.
  const _urlValue = (valueJs: string): string =>
    dynamicUrlAttrNeedsGuard(_elTag, aName, _elAttrs as unknown[])
      ? wrapUrlGuard(elVar, aName, valueJs, urlGuardTarget(_elTag, aName, _elAttrs as unknown[]))
      : valueJs;
  // §5.2 (S479 carve-out 2) — a CSS-url attribute (`fill=it.paint`) or a `<link>`'s `href`: the
  // guarded setter (a refused value REMOVES the attribute). Otherwise the write is unchanged.
  const _writeGuard = dataAttrWriteGuard(_elTag, aName, _elAttrs as unknown[]);
  const _dataWrite = (valueJs: string): string =>
    _writeGuard !== null
      ? `${guardedAttrWrite(elVar, aName, valueJs, _writeGuard)};`
      : `${elVar}.setAttribute(${JSON.stringify(aName)}, ${_urlValue(valueJs)});`;
  // §5.2 (S457) — a `srcdoc` (an HTML document) or an event-handler attribute is never
  // written from row data: refused here (VP-3 refuses the srcdoc forms first; event names
  // are wired as listeners above, so this is the backstop).
  if (valKind === "expr" || valKind === "variable-ref" || valKind === "call-ref") {
    // (Wherever the write is emitted — a declared component prop written onto an expanded root too.)
    const _refused = refuseExecutableDataWrite(aName, _elTag, (attr && attr.span) || (val && val.span), attr, "inside an `<each>` row");
    if (_refused !== null) {
      lines.push(`${indent}${_refused}`);
      return;
    }
  }
  if (valKind === "expr") {
    const expr = lowerEachExpr(String(val.raw ?? ""), iterVarName);
    for (const _l of maybeWrapEachPerItemEffect(
      [`${indent}${_dataWrite(`_scrml_g.String(${expr})`)}`], iterVarName, indent,
    )) lines.push(_l);
    return;
  }
  if (valKind === "variable-ref") {
    const expr = lowerEachExpr(String(val.name ?? ""), iterVarName);
    for (const _l of maybeWrapEachPerItemEffect(
      [`${indent}${_dataWrite(`_scrml_g.String(${expr})`)}`], iterVarName, indent,
    )) lines.push(_l);
    return;
  }
  if (valKind === "call-ref") {
    // Same call-ref lowering as the `class:`/`show=` arms: route through
    // `lowerEachExpr` (not bare `rewriteIterValueExpr`) so a §42 operator in a
    // call ARG lowers instead of reaching client JS raw. Byte-identical for an
    // operator-free call. (g-each-peritem-class-call-ref-operator-arg-not-lowered
    // class — the generic value-attribute sibling of the class: arm.)
    const expr = lowerEachExpr(`${String(val.name ?? "")}(${serializeCallArgs(val, iterVarName)})`, iterVarName);
    for (const _l of maybeWrapEachPerItemEffect(
      [`${indent}${_dataWrite(`_scrml_g.String(${expr})`)}`], iterVarName, indent,
    )) lines.push(_l);
    return;
  }

  // ---- (4) literal string / absent (bareword) attr ------------------------
  if (valKind === "string-literal") {
    // g-each-inline-component-prop-member-unsubstituted (Approach B, step 2/3):
    // a string-literal attr value with `${}` interp (`href="/x/${@.id}"`, an
    // inlined component root `class="pill ${cls(@.status)}"`) must be lowered to a
    // template literal, not JSON.stringify'd raw. Live-keyed (per-item effect) so
    // the attr re-evaluates on reconcile, matching the interpolation/text paths.
    const sv = String(val.value ?? "");
    const tpl = buildEachAttrTemplate(sv, iterVarName);
    // §5.2 executable-sink rule (S456) — a QUOTED attribute whose `${…}` lands in text the browser EXECUTES
    // (an `on…` handler, `srcdoc`, a URL with a non-safe literal scheme such as
    // `javascript:`) is refused. VP-3 refuses it for every markup position before codegen;
    // this is the backstop for a row template that reaches here without VP-3 having seen it,
    // and it asks the SAME reader (`classifyInterpolatedAttrSink`) — never a second test.
    const sink = tpl !== null ? classifyInterpolatedAttrSink(aName, sv, { tag: _elTag, attrs: _elAttrs as unknown[] }) : null;
    if (sink !== null) {
      const refusal = new CGError(
        ATTR_INTERP_EXECUTABLE_CODE,
        interpolatedAttrSinkMessage(sink, aName, "", "inside an `<each>` row"),
        (attr && attr.span) || (val && val.span) || { start: 0, end: 0 },
      );
      // Same attribute identity VP-3 stamps, so api.js reports the attribute once.
      (refusal as { attrSinkKey?: string }).attrSinkKey = attrSinkKey(attr && attr.span, aName);
      recordRefusedLowering(refusal, attr);
      lines.push(`${indent}/* ${ATTR_INTERP_EXECUTABLE_CODE}: interpolated quoted "${commentText(aName)}" attribute refused (executable sink) */`);
      return;
    }
    if (tpl !== null) {
      // §5.2 rule 3 (S457) — `href="${it.url}"`: a literal prefix that commits to no scheme
      // lets the row data supply it; guard the write. A literal relative path / safe scheme
      // (`href="/u/${it.id}"`) is proven and stays byte-identical.
      const _tplValue = quotedUrlAttrNeedsGuard(_elTag, aName, sv, _elAttrs as unknown[])
        ? wrapUrlGuard(elVar, aName, tpl, urlGuardTarget(_elTag, aName, _elAttrs as unknown[]))
        : tpl;
      for (const _l of maybeWrapEachPerItemEffect(
        [`${indent}${_writeGuard !== null ? `${guardedAttrWrite(elVar, aName, tpl, _writeGuard)};` : `${elVar}.setAttribute(${JSON.stringify(aName)}, ${_tplValue});`}`], iterVarName, indent,
      )) lines.push(_l);
      return;
    }
    lines.push(`${indent}${elVar}.setAttribute(${JSON.stringify(aName)}, ${JSON.stringify(sv)});`);
    return;
  }
  if (valKind === "absent" || val == null) {
    // Bareword attribute (e.g. `disabled`): presence-only.
    lines.push(`${indent}${elVar}.setAttribute(${JSON.stringify(aName)}, "");`);
    return;
  }

  // Unknown value kind — REFUSED (§2.2.1; s456 review): the attribute would otherwise be
  // dropped with only a comment in the artifact.
  recordRefusedLowering(new CGError(
    "E-CG-003",
    `E-CG-003: the \`${aName}=\` attribute inside an \`<each>\` row has a value shape ` +
    `(\`${valKind || "unknown"}\`) the code generator cannot lower.`,
    (attr && attr.span) || (val && val.span) || { start: 0, end: 0 },
  ), attr);
  lines.push(`${indent}/* E-CG-003: per-item attr "${aName}" unhandled value kind="${valKind}" */`);
}

/**
 * Serialize a call-ref attribute value's arguments into a comma-joined JS
 * argument list, rewriting `@.`/`@cell` to the factory-scope binding. Each arg
 * is a raw expression string from the parser (e.g. "@.id", "userId", "9.99").
 */
function serializeCallArgs(callRef: any, iterVarName: string): string {
  const args: any[] = Array.isArray(callRef?.args) ? callRef.args : [];
  return args
    .map((a) => rewriteIterValueExpr(String(a ?? ""), iterVarName))
    .join(", ");
}

/**
 * g-each-body-bare-variant-arg (S201) — like serializeCallArgs, but routes each
 * RAW arg through lowerEachExpr so a bare `.Variant` enum literal
 * (`moveTo(id, .InProgress)`) lowers to its frozen string (`"InProgress"`) via
 * the structured emitter (emit-expr.ts:295) — the each-render-fn analog of the
 * Tier-0 / static-markup / `<match>`-arm bare-variant lowering, which the plain
 * serializeCallArgs (iter-scope text-rewrite only) omitted, leaking raw `.X`
 * into the handler → E-CODEGEN-INVALID-LOGIC. Per-arg (the fn name is never routed
 * through emit-expr, so no double-encoding). Used ONLY in the NON-engine
 * call-ref handler fallback; the engine path keeps the raw serializeCallArgs
 * callText so `.advance(.X)` variant detection (emitEngineHandlerBody) still
 * sees the intact bare-variant.
 */
function serializeCallArgsLowered(callRef: any, iterVarName: string): string {
  const args: any[] = Array.isArray(callRef?.args) ? callRef.args : [];
  // S469 fix round 2 (H2) — an argument holding a `match` TS stamped as a match on a FAILABLE
  // result (`onclick=say(match check(p) { … })` in a row) is lowered from a clone of its own
  // node: the text lowering re-reads it without the stamp and compared the error object as a
  // plain value (a wrong password logged in). Other arguments keep the text lowering.
  const nodes: any[] | null = Array.isArray(callRef?.argExprNodes) && callRef.argExprNodes.length === args.length
    ? callRef.argExprNodes : null;
  return args
    .map((a, i) => {
      const n = nodes ? nodes[i] : null;
      if (n && typeof n === "object" && hasFailableMatchStamp(n)) {
        const clone = structuredClone(n);
        rewriteEachScopeInExprNode(clone, iterVarName);
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { emitExprField } = require("./emit-expr.ts") as {
          emitExprField: (n: any, fb: string, c: Record<string, unknown>) => string;
        };
        return emitExprField(clone, String(a ?? ""), { mode: "client" });
      }
      return lowerEachExpr(String(a ?? ""), iterVarName);
    })
    .join(", ");
}

// ---------------------------------------------------------------------------
// R28-1b — per-item match discriminant resolution
// ---------------------------------------------------------------------------

/**
 * Resolve a block-form `<match on=...>`'s discriminant to a JS expression
 * valid in the each per-item factory scope (where `iterVarName` is bound).
 *
 * Mirrors emit-match.ts:resolveOnExpr lowering, but produces an expression
 * for INLINE per-item dispatch rather than a module-scope accessor:
 *   - `on=@.field` / `on=@.`  → `<iterVar>.field` / `<iterVar>` (the common
 *                               item-scoped form per SPEC §17.7.3 — `@.field`
 *                               and the `as`-bound `alias.field` are aliases)
 *   - `on=@cell`              → `_scrml_reactive_get("cell")` (item-independent
 *                               but legal — a file-scope cell read inside the
 *                               item factory; the each render fn re-runs on
 *                               cell change via the existing dep edge)
 *   - `on=${expr}` / other    → the inner/raw expression with `@.`/`@cell`
 *                               rewrites applied (best-effort)
 *
 * The BS tokenizer space-pads `.` operators (`@.status` → `@ . status`); the
 * rewrite tolerates surrounding whitespace.
 */
function resolveMatchDiscriminantForItem(matchBlock: any, iterVarName: string): string {
  const raw = String(matchBlock?.onExprRaw ?? "").trim();
  if (!raw) {
    // No explicit on= (auto-implied engine). Per-item-match against an engine
    // is not a meaningful shape inside an each; emit a defensive undefined so
    // the dispatch is a no-op rather than invalid JS.
    return "undefined";
  }
  // `${expr}` interpolation form — unwrap to the inner expression.
  let expr = raw;
  const dollarMatch = expr.match(/^\$\{([\s\S]*)\}$/);
  if (dollarMatch) expr = dollarMatch[1].trim();
  // The BS tokenizer space-pads `.` operators (`@.status` → `@ . status`).
  // Normalize the contextual-sigil dot so `rewriteContextualSigil` (which
  // matches `@.ident` without interior whitespace) lowers it. Conservative —
  // only collapses whitespace immediately around a `@`-led dot.
  expr = expr.replace(/@\s*\.\s*/g, "@.");
  // Lower `@.field` / `@.` to the iter var (item-scoped sigil), then lower any
  // remaining bare `@cell` to a reactive read. Order matters: `@.` first so
  // `rewriteAtCellAccess` does not mis-consume the contextual sigil.
  let out = rewriteContextualSigil(expr, iterVarName);
  out = rewriteAtCellAccess(out);
  return out;
}

// ---------------------------------------------------------------------------
// Contextual sigil resolution — `@.` → iterVar, `@.field` → iterVar.field
// ---------------------------------------------------------------------------

/**
 * Rewrite `@.` and `@.field` occurrences in a body / attribute / expression
 * string to reference the iteration variable. Per HU-1 Q6 ratification,
 * `@.` always means "the current iteration value" — inside an `in=` form
 * it's the current item, inside an `of=` form it's the current index.
 *
 * Examples:
 *   "@.name"        → "_scrml_each_item.name"   (or "contact.name" if `as contact`)
 *   "@."            → "_scrml_each_item"
 *   "Slot " + @."   → "Slot " + _scrml_each_item"  (string-concat preserved)
 *   "@.id == 0"     → "_scrml_each_item.id == 0"
 *
 * Conservative regex — replaces `@.` only when followed by a non-`@`-`{`
 * character (avoid clobbering `@x` cell access or `@.` inside string
 * literals; the latter is left in-place since string-literal handling
 * is beyond the scope of this regex pass).
 */
function rewriteContextualSigil(text: string, iterVarName: string | null): string {
  if (!text || typeof text !== "string") return text;
  // Match `@.` followed by optional dotted-ident chain. The `@.` followed by
  // end-of-string OR non-ident-char becomes the bare iter var.
  // Order matters: longest match first via greedy quantifier on `[A-Za-z0-9_]+`.
  // Match `@.identifier` first (greedy), then bare `@.`.
  return text.replace(/@\.([A-Za-z_$][A-Za-z0-9_$]*)/g, (_m, member) => `${iterVarName}.${member}`)
             .replace(/@\.(?![A-Za-z_$])/g, iterVarName);
}

// ---------------------------------------------------------------------------
// `:`-shorthand detection on per-item element openers
// ---------------------------------------------------------------------------

/**
 * Detect whether a markup opener uses the SPEC §4.14 `:`-shorthand body
 * form: `<tag attrs : expr>` with mandatory whitespace before `:` and
 * no closer.
 *
 * Returns true when the raw markup text contains a top-level ` : ` between
 * the last attribute and the closing `>` of the opener, with no matching
 * closer (`</...>`).
 */
function detectShorthandOpener(raw: string): boolean {
  if (!raw || typeof raw !== "string") return false;
  // Find opener end at top level (depth 0 outside quotes/braces).
  let depth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let inDQ = false;
  let inSQ = false;
  let openerEnd = -1;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (inDQ) { if (c === '"') inDQ = false; else if (c === "\\") i++; continue; }
    if (inSQ) { if (c === "'") inSQ = false; else if (c === "\\") i++; continue; }
    if (c === '"') { inDQ = true; continue; }
    if (c === "'") { inSQ = true; continue; }
    if (c === "{") { depth++; continue; }
    if (c === "}") { if (depth > 0) depth--; continue; }
    if (c === "(") { parenDepth++; continue; }
    if (c === ")") { if (parenDepth > 0) parenDepth--; continue; }
    if (c === "[") { bracketDepth++; continue; }
    if (c === "]") { if (bracketDepth > 0) bracketDepth--; continue; }
    if (c === ">" && depth === 0 && parenDepth === 0 && bracketDepth === 0) {
      openerEnd = i;
      break;
    }
  }
  if (openerEnd < 0) return false;
  const opener = raw.slice(0, openerEnd);
  // §4.14: `:`-shorthand requires whitespace BEFORE `:` (mandatory).
  // Look for ` :` followed by anything other than `:` (avoid `::` namespace).
  // Conservative — also require the `:` to NOT be inside a known
  // attribute-namespace prefix (`bind:`, `class:`, `on:`, `:let`).
  // Simple heuristic: a ` : ` (space-colon-space) at top level is the
  // canonical `:`-shorthand introducer.
  return / : /.test(opener);
}

/**
 * Extract the `:`-shorthand body expression text from a per-item opener.
 * Caller guarantees `detectShorthandOpener(raw)` returned true.
 */
function extractShorthandExpr(raw: string): string {
  if (!raw) return "";
  // Find the opener end at top level.
  let depth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let inDQ = false;
  let inSQ = false;
  let openerEnd = -1;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (inDQ) { if (c === '"') inDQ = false; else if (c === "\\") i++; continue; }
    if (inSQ) { if (c === "'") inSQ = false; else if (c === "\\") i++; continue; }
    if (c === '"') { inDQ = true; continue; }
    if (c === "'") { inSQ = true; continue; }
    if (c === "{") { depth++; continue; }
    if (c === "}") { if (depth > 0) depth--; continue; }
    if (c === "(") { parenDepth++; continue; }
    if (c === ")") { if (parenDepth > 0) parenDepth--; continue; }
    if (c === "[") { bracketDepth++; continue; }
    if (c === "]") { if (bracketDepth > 0) bracketDepth--; continue; }
    if (c === ">" && depth === 0 && parenDepth === 0 && bracketDepth === 0) {
      openerEnd = i;
      break;
    }
  }
  if (openerEnd < 0) return "";
  const opener = raw.slice(0, openerEnd);
  // Find ` : ` introducer.
  const m = opener.match(/ : ([\s\S]*)$/);
  if (!m) return "";
  return m[1].trim();
}

// ---------------------------------------------------------------------------
// Render <empty> sub-element to JS — bare-body markup walk.
// ---------------------------------------------------------------------------

function renderEmptyChildToJs(
  emptyChild: any,
  fragmentVar: string,
  lines: string[],
  indent: string,
  engineCtx: EachEngineCtx | null = null,
): void {
  if (!emptyChild || typeof emptyChild !== "object") return;
  // §17.1 / §17.1.1 / §17.2 (S469) — `<empty>` is a structural sub-element, not a chain level
  // or a gated host: an `if=` / `show=` / `else` / `else-if=` on it was dropped and the fallback rendered
  // whenever the list was empty, whatever the condition said. Refused (fails the compile);
  // the body is still walked so its own refusals report. Gate the whole list instead
  // (`<each if=COND …>`, §17.1.2) or put the condition inside the `<empty>` body.
  {
    const _emptyAttrs = (emptyChild as any).attributes ?? (emptyChild as any).attrs;
    if (Array.isArray(_emptyAttrs)) {
      for (const a of _emptyAttrs) {
        if (!a) continue;
        if (a.name === "if" || a.name === "show") refuseIfOnUngatedHost("empty", a, emptyChild, "an `<each>`'s `<empty>` fallback");
        else refuseUnloweredElseChain(a.name, "on an `<each>`'s `<empty>` fallback", (a.span ? a : emptyChild) as { span?: unknown },
          "Gate the whole list (`<each if=COND …>`) or put the condition inside the `<empty>` body.");
      }
    }
  }
  // R25-Bug-40 — SPEC §17.7.4 admits `<empty : "literal">` `:`-shorthand
  // form (overseer-3 separate finding). The shorthand body lives on the
  // <empty> AST node itself (closerForm:"shorthand" + shorthandBodyRaw),
  // not in its .children. Render the shorthand body as a textNode directly
  // into the empty fragment (no createElement for <empty> — it's a
  // structural sub-element, not a DOM element).
  if ((emptyChild as any).closerForm === "shorthand" && typeof (emptyChild as any).shorthandBodyRaw === "string") {
    const expr = (emptyChild as any).shorthandBodyRaw;
    // <empty> body is in outer (no-iter) scope; no `@.` substitution.
    // Rewrite bare `@cell` references via rewriteAtCellAccess for V5-strict.
    const rewritten = rewriteAtCellAccess(expr);
    lines.push(`${indent}${fragmentVar}.appendChild(_scrml_g.document.createTextNode(_scrml_g.String(${rewritten})));`);
    return;
  }
  const children = (emptyChild as any).children ?? [];
  if (!Array.isArray(children) || children.length === 0) return;
  // <empty> body is plain-markup free-text; no `@.` substitution needed
  // (empty-state can reference outer @cells but those use bare `@cell`
  // syntax, not contextual sigils).
  _emptyFallbackDepth++;
  try {
    for (const grand of children) {
      renderTemplateChildToJs(grand, "/* no iter scope in <empty> */", "", fragmentVar, lines, "  ", engineCtx);
    }
  } finally {
    _emptyFallbackDepth--;
  }
}

/** >0 while `renderEmptyChildToJs` renders an `<empty>` body (the engine backstop reads it). */
let _emptyFallbackDepth = 0;

// ---------------------------------------------------------------------------
// Iter var counter — local to a single emit
// ---------------------------------------------------------------------------

let _localIdCounter = 0;
function nextLocalId(): number {
  return ++_localIdCounter;
}
function resetLocalIdCounter(): void {
  _localIdCounter = 0;
}
/**
 * s430-emit-state-leak — per-file reset of the local-var counter. The main each
 * paths reset it per block, but the lift / markup-value path
 * (`emitNestedEachFromMarkup`) allocates without a reset, so its var names
 * (`_scrml_each_mount_N`, …) depended on the previous file's final counter value.
 * The codegen driver calls this at the head of each file.
 */
export function resetEachLocalIdCounter(): void {
  _localIdCounter = 0;
}

// ---------------------------------------------------------------------------
// Bug 64 / R28-1c (S159) — Tier-1 `<each>` per-item content reactivity on
// reconcile. Mirrors the Tier-0 (emit-lift.js) live-keyed model so BOTH tiers
// end on ONE per-item binding shape.
//
// `_scrml_reconcile_list` reuses DOM nodes for same-key items and bails the B2
// fast path without re-running the per-item factory, so per-item TEXT and class:
// bindings that closed over the create-time iter var showed stale content on
// array-replace / reorder. Worse, the Tier-1 class: lowered to a BARE
// `classList.toggle` with NO effect at all — not even field-mutation reactive.
//
// Fix: while emitting an each per-item factory body, a reconcile ctx is active
// on this stack. Per-item TEXT + class:/attr bindings then wrap in a live-keyed
// `_scrml_effect` that re-resolves the CURRENT item for the node's create-time
// key via `_scrml_resolve_item(<mount>, <keyVar>)`, rebinds the iter var, then
// evaluates the binding. The resolver read tracks the mount's item slot
// (reconcile triggers it → array-replace/reorder re-fire) and item-field reads
// through the Proxy subscribe the effect (→ in-place field mutation re-fires).
// ---------------------------------------------------------------------------

interface EachReconcileCtx {
  mountVar: string;   // the _scrml_reconcile_list container (resolve target)
  keyVar: string;     // the per-item create-time key local
  iterVar: string;    // the iteration variable name
  /**
   * §59.8 / §14.11 (S169) — the 2-name positional destructure `as (k, v)`, or
   * null. When set, every live-keyed re-resolution of `iterVar` re-derives the
   * two entry-struct field locals so the body's `${k}` / `${v}` references stay
   * live across reconcile. `[0] ← <iterVar>.key`, `[1] ← <iterVar>.value`.
   */
  destructure: [string, string] | null;
}

// Codegen is synchronous + single-threaded → a module-level stack is safe.
const _eachReconcileCtxStack: EachReconcileCtx[] = [];
function pushEachReconcileCtx(ctx: EachReconcileCtx): void { _eachReconcileCtxStack.push(ctx); }
function popEachReconcileCtx(): void { _eachReconcileCtxStack.pop(); }
function currentEachReconcileCtx(): EachReconcileCtx | null {
  const n = _eachReconcileCtxStack.length;
  return n > 0 ? _eachReconcileCtxStack[n - 1] : null;
}

// ---------------------------------------------------------------------------
// i175 (GH adopter #175) — per-item `bind:*` value-side wiring support.
//
// The per-item attr emitter (`renderTemplateAttrToJs`) is deep in the template
// walk and only receives `engineCtx`, but the shared `emitBindDirectiveBody`
// helper (emit-bindings.ts) needs the file-level enum / reactive-type / compound
// maps plus a diagnostic sink. Rather than churn the signature of every
// template-walk fn on the path, we stash those file-scoped inputs in a
// module-level context set once per file at `emitEachBodyRenderForFile` entry —
// mirroring the `_eachReconcileCtxStack` module-state pattern above (codegen is
// synchronous + single-threaded, so this is safe). When it is UNSET (e.g. the
// Tier-0 `${for…lift}` path in emit-lift.js reaches the template walk without
// going through `emitEachBodyRenderForFile`) the bind branch falls back to the
// pre-i175 deferred comment — byte-identical, no regression.
// ---------------------------------------------------------------------------
interface EachBindSupportCtx {
  enumVarMap: Map<string, string>;
  reactiveTypeMap: Map<string, string>;
  compoundLeafKeys: Set<string>;
  compoundParentNames: Set<string>;
  encodingCtx: EncodingContext | null | undefined;
  errors: CGError[] | null;
}
let _eachBindSupportCtx: EachBindSupportCtx | null = null;

// g-request-is-some-in-each-loop-attr-misroute — the file-scoped set of
// registered `<request>` ids, stashed on the SAME module-level ctx pattern as
// `_eachBindSupportCtx` (codegen is synchronous + single-threaded). Read by
// `lowerEachExpr` so a per-item each-attr expression that references a
// REGISTERED `<#id>` routes the ref to the reactive `_scrml_request_<id>`
// object (§6.7.7) instead of mis-routing to the §36 `_scrml_input_state_registry`
// (which a `<request>` never populates → `undefined.data` → runtime TypeError).
// UNSET (null) on the Tier-0 `${for…lift}` path that reaches the template walk
// without going through `emitEachBodyRenderForFile` → lowerEachExpr's gate is
// skipped → byte-identical to pre-fix (no request routing there either).
let _eachRequestIds: Set<string> | null = null;

// g-lift-inside-each-row-or-match-arm-silently-dropped — the file's binding
// registry, where a per-row `${ … lift … }` block is registered as a NESTED lift
// group (lowered later by emit-reactive-wiring Step 4b). Set by
// `emitEachBodyRenderForFile` (the Tier-1 path) and by `setEachLiftRegistry`
// around emit-reactive-wiring's Step 4b (the Tier-0 path: an `<each>` inside
// lifted markup emits its rows while Step 4b lowers the enclosing lift). Same
// module-level pattern as `_eachRequestIds` (codegen is synchronous).
let _eachLiftRegistry: { addNestedLiftGroup: (g: any) => string } | null = null;

/**
 * Set the registry the per-row lift path registers nested groups on (see
 * `_eachLiftRegistry`); returns the previous value so the caller can restore it.
 */
export function setEachLiftRegistry(
  registry: { addNestedLiftGroup: (g: any) => string } | null,
): { addNestedLiftGroup: (g: any) => string } | null {
  const prev = _eachLiftRegistry;
  _eachLiftRegistry = registry;
  return prev;
}

/**
 * s430-emit-state-leak — restore every emit-each module singleton to its initial
 * value. Called once at the head of every `runCG`, so a compile can never inherit
 * a value stranded by an earlier compile in the same process (each of these is
 * scoped by push/pop or try/finally on the normal path; an exception mid-emit is
 * the path that strands one).
 */
export function resetEachModuleState(): void {
  _localIdCounter = 0;
  _eachReconcileCtxStack.length = 0;
  _eachBindSupportCtx = null;
  _eachMarkupFnNames = null;
  _eachRequestIds = null;
  _eachLiftRegistry = null;
  _eachIfGateEnv = null;
  _eachMapSetNames = null;
}

/**
 * i175 — transform the `emitBindDirectiveBody` read-back effect call so it
 * lives + disposes with the per-item node across keyed reconcile. The helper
 * emits the effect as `_scrml_effect(() => { <el>.value = <read>; })`; we inject
 * the SAME item-resolution prelude `maybeWrapEachPerItemEffect` uses right after
 * the arrow body opens. The effect then subscribes to BOTH the outer cell (via
 * the read) AND the container's item slot (via `_scrml_resolve_item`), so:
 *   - outer-cell change → effect re-fires → item still present → `.value` set;
 *   - item removed (list shrink) → `_scrml_reconcile_list` fires the item-slot
 *     trigger → effect re-runs → `=== null` early-return → the outer-cell dep is
 *     dropped on that run, so the effect goes inert (no write to a detached node,
 *     no leak). This is the each-path analog of the arm path's `_disposers`
 *     teardown — the reconcile lifecycle is the disposal mechanism.
 *
 * The WRITE-BACK `addEventListener` is emitted ONCE inside the reconcile
 * `createFn` (which is NOT re-run for reused nodes), so there is no duplicate
 * listener on same-key reconcile — only the effect needs the live-keying.
 */
function wrapEachValueSideEffect(effectCall: string): string {
  const ctx = currentEachReconcileCtx();
  if (!ctx) return effectCall; // no reconcile ctx → bare page-lifetime effect
  const preludeParts = [
    `let ${ctx.iterVar} = _scrml_resolve_item(${ctx.mountVar}, ${ctx.keyVar});`,
    `if (${ctx.iterVar} === null) return;`,
  ];
  if (ctx.destructure) {
    preludeParts.push(`const ${ctx.destructure[0]} = ${ctx.iterVar}.key;`);
    preludeParts.push(`const ${ctx.destructure[1]} = ${ctx.iterVar}.value;`);
  }
  const prelude = preludeParts.join(" ");
  const marker = "() => { ";
  const idx = effectCall.indexOf(marker);
  if (idx === -1) return effectCall; // unexpected shape — leave untouched
  return (
    effectCall.slice(0, idx + marker.length) +
    prelude + " " +
    effectCall.slice(idx + marker.length)
  );
}

/**
 * i175 — is a `bind:*` RHS rooted in the ITERATION ITEM (`@.field` / `@.` /
 * `@<iterVar>.field`) rather than an OUTER / shared reactive cell? Item-rooted
 * binds are DEFERRED (W-EACH-BIND-ITEM-FIELD-DEFERRED) — the per-item element
 * has no outer reactive cell to write back to, and lowering the item-field
 * two-way path is out of scope for i175. `bVarRaw` is the sigil-stripped bind
 * name (e.g. `.text`, `todo.text`, `msg`).
 */
function bindRhsIsIterationItem(
  bVarRaw: string,
  iterVarName: string,
  destructure: [string, string] | null,
): boolean {
  const raw = bVarRaw.trim();
  if (raw === "" ) return false;
  if (raw.startsWith(".")) return true; // `@.field` / `@.`
  const dot = raw.indexOf(".");
  const root = dot === -1 ? raw : raw.slice(0, dot);
  if (root === iterVarName) return true;
  if (destructure && (root === destructure[0] || root === destructure[1])) return true;
  return false;
}

/**
 * §59.8 / §14.11 (S169) — emit the 2-name positional-destructure binding lines
 * for the entry-struct iterated by `<each in=@m.entries() as (k, v)>`. The
 * iterated value (`iterVarName`) is the `{ key, value }` entry struct; `as (k, v)`
 * is sugar that derives two locals: `k ← <item>.key`, `v ← <item>.value`. These
 * lines are emitted right after the item is (re)bound — at create-time in the
 * factory and inside every live-keyed effect / handler prelude — so the body's
 * `${k}` / `${v}` references resolve and stay live across reconcile.
 *
 * Returns an empty array when `destructure` is null (single-name `as e` / no
 * `as` — byte-identical to the pre-S169 emission).
 */
function emitDestructureBindingLines(
  destructure: [string, string] | null,
  iterVarName: string,
  indent: string,
): string[] {
  if (!destructure) return [];
  const [kName, vName] = destructure;
  return [
    `${indent}const ${kName} = ${iterVarName}.key;`,
    `${indent}const ${vName} = ${iterVarName}.value;`,
  ];
}

/**
 * Wrap a per-item binding's JS body lines in a live-keyed `_scrml_effect` IF a
 * reconcile ctx is active for the iter var the binding reads; otherwise return
 * the body unchanged. The `iterVarName` argument must match the active ctx
 * (nested eaches push their own ctx; the binding belongs to the innermost).
 *
 * The wrapper rebinds the iter var to the live item (resolved by the node's
 * create-time key) before running the body, so the body's `<iter>.field` reads
 * hit the live Proxy. A `=== null` guard (canonical absence, SPEC §42.5) skips
 * the body when the key is gone.
 *
 * §59.8 / §14.11 (S169) — when the active ctx carries a 2-name destructure
 * `as (k, v)`, the two entry-struct field locals are re-derived from the freshly
 * resolved item INSIDE the effect, so `${k}` / `${v}` body references stay live.
 */
/**
 * g-nested-each-inner-binding-reads-outer-var-stale-on-reconcile (S294) —
 * ENCLOSING-each live-keying. A binding inside a NESTED `<each>` may read the
 * OUTER each's iter var (`${g.name}`, `class:hidden=(g.collapsed)`, or a handler
 * `onclick=fn(g.id)`). That `g` is a CREATE-TIME closure of the outer factory;
 * on a same-key OUTER reconcile the outer factory is not re-run (node reused,
 * Bug64/S293), so the inner binding keeps reading the STALE outer object while
 * the outer item's OWN bindings reconcile. Fix: for every ENCLOSING reconcile
 * ctx (all stack entries below the current one) whose iter var / destructure
 * name the body references, emit a live re-resolve prelude
 * (`let <encVar> = _scrml_resolve_item(<encMount>, <encKey>); …`) — the enclosing
 * mount + key locals are in scope inside the inner factory. Mirrors the current-
 * ctx resolve at maybeWrapEachPerItemEffect / the Bug73 handler prelude.
 *
 * Additive: returns [] when the body references no enclosing iter var, so a
 * non-nested each (or a nested body that reads only its OWN var) is byte-identical.
 * `codeForScan` is the whitespace-joined body used ONLY for the free-identifier
 * gate (string/regex literals blanked so `log("g")` never matches enclosing `g`).
 */
function pickReferencedEnclosingCtxs(
  refs: (name: string) => boolean,
): EachReconcileCtx[] {
  const stack = _eachReconcileCtxStack;
  if (stack.length < 2) return [];
  // A name bound by a NEARER ctx SHADOWS a same-named enclosing var: the body's
  // identifier resolves to the nearer binding, so re-resolving (and re-declaring
  // with `let`) the enclosing one is both semantically wrong AND a redeclaration
  // collision (`let row` twice → E-CODEGEN-INVALID-LOGIC). Seed the bound-name set
  // with the CURRENT (top) ctx's names, then walk from the NEAREST enclosing ctx
  // outward, skipping any whose iterVar / destructure name is already bound.
  const cur = stack[stack.length - 1];
  const bound = new Set<string>([cur.iterVar]);
  if (cur.destructure) { bound.add(cur.destructure[0]); bound.add(cur.destructure[1]); }
  const picked: EachReconcileCtx[] = [];
  for (let i = stack.length - 2; i >= 0; i--) {
    const enc = stack[i];
    const names = [enc.iterVar, ...(enc.destructure ?? [])];
    const shadowed = names.some((n) => bound.has(n));
    if (!shadowed) {
      const readsIter = refs(enc.iterVar);
      const readsDestr = !!enc.destructure && (refs(enc.destructure[0]) || refs(enc.destructure[1]));
      if (readsIter || readsDestr) picked.push(enc);
    }
    for (const n of names) bound.add(n); // this ctx now shadows even-outer same-named vars
  }
  return picked.reverse(); // outermost first (stable output; independent lets)
}

/**
 * Does `blanked` (string/regex-literal-blanked code) read `name` as a FREE
 * identifier — NOT a member-access property (`obj.name` / `obj?.name`)? The
 * enclosing-var gate must exclude property positions: an inner body reading
 * `s.g` (property `.g` of its OWN item `s`) must NOT be treated as reading an
 * enclosing loop var `g` — doing so injected a spurious `_scrml_resolve_item`
 * of the outer item (a wrong null-guard early-return + an unneeded outer-list
 * subscription). `(?<![.\w$])` rejects a leading `.` (and mid-identifier
 * positions); `(?![\w$])` closes the identifier. (S294 adversarial review #2.)
 */
export function referencesFreeIdent(blanked: string, name: string): boolean {
  if (!name) return false;
  return new RegExp("(?<![.\\w$])" + _escapeForRegex(name) + "(?![\\w$])").test(blanked);
}

function enclosingResolvePreludeLines(codeForScan: string, indent: string): string[] {
  const stack = _eachReconcileCtxStack;
  if (stack.length < 2) return []; // no enclosing ctx → nothing to re-resolve
  const blanked = blankStringAndRegexLiterals(codeForScan);
  const refs = (name: string): boolean => referencesFreeIdent(blanked, name);
  const out: string[] = [];
  for (const enc of pickReferencedEnclosingCtxs(refs)) {
    out.push(`${indent}let ${enc.iterVar} = _scrml_resolve_item(${enc.mountVar}, ${enc.keyVar});`);
    out.push(`${indent}if (${enc.iterVar} === null) return;`);
    for (const l of emitDestructureBindingLines(enc.destructure, enc.iterVar, indent)) out.push(l);
  }
  return out;
}

/**
 * §17.1 / §17.1.2 (S469) — the per-row RENDER-GATE effect a row-scoped `if=` runs in
 * (a markup `if=` swap, a `<match if=…>` dispatch gate). Inside a live-keyed row this is
 * `maybeWrapEachPerItemEffect(…, gate = true)` — the row item (and any outer row item
 * the body reads) is re-resolved by key first. Where no row ctx is live (an `<empty>`
 * body) the body still gets its own effect: a gate evaluated once is not a gate.
 * `bodyLines` must be code only — the outer-row scan reads their text.
 */
function emitRowGateEffectLines(bodyLines: string[], iterVarName: string, indent: string): string[] {
  const wrapped = maybeWrapEachPerItemEffect(bodyLines, iterVarName, indent, true);
  if (wrapped !== bodyLines) return wrapped;
  const out: string[] = [`${indent}_scrml_mount_track(_scrml_effect(() => {`];
  for (const l of enclosingResolvePreludeLines(bodyLines.join("\n"), `${indent}  `)) out.push(l);
  for (const l of bodyLines) out.push("  " + l);
  out.push(`${indent}}, true));`);
  return out;
}

function maybeWrapEachPerItemEffect(bodyLines: string[], iterVarName: string, indent: string, gate = false): string[] {
  const ctx = currentEachReconcileCtx();
  if (!ctx || ctx.iterVar !== iterVarName) return bodyLines;
  const out: string[] = [];
  // §17.1 — a per-item effect must be owned by the enclosing if= mount, or an
  // <each> inside an if= leaks ONE LIVE EFFECT PER ROW PER TOGGLE CYCLE:
  // `_scrml_mount_wire` calls `_scrml_remount_each`, which re-invokes the
  // renderer and re-creates these, while `_scrml_unmount_scope` drains nothing
  // for them (they were bare `_scrml_effect(...)` — no region-track, no cleanup
  // registration). Measured over 0-4 open/close cycles before this wrap:
  // 1 item -> 1,2,3,4,5 · 2 items -> 1,3,5,7,9 · 5 items -> 1,6,11,16,21. Each
  // leaked effect retains its detached row node and re-runs on every data
  // change. `_scrml_mount_track` is the IDENTITY outside a mount, so an <each>
  // on a page with no if= registers nothing and behaves exactly as before.
  out.push(`${indent}_scrml_mount_track(_scrml_effect(() => {`);
  out.push(`${indent}  let ${ctx.iterVar} = _scrml_resolve_item(${ctx.mountVar}, ${ctx.keyVar});`);
  out.push(`${indent}  if (${ctx.iterVar} === null) return;`);
  for (const l of emitDestructureBindingLines(ctx.destructure, ctx.iterVar, `${indent}  `)) {
    out.push(l);
  }
  // Nested each: also re-resolve any ENCLOSING iter var the body reads, so an
  // inner binding over the OUTER loop var stays live across a same-key outer
  // reconcile (g-nested-each-inner-binding-reads-outer-var-stale-on-reconcile).
  for (const l of enclosingResolvePreludeLines(bodyLines.join("\n"), `${indent}  `)) out.push(l);
  // Re-indent body lines +2 so the wrapped statement nests cleanly inside the
  // effect (the caller passes them at the binding's own indent).
  for (const l of bodyLines) out.push("  " + l);
  // S462 round 7 (R7-1): `gate` — a render-gate effect (a per-row `if=` swap).
  out.push(gate ? `${indent}}, true));` : `${indent}}));`);
  return out;
}

// ---------------------------------------------------------------------------
// Bug 73 (sibling-gap #2 of Bug 64) — per-item EVENT HANDLER live-keying.
//
// A per-item handler emitted inside a reconcile factory closes over the
// CREATE-TIME iter var (`function(event) { fn(<iterVar>.field) }`). On a
// same-key reconcile (array-replace with a new same-key object / in-place field
// mutation) `_scrml_reconcile_list` REUSES the DOM node, so the handler keeps
// firing with the STALE create-time snapshot while the display binding (Bug 64)
// already shows live data. Fix: when the handler READS the iter var, prepend a
// fire-time re-resolution prelude (`let <iterVar> = _scrml_resolve_item(<mount>,
// <keyVar>); if (<iterVar> === null) return;`) so the handler body's
// `<iterVar>.field` reads hit the LIVE item at click time.
//
// Distinct from the DISPLAY effect helper above: a handler is NOT wrapped in
// `_scrml_effect` (it has no reactive subscription — it re-resolves only when
// the user fires it). The prelude is plain statements inside the existing
// `function(event) { ... }` listener body.
// ---------------------------------------------------------------------------

/**
 * Blank the CONTENTS of string / template / regex literals in `code` so a
 * subsequent identifier token-scan does not match an iter-var name that only
 * appears inside a literal (e.g. `log("it works")` must not match iterVar
 * `it`). Quotes/backticks/slashes are preserved as structure; only the bytes
 * between delimiters are replaced with spaces (length-preserving). A template's
 * `${ … }` slots are CODE and are kept (nested literals in them blanked in turn):
 * blanked, a handler reading the row only in a slot missed its live-item lookup and
 * read the create-time item (g-row-read-in-template-slot-stale-s491). This is a
 * lightweight lexer adequate for the handler-body strings codegen produces;
 * it is intentionally conservative (an unterminated literal blanks to EOL/EOF,
 * which is safe — over-blanking can only DROP a match, never invent one).
 */
export function blankStringAndRegexLiterals(code: string): string {
  const out = code.split("");
  const n = code.length;
  const blankPair = (at: number): void => { out[at] = " "; out[at + 1] = " "; };

  // Scans code from `i`. In a template slot it stops just past the `}` that closes it.
  const scanCode = (i: number, inSlot: boolean): number => {
    // `prevSignificant` decides whether a `/` opens a regex (after `(`, `,`, `=`,
    // `return`, operators) or is division (after an ident / `)` / `]`). For the
    // scan's purpose a false "regex" only blanks more, so we keep it simple.
    let prevSignificant = "";
    let depth = 0;
    while (i < n) {
      const ch = code[i];
      if (ch === "`") {
        i = scanTemplate(i + 1);
        prevSignificant = ch;
        continue;
      }
      if (ch === '"' || ch === "'") {
        i++;
        while (i < n) {
          if (code[i] === "\\") { blankPair(i); i += 2; continue; }
          if (code[i] === ch) break;
          out[i] = " ";
          i++;
        }
        // leave the closing quote (if present) in place
        prevSignificant = ch;
        i++;
        continue;
      }
      // A brace or quote in a slot's comment must not move the slot's end.
      if (inSlot && ch === "/" && (code[i + 1] === "*" || code[i + 1] === "/")) {
        const close = code[i + 1] === "*" ? code.indexOf("*/", i + 2) : code.indexOf("\n", i + 2);
        const end = close === -1 ? n : code[i + 1] === "*" ? close + 2 : close;
        for (; i < end; i++) out[i] = " ";
        continue;
      }
      if (ch === "/" && /[(,=:;{[!&|?+\-*%^~<>]/.test(prevSignificant === "" ? "(" : prevSignificant)) {
        // Regex literal start (best-effort). Blank until the unescaped closing `/`.
        i++;
        while (i < n) {
          if (code[i] === "\\") { blankPair(i); i += 2; continue; }
          if (code[i] === "/") break;
          out[i] = " ";
          i++;
        }
        prevSignificant = "/";
        i++;
        continue;
      }
      if (inSlot && ch === "{") depth++;
      else if (inSlot && ch === "}" && depth-- === 0) return i + 1;
      if (!/\s/.test(ch)) prevSignificant = ch;
      i++;
    }
    return i;
  };

  // Scans a template literal's text from just past its opening backtick.
  const scanTemplate = (i: number): number => {
    while (i < n) {
      if (code[i] === "\\") { blankPair(i); i += 2; continue; }
      if (code[i] === "`") return i + 1;
      if (code[i] === "$" && code[i + 1] === "{") { i = scanCode(i + 2, true); continue; }
      out[i] = " ";
      i++;
    }
    return i;
  };

  scanCode(0, false);
  return out.join("");
}

function _escapeForRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Does `handlerBody` reference the iter var as a free identifier (outside string
 * / regex literal content)? Used to gate per-item handler re-resolution: only
 * handlers that READ the item need the live-keyed prelude; a global handler
 * (`onclick=reorder()`) or a literal-only body must stay plain.
 */
export function iterScopeReferencedInHandler(handlerBody: string, iterVarName: string): boolean {
  if (!iterVarName) return false;
  const blanked = blankStringAndRegexLiterals(handlerBody);
  return new RegExp("\\b" + _escapeForRegex(iterVarName) + "\\b").test(blanked);
}

/**
 * Tier-1 per-item handler wrap. When a reconcile ctx is active, its `iterVar`
 * matches `iterVarName`, and `handlerBody` reads the iter var, return the
 * fire-time re-resolution prelude + body; otherwise return `handlerBody`
 * unchanged. The prelude SHADOWS the create-time closure binding with a `let`
 * so the body's `<iterVar>.field` reads resolve to the LIVE item.
 *
 * §59.8 / §14.11 (S169) — for `as (k, v)`, the handler body reads the derived
 * locals `k` / `v` (NOT the entry-struct iterVar directly), so the gate also
 * fires when either destructure name appears, and the prelude re-derives them
 * from the freshly resolved item so the handler reads LIVE values at fire time.
 */
/**
 * Handler variant of enclosingResolvePreludeLines (S294) — a single inline
 * prelude string re-resolving every ENCLOSING iter var the handler body reads,
 * so a nested per-item handler over the OUTER loop var (`onclick=fn(g.id)`)
 * hits the LIVE outer item at fire time rather than the create-time closure.
 * Returns "" when no enclosing var is read (byte-identical to pre-fix).
 */
function enclosingResolvePreludeForHandler(handlerBody: string): string {
  const blanked = blankStringAndRegexLiterals(handlerBody);
  const refs = (name: string): boolean => referencesFreeIdent(blanked, name);
  let out = "";
  // Same shadow-safe selection as the display path (pickReferencedEnclosingCtxs):
  // skip an enclosing var shadowed by a nearer ctx binding (avoids the `let`
  // redeclaration collision + the wrong-scope re-resolve on same-name nesting).
  for (const enc of pickReferencedEnclosingCtxs(refs)) {
    out += `let ${enc.iterVar} = _scrml_resolve_item(${enc.mountVar}, ${enc.keyVar}); if (${enc.iterVar} === null) return;`;
    if (enc.destructure) {
      out += ` const ${enc.destructure[0]} = ${enc.iterVar}.key; const ${enc.destructure[1]} = ${enc.iterVar}.value;`;
    }
  }
  return out;
}

function maybeWrapEachPerItemHandler(handlerBody: string, iterVarName: string): string {
  const ctx = currentEachReconcileCtx();
  if (!ctx || ctx.iterVar !== iterVarName) return handlerBody;
  const readsIter = iterScopeReferencedInHandler(handlerBody, iterVarName);
  const readsDestructure =
    !!ctx.destructure &&
    (iterScopeReferencedInHandler(handlerBody, ctx.destructure[0]) ||
      iterScopeReferencedInHandler(handlerBody, ctx.destructure[1]));
  // Nested handler reading an ENCLOSING iter var needs the fire-time re-resolve
  // too (g-nested-each-inner-binding-reads-outer-var-stale-on-reconcile, S294) —
  // and may read ONLY the outer var (not its own), so gate on it independently.
  const enclosingPrelude = enclosingResolvePreludeForHandler(handlerBody);
  if (!readsIter && !readsDestructure && !enclosingPrelude) return handlerBody;
  const prelude =
    readsIter || readsDestructure
      ? `let ${ctx.iterVar} = _scrml_resolve_item(${ctx.mountVar}, ${ctx.keyVar}); if (${ctx.iterVar} === null) return;`
      : "";
  const destructurePrelude =
    ctx.destructure && (readsIter || readsDestructure)
      ? ` const ${ctx.destructure[0]} = ${ctx.iterVar}.key; const ${ctx.destructure[1]} = ${ctx.iterVar}.value;`
      : "";
  const enc = enclosingPrelude ? `${enclosingPrelude} ` : "";
  return `${prelude}${destructurePrelude}${prelude || destructurePrelude ? " " : ""}${enc}${handlerBody}`;
}

// ---------------------------------------------------------------------------
// Key inference + extraction
// ---------------------------------------------------------------------------

/**
 * Resolve the `key=` expression for a given each-block. Per HU-1 Q5:
 *   - Explicit `key=expr` overrides everything.
 *   - `key=__index__` is the canonical sentinel for "positional" — emit `i`.
 *   - Otherwise, attempt to infer from item shape: if items have a `.id`
 *     field, infer `key=item.id` (where item = iterVarName). For
 *     `<each of=N>` the default is `key=i` (the index itself).
 *   - When inference fails (no `.id` evidence), the W-EACH-KEY-001 info-lint
 *     fires at the lint stage (sibling file). Runtime fallback is `i`.
 *
 * For Landing-1 baseline:
 *   - in= form: infer `item.id` unconditionally (the runtime
 *     `_scrml_reconcile_list` keyFn already does `item?.id != null ? item.id : i`
 *     as a runtime guard, so the default is naturally correct).
 *   - of= form: emit `i` (the index).
 *   - Explicit key=expr: emit the rewritten expression.
 */
function resolveKeyFnBody(
  node: EachBlockAstNode,
  iterVarName: string,
  iterIdxName: string,
): string {
  // Explicit key= override.
  if (node.keyExprRaw) {
    const trimmed = node.keyExprRaw.trim();
    if (trimmed === "__index__") return iterIdxName;
    // Rewrite `@.field` and bare `as name` references inside the expr.
    // S470 (review F1) — a key expression is code: lower a `.variant` value read.
    const rewritten = eachVariantTagReads(rewriteContextualSigil(trimmed, iterVarName));
    return rewritten;
  }
  // of= form: default key is the index.
  if (node.iterShape === "of") return iterIdxName;
  // in= form: default-infer from `.id` (with runtime fallback to the index).
  return `(${iterVarName}?.id != null ? ${iterVarName}.id : ${iterIdxName})`;
}

// ---------------------------------------------------------------------------
// Body render + dispatcher emission
// ---------------------------------------------------------------------------

/**
 * Emit one render function per each-block in the file. Returns the function
 * declarations + a list of dispatcher (subscription) statements.
 *
 * Each-block render shape (in= form):
 *
 *   function _scrml_each_render_N() {
 *     const items = _scrml_reactive_get("contacts");   // dep-read FIRST (S153)
 *     const mount = _scrml_find_each_anchor(document, N); // parse-safe comment fence
 *     if (!mount) return;                               // dep already tracked
 *     // Empty-state path: <empty> sub-element fires when items.length === 0.
 *     if (!items || items.length === 0) {
 *       mount.replaceChildren();
 *       const emptyFrag = document.createDocumentFragment();
 *       <emit empty child markup>
 *       mount.appendChild(emptyFrag);
 *       return;
 *     }
 *     // Reconcile with keyed list:
 *     _scrml_reconcile_list(
 *       mount,
 *       items,
 *       (item, i) => keyFn(item, i),
 *       (item, i) => {
 *         const frag = document.createDocumentFragment();
 *         <emit template per-item markup; @. → item, as name → item alias>
 *         return frag.firstChild;
 *       }
 *     );
 *   }
 *   _scrml_each_renderers["each_N"] = _scrml_each_render_N;   // arm-entry remount (S153)
 *   _scrml_each_render_N();
 *   _scrml_effect_static(_scrml_each_render_N);
 *
 * Of-form follows the same shape but emits a synthetic Array.from({length: N})
 * before passing into reconcile_list.
 *
 * Tree-shake: when the each-block has no template + no empty, skip emission.
 */
/**
 * Emit the empty-guard + `_scrml_reconcile_list(...)` call for one each-block,
 * given the JS var names that hold the resolved mount element + items array,
 * and the indentation to prefix each line with.
 *
 * Shared by TWO call sites so the reconcile shape stays in lockstep:
 *   1. emitEachBodyRenderForFile — module-scope render fn (mountVar="_mount",
 *      itemsVar="_items", indent="  ").
 *   2. renderTemplateChildToJs's each-block branch (nested each) — inline inside
 *      the OUTER each's per-item factory (mountVar/itemsVar are item-local vars,
 *      deeper indent). There is no module-scope render fn for a nested each, so
 *      the empty-guard re-render is part of the outer factory's per-item build.
 *
 * `lengthRef` is the expression for "is the collection empty" (`<itemsVar>.length`).
 */
function emitEachReconcileLines(
  node: EachBlockAstNode,
  iterVarName: string,
  iterIdxName: string,
  mountVar: string,
  itemsVar: string,
  indent: string,
  engineCtx: EachEngineCtx | null = null,
): string[] {
  const lines: string[] = [];
  const lengthRef = `${itemsVar}.length`;

  // Empty-state path (when `<empty>` sub-element is present).
  //
  // `mountVar` is either a comment FENCE anchor (top-level each — the parse-safe
  // mount) or an element `<div>` (nested each — runtime createElement, immune to
  // foster-parenting, kept as-is). `_scrml_each_clear` / `_scrml_each_append`
  // are the runtime polymorphic ops that clear/insert over the fence sibling
  // RANGE for a comment anchor, and delegate to `.replaceChildren()` /
  // `.appendChild()` for an element — so this emit is uniform across both paths.
  if (node.emptyChild) {
    lines.push(`${indent}if (!${itemsVar} || ${lengthRef} === 0) {`);
    lines.push(`${indent}  _scrml_each_clear(${mountVar});`);
    lines.push(`${indent}  const _emptyFrag = _scrml_g.document.createDocumentFragment();`);
    const emptyLines: string[] = [];
    renderEmptyChildToJs(node.emptyChild, "_emptyFrag", emptyLines, `${indent}  `, engineCtx);
    for (const l of emptyLines) lines.push(l);
    lines.push(`${indent}  _scrml_each_append(${mountVar}, _emptyFrag);`);
    lines.push(`${indent}  return;`);
    lines.push(`${indent}}`);
  } else {
    // No `<empty>` block: still guard against an undefined / not-yet-initialized
    // collection. For the module-scope path the source cell may not have run its
    // `_scrml_reactive_set` yet (cell-init order); for the nested path the outer
    // item's field may be undefined. Render empty in that case (re-runs later for
    // the module-scope path via the effect subscription; for the nested path the
    // outer factory re-runs per outer-collection change).
    lines.push(`${indent}if (!${itemsVar}) {`);
    lines.push(`${indent}  _scrml_each_clear(${mountVar});`);
    lines.push(`${indent}  return;`);
    lines.push(`${indent}}`);
  }

  // Per-item template factory.
  // gate-found-invalid-js-fix-wave (S141): the keyFn index param + the keyFn
  // body's index reference MUST use the internal index name (`_scrml_each_idx`),
  // NOT the literal `i`. When the each-block aliases the item/index as `i`
  // (`<each of=N as i>`), `iterVarName === "i"`, so a keyFn signature of
  // `(i, i) => i` is an "Argument name clash" (invalid JS). Threading
  // `iterIdxName` keeps both params distinct for any alias.
  const keyFnBody = resolveKeyFnBody(node, iterVarName, iterIdxName);
  lines.push(`${indent}_scrml_reconcile_list(`);
  lines.push(`${indent}  ${mountVar},`);
  lines.push(`${indent}  ${itemsVar},`);
  lines.push(`${indent}  (${iterVarName}, ${iterIdxName}) => ${keyFnBody},`);
  lines.push(`${indent}  (${iterVarName}, ${iterIdxName}) => {`);
  lines.push(`${indent}    const _scrml_item_frag = _scrml_g.document.createDocumentFragment();`);
  // Bug 64 / R28-1c (S159) — capture this node's create-time key (the SAME
  // expression the keyFn above uses) so per-item text/class bindings can
  // re-resolve the LIVE item by key on every reconcile. Push a reconcile ctx so
  // those bindings (emitted by renderTemplate*ToJs below) become live-keyed.
  const _eachKeyVar = `_scrml_each_key_${nextLocalId()}`;
  lines.push(`${indent}    const ${_eachKeyVar} = ${keyFnBody};`);

  // §59.8 / §14.11 (S169) — `as (k, v)` positional destructure. When the each
  // carries two `as` names, the iterated entry struct's fields bind positionally
  // (`k ← <item>.key`, `v ← <item>.value`). Bind the two locals at create-time
  // (here) AND re-derive them inside every live-keyed effect / handler prelude
  // (via the ctx.destructure thread) so `${k}` / `${v}` stay live across
  // reconcile. The iterated value stays the `{ key, value }` struct.
  const destructure: [string, string] | null =
    Array.isArray(node.asNames) && node.asNames.length === 2
      ? [node.asNames[0], node.asNames[1]]
      : null;
  for (const l of emitDestructureBindingLines(destructure, iterVarName, `${indent}    `)) {
    lines.push(l);
  }
  pushEachReconcileCtx({ mountVar, keyVar: _eachKeyVar, iterVar: iterVarName, destructure });

  // Walk template children — produce DOM-build JS. These are the DIRECT per-item
  // roots (rendered into `_itemFrag`), so isItemRoot=true: a standalone `${expr}`
  // here is the returned reconcile node and mounts markup-or-text (B).
  const templateLines: string[] = [];
  // g-each-tier1-if-reactive-structural — the SOLE-structural-root discriminant
  // for the reactive per-row `if=` swap. A structural root is any non-whitespace
  // top-level child (element / logic / nested each): exactly the shapes that emit
  // a top-level `_itemFrag.appendChild(` (whitespace-only text children return
  // early in renderTemplateChildToJs and append nothing). When this is 1, the
  // if-gated root IS the single reconcile-tracked node, so the element⇄comment
  // swap maps cleanly onto the "discover the tracked node by _scrml_key" model.
  // When it is >1 the item becomes a `_scrml_group`; the swap is DEFERRED to the
  // create-time gate (see the emit site, decision (b)).
  const _structuralRoots = (node.templateChildren as any[]).filter((c) => {
    if (!c || typeof c !== "object") return false;
    if (c.kind === "text") return !!String((c as any).value ?? (c as any).text ?? "").trim();
    return true;
  });
  const _isSoleItemRoot = _structuralRoots.length === 1;
  for (const child of node.templateChildren) {
    // parentIsRcdata=false — an each-body TOP-LEVEL root has no enclosing
    // per-item element, so there is no RCDATA parent to refuse a mount for. The
    // `isItemRoot=true` mount below is a STRUCTURAL requirement of the reconcile
    // list (exactly one tracked node per item; a bare text node cannot hold a DOM
    // child) and is deliberately NOT gated by the RCDATA refusal.
    renderTemplateChildToJs(child, iterVarName, iterIdxName, "_scrml_item_frag", templateLines, `${indent}    `, engineCtx, false, false, true, _isSoleItemRoot);
  }
  for (const l of templateLines) lines.push(l);
  popEachReconcileCtx();

  // #141 — per-item ROOT COUNT (SPEC §17.7.2 "at least one", §10.8 multi-lift).
  // The count is read off the emission itself: `_itemFrag.appendChild(` appears
  // exactly once per TOP-LEVEL root (renderTemplateChildToJs threads a child
  // element var as the container for anything nested), so this is exact and
  // needs no second AST filter that could drift from the emitter.
  //
  // The indent guard is load-bearing, NOT cosmetic. A NESTED `<each>` emits its
  // own per-item factory inline inside this one, and that factory declares its
  // own `const _itemFrag` — the same literal name, SHADOWED. Counting bare
  // occurrences therefore mis-reads a single-root outer each that contains a
  // nested each as multi-root (caught by the corpus byte-identity gate on
  // examples/25-triage-board.scrml). The nested factory's lines are strictly
  // deeper-indented, so requiring the line to begin at EXACTLY this factory's
  // child indent — and not one space further — counts only OUR roots.
  //
  // N === 1 (the ~99% case) emits `return _itemFrag.firstChild;` — BYTE-IDENTICAL
  // to the pre-fix emission. N > 1 returns the fragment itself; the reconciler
  // (`_scrml_reconcile_list`) accepts a DocumentFragment and reconciles its
  // top-level nodes as one keyed GROUP. Before this, roots 2..N were built and
  // wired and then silently dropped by `.firstChild`.
  //
  // A per-row `if=` root is counted here as exactly ONE root regardless of the
  // condition. For the SOLE-root shape the emit appends exactly one tracked node
  // — EITHER the element OR a comment placeholder — and a per-item effect swaps
  // them REACTIVELY in place (SPEC §17.1 structural: cond false ⇒ the element is
  // absent, a comment stands in), so the root count is a stable 1 across every
  // reconcile (the effect body contains no `_itemFrag.appendChild(`, so this
  // scan is unaffected). For a MULTI-root item a per-row `if=` on one member is
  // DEFERRED to the create-time `if(cond)appendChild` gate (decision (b)); that
  // root is likewise counted once — the fragment simply carries whatever was
  // actually appended, and a reused group does not gain/lose roots on later
  // reconciles for that deferred shape.
  const _childIndent = `${indent}    `;
  const _rootCount = templateLines.reduce((n, l) => {
    if (!l.startsWith(_childIndent) || l[_childIndent.length] === " ") return n;
    return n + (l.split("_scrml_item_frag.appendChild(").length - 1);
  }, 0);
  lines.push(
    _rootCount > 1
      ? `${indent}    return _scrml_item_frag;`
      : `${indent}    return _scrml_item_frag.firstChild;`,
  );
  lines.push(`${indent}  }`);
  lines.push(`${indent});`);
  return lines;
}

// ---------------------------------------------------------------------------
// Bug 72 (S158) — nested `<each>` inside Tier-0 `${for…lift}` lifted markup.
//
// A `<each>` that appears as a CHILD of lifted markup
// (`lift <tr><each in=row.cells><td>${@.}</td></each></tr>`) arrives at codegen
// as a GENERIC `markup` node (`tag="each"`), NOT a structural `each-block`: the
// each-block transform lives in `buildAST`/`buildBlock` (fired only for the BS
// STRUCTURAL_RAW_BODY_ELEMENTS), while lift markup is parsed by `parseLiftTag`
// (ast-builder.js), which produces generic markup recursively and never
// promotes `<each>`. So emit-lift.js's `emitCreateElementFromMarkup` used to
// render the `<each>` as a LITERAL `<each>` DOM element and its `${@.}` body
// reached the bare-expr text-node path with NO iter-scope rewrite — the inner
// sigil leaked RAW (`createTextNode(String((@ .) ?? ""))`) → E-CODEGEN-INVALID-LOGIC.
//
// The inner `@.` is LEGITIMATE per SPEC §17.7.3 ("Nested `<each>` scopes resolve
// `@.` to the INNERMOST scope's current value") — this holds in ANY markup
// context, including markup lifted from a Tier-0 `for` loop (§17.4). So
// E-SYNTAX-064 correctly does NOT fire; the gap is purely codegen lowering.
//
// FIX (the each-nesting analog of the Bug 65 / 63fcba72 engine-ctx gap — reuse
// the SHARED machinery, no fork): convert the generic markup `<each>` to the
// each-block shape from its STRUCTURED attrs+children (no raw re-parse needed —
// `parseLiftTag` already produced structured attrs + a walkable child tree),
// then emit it INLINE via the SAME `emitEachReconcileLines` helper the
// renderTemplateChildToJs nested-each branch uses. The enclosing scope var is
// the Tier-0 `for`-loop variable (a plain closure-bound JS var), so the inner
// source (`row.cells`) resolves in that scope and the inner `@.` lowers to the
// inner each's iter var (`as`-alias or `_scrml_each_item`).
// ---------------------------------------------------------------------------

/**
 * Bug 72 (S158) — extract the raw iteration-source / `as` / `key` strings from
 * a markup `<each>` attribute's structured value. `parseLiftTag` builds the
 * value as a `variable-ref` (`{name}`), an `expr` (`{raw}`), or a
 * `string-literal` (`{value}`); fall back to `.raw`/`.name`/`.value` in that
 * order. Returns null when no usable text is present.
 */
function eachAttrRawText(attrVal: any): string | null {
  if (attrVal == null) return null;
  if (typeof attrVal === "string") return attrVal.trim() || null;
  const kind = attrVal.kind;
  if (kind === "variable-ref" && typeof attrVal.name === "string") return attrVal.name.trim() || null;
  if (kind === "expr" && typeof attrVal.raw === "string") return attrVal.raw.trim() || null;
  if (kind === "string-literal" && typeof attrVal.value === "string") return attrVal.value.trim() || null;
  // A call (`in=items()`, `in=@m.entries()`) is a `call-ref` whose `name` is the callee
  // only — reading `name` alone (the fallback below) dropped the call, so the list
  // iterated the function / method itself and rendered nothing (S469 audit).
  if (kind === "call-ref" && typeof attrVal.name === "string" && attrVal.name.trim()) {
    return `${attrVal.name.trim()}(${(Array.isArray(attrVal.args) ? attrVal.args : []).join(", ")})`;
  }
  if (typeof attrVal.raw === "string") return attrVal.raw.trim() || null;
  if (typeof attrVal.name === "string") return attrVal.name.trim() || null;
  if (typeof attrVal.value === "string") return attrVal.value.trim() || null;
  return null;
}

/**
 * Bug 72 (S158) — convert a generic markup `<each>` node (from `parseLiftTag`,
 * carrying structured `attrs` + `children`) into the structural `each-block`
 * shape the shared each-render machinery consumes. Mirrors the field set the
 * ast-builder `buildBlock` each-block dispatch produces (§17.7), but reads from
 * the already-structured attrs/children rather than re-splitting raw text.
 *
 * The `as name` form lives either as an `as` attribute OR (when `parseLiftTag`
 * keeps it inline) as a bareword in the header; markup attrs from lift already
 * split `in=`/`of=`/`as`/`key=`, so we read them by name.
 *
 * Returns null when the node is not a usable `<each>` (no `in=`/`of=` source).
 */
export function eachBlockFromMarkupNode(markupNode: any): EachBlockAstNode | null {
  if (!markupNode || typeof markupNode !== "object") return null;
  const tag = String(markupNode.tag ?? markupNode.tagName ?? markupNode.name ?? "");
  if (tag !== "each") return null;

  const attrs: any[] = markupNode.attributes ?? markupNode.attrs ?? [];
  let inExprRaw: string | null = null;
  let ofExprRaw: string | null = null;
  let asName: string | null = null;
  let keyExprRaw: string | null = null;
  // §17.1.2 — the opener's `if=` (g-lifted-each-if-attribute-silently-ignored): the
  // attribute VALUE as the markup parser built it — the same §5.2 value object the
  // ast-builder stamps on a structural each-block as `ifCond`.
  let ifCond: any = null;
  for (const attr of attrs) {
    if (!attr || typeof attr.name !== "string") continue;
    const n = attr.name;
    if (n === "in") inExprRaw = eachAttrRawText(attr.value);
    else if (n === "of") ofExprRaw = eachAttrRawText(attr.value);
    else if (n === "key") keyExprRaw = eachAttrRawText(attr.value);
    else if (n === "as") asName = eachAttrRawText(attr.value);
    else if (n === "if" && attr.value) ifCond = attr.value;
  }

  // §59.8 — `as (k, v)`: parseLiftTag captures the two-name destructure as the
  // `as` value's raw `(k, v)`. Mirror buildBlock: `asNames` carries both names
  // and `asName` stays null (the iterated value is the `{ key, value }` struct).
  let asNames: [string, string] | null = null;
  if (asName !== null) {
    const tuple = /^\(\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*,\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*\)$/.exec(asName);
    if (tuple) {
      asNames = [tuple[1], tuple[2]];
      asName = null;
    } else if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(asName)) {
      asName = null;
    }
  }

  let iterShape: "in" | "of" | null = null;
  if (inExprRaw && !ofExprRaw) iterShape = "in";
  else if (ofExprRaw && !inExprRaw) iterShape = "of";
  else if (inExprRaw && ofExprRaw) iterShape = "in"; // tie-break to in= (mirror ast-builder)
  if (iterShape === null) return null; // no iteration source — not renderable.

  // Split children into the per-item template + the optional <empty> sub-element
  // (mirror ast-builder: first markup child tag="empty" is the empty branch).
  const children: any[] = Array.isArray(markupNode.children) ? markupNode.children : [];
  let emptyChild: any | null = null;
  const templateChildren: any[] = [];
  for (const child of children) {
    if (!child) continue;
    // Skip whitespace-only text children (lift markup keeps formatting text).
    if (child.kind === "text") {
      const t = String(child.value ?? child.text ?? "");
      if (!t.trim()) continue;
    }
    const childTag = child.kind === "markup" ? String(child.tag ?? child.name ?? "") : "";
    if (childTag === "empty" && emptyChild === null) {
      emptyChild = promoteNestedMarkupEach(child);
    } else {
      templateChildren.push(promoteNestedMarkupEach(child));
    }
  }

  return {
    id: typeof markupNode.id === "number" ? markupNode.id : nextLocalId(),
    kind: "each-block",
    iterShape,
    inExprRaw,
    ofExprRaw,
    asName,
    asNames,
    keyExprRaw,
    bodyChildren: children,
    templateChildren,
    emptyChild,
    bodyRaw: "",
    span: markupNode.span ?? null,
    ...(ifCond ? { ifRaw: eachAttrRawText(ifCond) ?? "", ifCond } : {}),
  } as EachBlockAstNode;
}

/**
 * A generic markup `<each>` nested ANYWHERE inside a lifted `<each>`'s body
 * (directly, or under an ordinary element: `<b><each in=c.kids as k>…`) must
 * reach the per-item render as a structural `each-block` — that is the only
 * shape its nested-each branch lowers (iteration source resolved against the
 * OUTER row, inner alias bound). Left as generic markup it rendered a literal
 * `<each>` element whose body read the unbound inner alias. Returns the node
 * itself when nothing below it changes; otherwise a shallow copy with promoted
 * children (the parsed AST is not mutated). Logic children are not descended:
 * a `${ … lift … }` inside the body is its own lift, lowered on its own path.
 */
function promoteNestedMarkupEach(node: any): any {
  if (!node || typeof node !== "object" || node.kind !== "markup") return node;
  if (String(node.tag ?? node.name ?? "") === "each") {
    return eachBlockFromMarkupNode(node) ?? node;
  }
  if (!Array.isArray(node.children) || node.children.length === 0) return node;
  let changed = false;
  const children = node.children.map((c: any) => {
    const p = promoteNestedMarkupEach(c);
    if (p !== c) changed = true;
    return p;
  });
  return changed ? { ...node, children } : node;
}

/**
 * Bug 72 (S158) — emit a nested `<each>` (given as a generic markup node from
 * lifted Tier-0 markup) INLINE into `fragmentVar`, resolving its iteration
 * source in the enclosing `for`-loop scope (`enclosingScopeVar`). Reuses the
 * SAME `emitEachReconcileLines` helper as the Tier-1 nested-each branch — the
 * inner `@.` lowers to the inner each's iter var (innermost-scope-wins per
 * §17.7.3), the inner source (`row.cells`) resolves against the for-loop var.
 *
 * Returns true when the node was a usable `<each>` and was emitted; false when
 * it was not an `<each>` (caller keeps its existing literal-markup emission).
 */
export function emitNestedEachFromMarkup(
  markupNode: any,
  enclosingScopeVar: string | null,
  fragmentVar: string,
  indent: string = "",
  engineCtx: EachEngineCtx | null = null,
  /**
   * S469 review F1 — the enclosing lift's live re-resolve prelude (emit-lift
   * `computeItemDerivedReplay`), given the code the effect reads. Inside a reconciled
   * `${ for … lift }` row the for-loop var is a CREATE-TIME closure: a same-key
   * reconcile reuses the row without re-running its factory, so a gate or source
   * reading `r.ok` / `r.cells` off it never saw the new item. The prelude rebinds it
   * from the row wrapper by key (and subscribes the effect to that slot). Null outside
   * a reconciled lift → byte-identical.
   */
  scopePrelude: ((code: string) => string[]) | null = null,
): string[] | null {
  const eachBlock = eachBlockFromMarkupNode(markupNode);
  if (!eachBlock) return null;
  // Tree-shake: empty inner each (no template + no <empty>) renders nothing.
  if ((!Array.isArray(eachBlock.templateChildren) || eachBlock.templateChildren.length === 0) && !eachBlock.emptyChild) {
    return [];
  }

  const lines: string[] = [];
  // Resolve the inner iteration source IN THE ENCLOSING (for-loop) SCOPE.
  // `enclosingScopeVar` is the for-loop variable (a plain closure-bound JS var),
  // so a bare reference (`row.cells`) passes through unchanged and a `@.field`
  // form (when the lift is itself inside another each) lowers to that var.
  let innerItemsExpr: string;
  if (eachBlock.iterShape === "in") {
    innerItemsExpr = lowerRowScopedIterable(eachBlock.inExprRaw ?? "[]", enclosingScopeVar);
  } else {
    const ofResolved = rewriteIterValueExpr(eachBlock.ofExprRaw ?? "0", enclosingScopeVar);
    innerItemsExpr = `_scrml_g.Array.from({length: _scrml_g.Number(${ofResolved}) || 0}, (_v, _i) => _i)`;
  }

  // The inner each's iter var is its OWN `as` alias or the synthetic default —
  // distinct from the enclosing scope var so the inner `@.` binds to the inner
  // item (mirrors emitEachBodyRenderForFile / the Tier-1 nested-each branch).
  const innerIterVar = (typeof eachBlock.asName === "string" && eachBlock.asName.length > 0)
    ? eachBlock.asName
    : "_scrml_each_item";
  const innerIdxName = "_scrml_each_idx";
  const innerMountVar = `_scrml_each_mount_${nextLocalId()}`;
  const innerItemsVar = `_scrml_each_items_${nextLocalId()}`;
  // The item-local mount is created + appended ONCE (stable DOM node identity
  // across inner re-renders); the inner reconcile writes into it in place.
  lines.push(`${indent}const ${innerMountVar} = _scrml_g.document.createElement("div");`);
  lines.push(`${indent}${innerMountVar}.setAttribute("data-scrml-each-mount", "each_${nsId(eachBlock.id)}");`);
  lines.push(`${indent}${fragmentVar}.appendChild(${innerMountVar});`);
  // g-nested-each-no-own-subscription (2026-06-21) — Tier-0 `${for…lift}`-nested
  // sibling of the Tier-1 nested-each branch. Same fix: wrap the source-read +
  // reconcile in a per-item `_scrml_effect` so a post-mount `@cell` update
  // re-renders THIS item's inner list. The effect closure binds the enclosing
  // for-loop scope var AND the closure-captured `innerMountVar`; `_scrml_effect`
  // un-pauses tracking so a `_scrml_reactive_get(...)` inside `innerItemsExpr`
  // subscribes even though created during the outer reconcile. A purely
  // enclosing-scope source (`row.cells`, no `@cell`) tracks no reactive dep and
  // the effect simply runs once (byte-equivalent behavior to the pre-fix IIFE).
  // The empty-guard `return` short-circuits only this effect callback.
  // §17.1 — a per-item effect must be owned by the enclosing if= mount, or an
  // <each> inside an if= leaks ONE LIVE EFFECT PER ROW PER TOGGLE CYCLE:
  // `_scrml_mount_wire` calls `_scrml_remount_each`, which re-invokes the
  // renderer and re-creates these, while `_scrml_unmount_scope` drains nothing
  // for them (they were bare `_scrml_effect(...)` — no region-track, no cleanup
  // registration). Measured over 0-4 open/close cycles before this wrap:
  // 1 item -> 1,2,3,4,5 · 2 items -> 1,3,5,7,9 · 5 items -> 1,6,11,16,21. Each
  // leaked effect retains its detached row node and re-runs on every data
  // change. `_scrml_mount_track` is the IDENTITY outside a mount, so an <each>
  // on a page with no if= registers nothing and behaves exactly as before.
  // §17.1.2 — the lifted `<each>`'s own `if=`, gated exactly as the Tier-1 nested
  // branch gates it (`lowerRowScopedEachIfGate`), in the for-loop's scope.
  const _gate = lowerRowScopedEachIfGate(eachBlock, enclosingScopeVar);
  lines.push(`${indent}_scrml_mount_track(_scrml_effect(() => {`);
  if (scopePrelude) {
    for (const l of scopePrelude([_gate ?? "", innerItemsExpr].join("\n"))) lines.push(`${indent}  ${l}`);
  }
  if (_gate !== null) {
    for (const l of emitRowScopedEachIfGateLines(_gate, innerMountVar, `${indent}  `)) lines.push(l);
  }
  lines.push(`${indent}  const ${innerItemsVar} = ${innerItemsExpr};`);
  for (const l of emitEachReconcileLines(eachBlock, innerIterVar, innerIdxName, innerMountVar, innerItemsVar, `${indent}  `, engineCtx)) {
    lines.push(l);
  }
  // S462 round 7 (R7-1): a nested list reconcile (row removal) is a render-gate effect.
  lines.push(`${indent}}, true));`);
  return lines;
}

/**
 * Bug 62 (S156) — build the per-file engine codegen context for `<each>`
 * per-item event-handler engine-transition lowering. Mirrors the context
 * construction in emit-event-wiring.ts (the canonical non-each path) so the
 * each handler routes `.advance(.X)` / `@engine = .X` through the IDENTICAL
 * machinery (no duplicated `.advance` lowering).
 *
 * Tree-shake: when the file declares no `<engine>`, `buildEngineBindingsMap`
 * returns null and every collect* helper returns an empty Set, so this returns
 * null and the handler path is byte-identical to the pre-fix emission.
 *
 * The collect* inputs MUST come from the SAME processed `fileAST` the codegen
 * stage feeds emit-event-wiring (engine vars are registered by the name
 * resolver upstream; a raw buildAST AST yields an empty engineVarNames set).
 *
 * Bug 65 (S157) — EXPORTED + SHARED with emit-lift.js so the Tier-0
 * `${for…lift}` path threads the IDENTICAL engine ctx (no duplicated lowering).
 */
export function buildEachEngineCtx(fileAST: any): EachEngineCtx | null {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const eng = require("./emit-engine.ts") as {
    buildEngineBindingsMap: (a: unknown) => Map<string, unknown> | null;
    collectEngineVarNames: (a: unknown) => Set<string>;
    collectEnginesWithHooks: (a: unknown) => Set<string>;
    collectEnginesWithOnTimeout: (a: unknown) => Set<string>;
    collectEnginesWithIdleWatchdog: (a: unknown) => Set<string>;
    collectEnginesWithInternalRules: (a: unknown) => Set<string>;
    collectEnginesWithHistory: (a: unknown) => Set<string>;
    collectEnginesWithMessageArms: (a: unknown) => Set<string>;
    collectEngineMessageVariants: (a: unknown) => Map<string, Set<string>>;
  };

  const engineBindings = eng.buildEngineBindingsMap(fileAST);
  const engineVarNames = eng.collectEngineVarNames(fileAST);
  // No engines in this file — null carrier, byte-identical pre-fix emission.
  if ((engineBindings == null || engineBindings.size === 0) && engineVarNames.size === 0) {
    return null;
  }

  const enginesWithHooks = eng.collectEnginesWithHooks(fileAST);
  const enginesWithOnTimeout = eng.collectEnginesWithOnTimeout(fileAST);
  const enginesWithIdleWatchdog = eng.collectEnginesWithIdleWatchdog(fileAST);
  const enginesWithInternalRules = eng.collectEnginesWithInternalRules(fileAST);
  const enginesWithHistory = eng.collectEnginesWithHistory(fileAST);
  // §51.0.S (message-plane routing) — same inputs the non-each path threads.
  const enginesWithMessageArms = eng.collectEnginesWithMessageArms(fileAST);
  const engineMessageVariants = eng.collectEngineMessageVariants(fileAST);

  const exprCtxExtras = {
    engineVarNames: engineVarNames.size > 0 ? engineVarNames : null,
    enginesWithHooks: enginesWithHooks.size > 0 ? enginesWithHooks : null,
    enginesWithOnTimeout: enginesWithOnTimeout.size > 0 ? enginesWithOnTimeout : null,
    enginesWithIdleWatchdog: enginesWithIdleWatchdog.size > 0 ? enginesWithIdleWatchdog : null,
    enginesWithInternalRules: enginesWithInternalRules.size > 0 ? enginesWithInternalRules : null,
    enginesWithHistory: enginesWithHistory.size > 0 ? enginesWithHistory : null,
    enginesWithMessageArms: enginesWithMessageArms.size > 0 ? enginesWithMessageArms : null,
    engineMessageVariants: engineMessageVariants.size > 0 ? engineMessageVariants : null,
    engineBindings: engineBindings,
  };

  const engineRewriteCtx: EngineRewriteCtx = {
    engineBindings: engineBindings as EngineRewriteCtx["engineBindings"],
    exprCtxExtras: exprCtxExtras as EngineRewriteCtx["exprCtxExtras"],
  };

  return {
    engineRewriteCtx,
    engineExprCtxExtras: exprCtxExtras as Record<string, unknown>,
    engineVarNames: engineVarNames.size > 0 ? engineVarNames : null,
  };
}

/**
 * Bug 62 (S156) — emit the engine-transition body for one `<each>` per-item
 * event handler when the (iter-scope-prelowered) handler text references an
 * engine var. Returns the lowered JS statement (NO trailing `;`), or null when
 * the handler is NOT an engine transition (caller keeps the existing
 * `rewriteIterValueExpr` path — no regression to non-engine handlers).
 *
 * `preRewritten` is the handler expression text with iter-scope already lowered
 * (`@.field` → `col.field`, `as`-name passthrough) and the BS-padded sigil-dot
 * collapsed; only `@engineVar` / `@cell` `@`-forms remain.
 *
 * Two engine shapes (mirrors emit-event-wiring.ts:412-486):
 *   - `@engine.advance(.X)` (CallExpr) → emitExprField(C13 arm) → state/message plane.
 *   - `@engine = .X` (AssignExpr)      → rewriteBlockBody(engineRewriteCtx) → write-guard.
 *
 * Bug 65 (S157) — EXPORTED + SHARED with emit-lift.js: the Tier-0
 * `${for…lift}` per-item handler reuses this SAME interceptor (no fork).
 */
export function emitEngineHandlerBody(preRewritten: string, engineCtx: EachEngineCtx): string | null {
  const engineVarNames = engineCtx.engineVarNames;
  if (!engineVarNames || engineVarNames.size === 0) return null;

  // Cheap gate: the handler must reference at least one bare engine var as
  // `@<engineVar>` (word-boundary so `@phaseX` does not match engine `phase`).
  let referencesEngineVar = false;
  for (const v of engineVarNames) {
    const re = new RegExp("@" + v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![A-Za-z0-9_$])");
    if (re.test(preRewritten)) { referencesEngineVar = true; break; }
  }
  if (!referencesEngineVar) return null;

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { parseExprToNode } = require("../expression-parser.ts") as {
    parseExprToNode: (raw: string, filePath: string, offset: number) => any;
  };
  let node: any;
  try {
    node = parseExprToNode(preRewritten, "", 0);
  } catch {
    return null; // unparseable — let the existing path emit (and the parse-gate report).
  }
  if (!node || typeof node !== "object") return null;

  // --- Assign form: `@engine = .X` (AssignExpr targeting an engine var) ------
  // emitAssign has NO engine-binding interception, so route through
  // rewriteBlockBody (the write-guard path) exactly as the non-each path does.
  if (
    node.kind === "assign" &&
    node.target && node.target.kind === "ident" &&
    typeof node.target.name === "string" && node.target.name.startsWith("@") &&
    engineVarNames.has(node.target.name.slice(1))
  ) {
    if (engineCtx.engineRewriteCtx == null) return null;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { rewriteBlockBody } = require("./emit-control-flow.ts") as {
      rewriteBlockBody: (body: string, derived: unknown, engineCtx: EngineRewriteCtx | null) => string;
    };
    return rewriteBlockBody(preRewritten, null, engineCtx.engineRewriteCtx);
  }

  // --- Advance form: `@engine.advance(.X)` (CallExpr, C13 §51.0.G shape) ------
  if (
    node.kind === "call" &&
    node.callee && node.callee.kind === "member" && !node.callee.optional &&
    node.callee.property === "advance" &&
    node.callee.object && node.callee.object.kind === "ident" &&
    typeof node.callee.object.name === "string" && node.callee.object.name.startsWith("@") &&
    engineVarNames.has(node.callee.object.name.slice(1))
  ) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { emitExprField } = require("./emit-expr.ts") as {
      emitExprField: (n: any, fallback: string, ctx: Record<string, unknown>) => string;
    };
    return emitExprField(node, preRewritten, { mode: "client", ...engineCtx.engineExprCtxExtras });
  }

  // References an engine var but is neither a recognised advance nor an
  // engine-var assignment (e.g. `@engine.foo` read inside a larger expression).
  // Defer to the existing path.
  return null;
}

/**
 * g-match-inside-each-row-cannot-see-the-row-variable — the render fn for an
 * `<each>` inside the body of a `<match>` arm that is itself inside an `<each>`
 * row (see the `armScopedEach` branch of emitEachBodyRenderForFile):
 *
 *   function <fnName>(_root, ...params) { const _items = <source>; <locate the
 *     each fence inside _root>; <the SAME reconcile body a top-level each gets> }
 *
 * `params` are the arm's payload bindings + row-scope names, so a source such as
 * `g.items` (or a payload `rows`) and a row body reading `g.name` resolve as
 * plain parameters. There is one arm instance PER ROW, so the fence is located
 * inside THIS arm's `_root` by a direct comment walk — NOT `_scrml_find_each_anchor`,
 * whose per-id cache would hand every row the first row's still-connected fence.
 * No `_scrml_each_renderers` registration and no module-init call: the arm wire
 * fn runs it (under an effect) after each arm entry, when `_root` holds the fence.
 */
function emitArmScopedEachRenderFn(
  node: EachBlockAstNode,
  fnName: string,
  params: string[],
  engineCtx: EachEngineCtx | null,
  eachMapVarNames: Set<string>,
  eachSetVarNames: Set<string>,
): string {
  const iterVarName = node.asName ? node.asName : "_scrml_each_item";
  resetLocalIdCounter();
  const fnLines: string[] = [];
  fnLines.push(`function ${fnName}(${["_scrml_each_root", ...params].join(", ")}) {`);
  let itemsExpr: string;
  if (node.iterShape === "in") {
    itemsExpr = rewriteMapAwareIterable(node.inExprRaw ?? "[]", eachMapVarNames, eachSetVarNames);
  } else if (node.iterShape === "of") {
    itemsExpr = `_scrml_g.Array.from({length: _scrml_g.Number(${rewriteAtCellAccess(node.ofExprRaw ?? "0")}) || 0}, (_v, _i) => _i)`;
  } else {
    fnLines.push(`  // each: iter shape unresolved (neither in= nor of=); skipping render`);
    fnLines.push(`}`);
    return fnLines.join("\n");
  }
  fnLines.push(`  const _scrml_items = ${itemsExpr};`);
  fnLines.push(`  let _scrml_mount = null;`);
  fnLines.push(`  if (_scrml_each_root && typeof _scrml_g.document !== "undefined") {`);
  fnLines.push(`    const _w = _scrml_g.document.createTreeWalker(_scrml_each_root, _scrml_g.NodeFilter.SHOW_COMMENT);`);
  fnLines.push(`    let _n;`);
  fnLines.push(`    while ((_n = _w.nextNode())) { if (_scrml_g.String(_n.data || "").trim() === ${JSON.stringify(`scrml-each:${nsId(node.id)}`)}) { _scrml_mount = _n; break; } }`);
  fnLines.push(`  }`);
  fnLines.push(`  if (!_scrml_mount) return;`);
  for (const l of emitEachReconcileLines(node, iterVarName, "_scrml_each_idx", "_scrml_mount", "_scrml_items", "  ", engineCtx)) {
    fnLines.push(l);
  }
  fnLines.push(`}`);
  return fnLines.join("\n");
}

export function emitEachBodyRenderForFile(
  fileAST: any,
  ctx: CompileContext,
): { renderFunctions: string[]; dispatchers: string[] } {
  const renderFunctions: string[] = [];
  const dispatchers: string[] = [];

  // Bug 62 (S156) — build the engine codegen context ONCE for this file so
  // per-item event handlers carrying engine transitions (`@engine.advance(.X)`
  // / `@engine = .X`) lower through the canonical machinery. Null when the file
  // declares no engines (tree-shaken — handler emission is byte-identical to
  // pre-fix in that case). Built from the SAME `ctx.fileAST` the codegen stage
  // feeds emit-event-wiring (the non-each path).
  const engineCtx = buildEachEngineCtx(ctx.fileAST ?? fileAST);

  // §59.8 (D4) — value-native MAP cell names so a `<each in=@m.entries()>`
  // iterable lowers the map methods to the `_scrml_map_*` runtime (the plain
  // map object has no `.entries`/`.keys`/`.values`/`.sorted` methods). Computed
  // once per file; empty Set when the file declares no maps (the iterable then
  // takes the byte-identical pre-D4 `rewriteAtCellAccess` path).
  const { collectMapVarNames, collectSetVarNames } = require("./reactive-deps.ts");
  const eachMapVarNames: Set<string> = collectMapVarNames(ctx.fileAST ?? fileAST);
  // §59.12 (D4) — value-native SET cell names (strict subset of eachMapVarNames).
  // A bare `<each in=@s>` yields the set's ELEMENTS (the map's keys, NOT the
  // markers), and `<each in=@s.elements()>` lowers `.elements()` → map `.keys()`.
  const eachSetVarNames: Set<string> = collectSetVarNames(ctx.fileAST ?? fileAST);

  // i175 — publish the file-scoped inputs the per-item `bind:*` value-side
  // wiring needs (enum / reactive-type / compound maps + a diagnostic sink) via
  // the module-level ctx read by `renderTemplateAttrToJs`. Built ONCE per file
  // from the SAME `ctx.fileAST` the top-level + arm bind paths use, so the
  // reused `emitBindDirectiveBody` produces the same special-case lowering.
  {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { buildEnumVarMap, buildReactiveTypeMap } = require("./emit-bindings.ts") as {
      buildEnumVarMap: (fileAST: any) => Map<string, string>;
      buildReactiveTypeMap: (fileAST: any) => Map<string, string>;
    };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { collectCompoundLeafTargets } = require("./reactive-deps.ts") as {
      collectCompoundLeafTargets: (fileAST: any) => { leafKeys: Set<string>; parentNames: Set<string> };
    };
    const _astForBinds = ctx.fileAST ?? fileAST;
    const { leafKeys, parentNames } = collectCompoundLeafTargets(_astForBinds);
    _eachBindSupportCtx = {
      enumVarMap: buildEnumVarMap(_astForBinds),
      reactiveTypeMap: buildReactiveTypeMap(_astForBinds),
      compoundLeafKeys: leafKeys,
      compoundParentNames: parentNames,
      encodingCtx: ctx.encodingCtx,
      errors: ctx.errors ?? null,
    };
    // #161 follow-on — markup-returning fn NAMES, so a nested each interp
    // `${badge(it.name)}` whose callee returns markup mounts (rather than
    // String()-ing the returned DOM node). Built ONCE from the SAME fileAST;
    // cleared in the finally below. Seeded with the IMPORTED markup fns (residual
    // 2) so cross-file `${importedBadge(it.name)}` mounts too, and the fixpoint
    // closes a local wrapper of an imported markup fn.
    _eachMarkupFnNames = collectMarkupReturningFnNames(
      _astForBinds,
      collectImportedMarkupFnSeed(ctx),
    );
    // g-request-is-some-in-each-loop-attr-misroute — registered `<request>` ids
    // for the per-item each-attr request-ref routing (see `_eachRequestIds`).
    // Built ONCE from the SAME fileAST the top-level request-ref paths use
    // (`collectRequestIds`); cleared in the finally below.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { collectRequestIds } = require("./reactive-deps.ts") as {
      collectRequestIds: (fileAST: any) => Set<string>;
    };
    _eachRequestIds = collectRequestIds(_astForBinds);
  }
  // §17.1.2 (S469) — the inputs the row-scoped `<each if=…>` gate lowers its
  // condition with: the SAME ones emit-event-wiring hands the top-level mount
  // controller (`IfGateLoweringEnv`). Restored in the finally below.
  const _prevIfGateEnv = _eachIfGateEnv;
  const _prevMapSetNames = _eachMapSetNames;
  _eachMapSetNames = { maps: eachMapVarNames, sets: eachSetVarNames };
  _eachIfGateEnv = {
    derivedNames: ctx.derivedNames,
    synthCellKeys: ctx.synthCellKeys,
    encodingCtx: ctx.encodingCtx,
    requestIds: _eachRequestIds ?? new Set<string>(),
  };
  const _prevLiftRegistry = _eachLiftRegistry;
  _eachLiftRegistry = (ctx.registry as any) ?? null;

  try {
  const eachBlocks = collectEachBlocks(fileAST);
  for (const node of eachBlocks) {
    // Tree-shake (rare): empty block.
    if ((!Array.isArray(node.templateChildren) || node.templateChildren.length === 0) && !node.emptyChild) {
      continue;
    }
    // each-in-enclosing-scope (S153): a NESTED each (inside another each's
    // per-item template) gets NO module-scope render fn / dispatcher — its
    // iteration source + `@.` reference the OUTER each's iter var, bound only
    // inside the outer per-item factory. renderTemplateChildToJs's each-block
    // branch emits it INLINE there. Emitting a module-scope render fn here would
    // produce `const _items = <outerIterVar>.field;` at top level (the outer var
    // is undefined → ReferenceError) — the exact defect this fix closes.
    // g-match-inside-each-row-cannot-see-the-row-variable — an `<each>` in the
    // body of a `<match>` arm that is itself inside an `<each>` row. It is
    // "nested" (its source may read the row alias, `g.items`), but it is NOT in
    // the row template the outer factory walks inline — it is in an arm body
    // rendered by innerHTML replace, once per row. Pre-fix it got no render fn
    // at all (skipped as nested, never emitted inline): the arm's list rendered
    // EMPTY at exit 0. emit-match stamped `armScopedEach` on it; emit it as a
    // file-scope render fn that takes the arm's mount root plus the arm's scope
    // (payload bindings + row names) as PARAMETERS — the same instance-scope-
    // as-parameters mechanism the arm wire fn uses — and the arm wire fn calls
    // it under an effect after each arm entry (emit-variant-guard.ts).
    const armScoped = (node as any).armScopedEach as { fnName: string; params: string[] } | undefined;
    if (armScoped && typeof armScoped.fnName === "string") {
      renderFunctions.push(emitArmScopedEachRenderFn(node, armScoped.fnName, armScoped.params ?? [], engineCtx, eachMapVarNames, eachSetVarNames));
      continue;
    }
    if (node.isNested) {
      continue;
    }

    const renderFnName = `_scrml_each_render_${nsId(node.id)}`;
    const iterVarName = node.asName ? node.asName : "_scrml_each_item";
    const iterIdxName = "_scrml_each_idx";

    resetLocalIdCounter(); // reset per-block so var names stay stable

    const fnLines: string[] = [];
    fnLines.push(`function ${renderFnName}() {`);

    // Resolve the iteration source FIRST — BEFORE querying the mount.
    //
    // engine-gated-each-populate (S153): the `_scrml_reactive_get(...)` dep-read
    // MUST execute on the first `_scrml_effect_static` run regardless of whether
    // the mount is present in the DOM. When this each lives inside a NON-`initial=`
    // engine arm, the each-mount div is absent at module-init (the engine renders
    // only the `initial=` arm), so a mount-first `if (!_mount) return;` short-
    // circuits BEFORE the cell read → ZERO deps tracked → the effect is permanently
    // subscribed to nothing and never re-fires when the arm later mounts.
    // Reading `_items` first establishes the dep edge unconditionally; we query the
    // mount AFTER and bail (dep already tracked) if it is not yet in the DOM.
    let itemsExpr: string;
    if (node.iterShape === "in" && node.armPayloadBinding) {
      // g-each-over-arm-payload-binding-unbound (2026-06-17) — the iterable is
      // the enclosing match-/engine-arm's PAYLOAD BINDING. The arm render fn
      // receives it as a param, but THIS top-level no-arg render fn does not, so
      // the bare `const _items = rows;` would be UNBOUND → ReferenceError at
      // mount. Resolve from the reactive cell instead: the binding value lives
      // at `_scrml_reactive_get(cell).data[field]` when the current variant is
      // `variantTag`. The reactive-get also establishes the dep edge (same
      // dep-first-read invariant the `@cell` path relies on), so a later
      // arm-entry remount re-renders against the live payload. When the cell is
      // NOT currently the payload-carrying variant, fall back to `[]` (the each
      // mount is not in the DOM then anyway — the arm isn't rendered).
      const { cellName, variantTag, fieldName } = node.armPayloadBinding;
      const vVar = `_scrml_arm_v_${nsId(node.id)}`;
      fnLines.push(`  const ${vVar} = _scrml_reactive_get(${JSON.stringify(cellName)});`);
      itemsExpr = `(${vVar} && typeof ${vVar} === "object" && ${vVar}.variant === ${JSON.stringify(variantTag)} && ${vVar}.data) ? ${vVar}.data[${JSON.stringify(fieldName)}] : []`;
    } else if (node.iterShape === "in") {
      const inExpr = node.inExprRaw ?? "[]";
      // Rewrite `@cell` to `_scrml_reactive_get("cell")` for V5-strict reactivity.
      // §59.8 (D4) — map-aware: `@m.entries()` etc. lower to `_scrml_map_*`.
      // §59.12 (D4) — set-aware: bare `@s` / `@s.elements()` → `_scrml_map_keys`.
      itemsExpr = rewriteMapAwareIterable(inExpr, eachMapVarNames, eachSetVarNames);
    } else if (node.iterShape === "of") {
      const ofExpr = node.ofExprRaw ?? "0";
      // The expression may be a literal (`10`) or a cell (`@daysLeft`).
      // Rewrite `@cell` → `_scrml_reactive_get("cell")`.
      const ofExprResolved = rewriteAtCellAccess(ofExpr);
      // Generate an integer range [0, 1, ..., N-1] via Array.from.
      itemsExpr = `_scrml_g.Array.from({length: _scrml_g.Number(${ofExprResolved}) || 0}, (_v, _i) => _i)`;
    } else {
      // Both / neither — surface at PASS / TS time; emit a no-op here.
      fnLines.push(`  // each: iter shape unresolved (neither in= nor of=); skipping render`);
      fnLines.push(`}`);
      renderFunctions.push(fnLines.join("\n"));
      continue;
    }

    // Dep-establishing read FIRST (see comment above).
    fnLines.push(`  const _scrml_items = ${itemsExpr};`);
    // Now locate the mount; if it is not in the DOM yet (non-initial engine arm
    // pre-entry), bail — the dep above is already tracked, so a later arm-entry
    // remount (via `_scrml_remount_each`) will re-run this fn with the mount present.
    // The mount is a parse-safe comment fence `<!--scrml-each:N-->` (foster-safe);
    // comments are invisible to querySelector, so the runtime walks SHOW_COMMENT
    // nodes (mirrors `_scrml_find_if_marker`). `_mount` is the START anchor — the
    // stable container-identity object the reconcile + per-item effects key on.
    // The id is chunk-namespaced, so it is a STRING (`"a1b2c3d4_9"`) rather than
    // a bare numeric literal. `_scrml_find_each_anchor` concatenates it into
    // `"scrml-each:" + id`, so a string arg needs no runtime change.
    fnLines.push(`  const _scrml_mount = _scrml_find_each_anchor(_scrml_g.document, ${JSON.stringify(nsId(node.id))});`);
    fnLines.push(`  if (!_scrml_mount) return;`);

    // Empty-guard + per-item reconcile (shared with the nested-each inline path).
    for (const l of emitEachReconcileLines(node, iterVarName, iterIdxName, "_scrml_mount", "_scrml_items", "  ", engineCtx)) {
      fnLines.push(l);
    }
    fnLines.push(`}`);

    renderFunctions.push(fnLines.join("\n"));

    // Dispatcher: initial render + reactive subscription.
    // `_scrml_effect_static` re-runs the render on dep change; the
    // reactive-get inside the render establishes the dep edge.
    //
    // engine-gated-each-populate (S153): also register the renderer in the global
    // `_scrml_each_renderers` map keyed by the mount id. This lets the engine
    // dispatcher (and any other dynamic-HTML insertion site) re-invoke the
    // renderer when the each-mount enters the DOM on arm-entry — see
    // `_scrml_remount_each` in the runtime. The dep edge was already established
    // by the dep-first read at module-init (Part A), so re-running here re-renders
    // with the now-present mount without re-subscribing.
    dispatchers.push(`_scrml_each_renderers[${JSON.stringify(`each_${nsId(node.id)}`)}] = ${renderFnName};`);
    dispatchers.push(`${renderFnName}();`);
    // S462 round 7 (R7-1): the list reconcile (row removal) is a render-gate effect.
    dispatchers.push(`_scrml_effect_static(${renderFnName}, true);`);
  }
  } finally {
    // i175 — drop the per-file bind-support ctx so a later caller (or the
    // Tier-0 lift path) never reads a stale file's maps / error sink.
    _eachBindSupportCtx = null;
    // #161 follow-on — drop the per-file markup-fn set for the same reason.
    _eachMarkupFnNames = null;
    // g-request-is-some-in-each-loop-attr-misroute — drop the per-file request-id
    // set so a later caller (or the Tier-0 lift path) never reads a stale file's.
    _eachRequestIds = null;
    _eachIfGateEnv = _prevIfGateEnv;
    _eachMapSetNames = _prevMapSetNames;
    _eachLiftRegistry = _prevLiftRegistry;
  }

  return { renderFunctions, dispatchers };
}

// ---------------------------------------------------------------------------
// `@cell` access rewrite — V5-strict reactive resolution
// ---------------------------------------------------------------------------

/**
 * Rewrite bare `@cellName` references to `_scrml_reactive_get("cellName")`
 * for runtime resolution. Conservative — only rewrites the simple shape
 * `@ident` (no member access yet — `@cell.field` becomes
 * `_scrml_reactive_get("cell").field`).
 *
 * Skips `@.` (the contextual sigil — handled separately by
 * `rewriteContextualSigil`).
 */
function rewriteAtCellAccess(text: string): string {
  if (!text || typeof text !== "string") return text;
  // Order matters: handle `@ident` (excluding `@.`).
  const out = text.replace(/@([A-Za-z_$][A-Za-z0-9_$]*)/g, (_m, name) => `_scrml_reactive_get(${JSON.stringify(name)})`);
  // S470 (s470-unit-variant-tag-read, review F1) — every caller emits the result as
  // CODE (a row expression, an `in=` / `of=` iterable, an `<empty :>` body), never
  // through the client pipeline: lower a `.variant` value read to the tag read here.
  // §59.6 (S494) — and, for the same reason, lower a value-native map CELL's
  // bracket READ: a row `if=@bans[@k] is not` / row text `${@bans["u1"]}` never
  // reaches `rewrite.ts`'s Pass 20, so without this the row read stayed a RAW
  // property read on the runtime map object (always `undefined` → a present key
  // read as absent). ONE definition, shared with that pass.
  // Gap: g-impl1-map-bracket-read-raw-outside-functions-s491.
  return eachMapBracketReads(eachVariantTagReads(out));
}

/** The per-file map/set cell-name registries published by rewrite.ts (lazy require). */
function eachRewriterMapCellNames(): { maps: ReadonlySet<string> | null; sets: ReadonlySet<string> | null } {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { rewriterMapCellNames, rewriterSetCellNames } = require("./rewrite.ts") as {
    rewriterMapCellNames: () => ReadonlySet<string> | null;
    rewriterSetCellNames: () => ReadonlySet<string> | null;
  };
  return { maps: rewriterMapCellNames(), sets: rewriterSetCellNames() };
}

/** rewrite.ts §59 Pass 20, on the row text path (lazy require: emit-each ↔ rewrite import order). */
function eachMapBracketReads(code: string): string {
  // A row needs a `[` for a bracket read and a `.` for a method / `.size`.
  if (!code || (!code.includes("[") && !code.includes("."))) return code;
  const published = eachRewriterMapCellNames();
  const names = published.maps ?? _eachMapSetNames?.maps ?? null;
  const setNames = published.sets ?? _eachMapSetNames?.sets ?? null;
  if (!names || names.size === 0) return code;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { lowerMapCellBracketReads } = require("./map-bracket-read-lowering.ts") as {
    lowerMapCellBracketReads: (c: string, n: ReadonlySet<string> | null, s?: ReadonlySet<string> | null) => string;
  };
  return lowerMapCellBracketReads(code, names, setNames);
}

/** rewrite.ts `rewriteVariantTagReads`, required lazily (emit-each ↔ rewrite import order). */
function eachVariantTagReads(code: string): string {
  if (!code || !/\bvariant\b/.test(code)) return code;
  const { rewriteVariantTagReads } = require("./rewrite.ts") as { rewriteVariantTagReads: (s: string) => string };
  return rewriteVariantTagReads(code);
}

/**
 * §59.8 (D4) — Map-aware `<each in=…>` iterable rewrite. A map iterable such as
 * `@m.entries()` / `@m.keys()` / `@m.values()` / `@m.entries().sorted()` must
 * lower the map methods to the `_scrml_map_*` runtime (the plain map object has
 * NO `.entries` method — `rewriteAtCellAccess` alone would emit
 * `_scrml_reactive_get("m").entries()` → undefined at runtime).
 *
 * When `inExpr` references a known map cell (root `@m` ∈ `mapVarNames`), parse it
 * to an ExprNode and emit via `emitExprField` with `mapVarNames` threaded — that
 * reuses emit-expr's method-surface lowering (handles `.entries()`/`.sorted()`
 * chains correctly). Otherwise fall back to the plain `rewriteAtCellAccess`
 * regex path (byte-identical to pre-D4 for non-map iterables).
 */
function rewriteMapAwareIterable(
  inExpr: string,
  mapVarNames: Set<string>,
  setVarNames: Set<string> = new Set(),
): string {
  if (!inExpr || mapVarNames.size === 0) return rewriteAtCellAccess(inExpr);
  // §59.12 — a BARE set iterable `<each in=@s>` yields the set's ELEMENTS (the
  // map's keys). The bare `@s` ident alone lowers to the map OBJECT (not
  // iterable), so wrap it explicitly: `_scrml_map_keys(_scrml_reactive_get("s"))`.
  // (The `.elements()` form is handled by the structured emit below — it lowers
  // via emit-expr's set interception when setVarNames is threaded.)
  const bareSet = /^@([A-Za-z_$][A-Za-z0-9_$]*)$/.exec(inExpr.trim());
  if (bareSet && setVarNames.has(bareSet[1])) {
    return `_scrml_map_keys(_scrml_reactive_get(${JSON.stringify(bareSet[1])}))`;
  }
  // Cheap pre-filter: only attempt the structured path when the expression
  // mentions a known map/set cell (`@<name>`). Avoids parsing every iterable.
  let mentionsMap = false;
  for (const name of mapVarNames) {
    if (inExpr.includes("@" + name)) { mentionsMap = true; break; }
  }
  if (!mentionsMap) return rewriteAtCellAccess(inExpr);
  try {
    const { parseExprToNode } = require("../expression-parser.ts") as {
      parseExprToNode: (raw: string, filePath: string, offset: number) => any;
    };
    const node = parseExprToNode(inExpr, "", 0);
    if (!node) return rewriteAtCellAccess(inExpr);
    const { emitExprField } = require("./emit-expr.ts") as {
      emitExprField: (n: any, fallback: string, ctx: Record<string, unknown>) => string;
    };
    return emitExprField(node, inExpr, { mode: "client", mapVarNames, setVarNames });
  } catch {
    // Parse failure → conservative fallback (the iterable is then non-map or
    // a shape the parser can't structure; the regex path preserves behavior).
    return rewriteAtCellAccess(inExpr);
  }
}
