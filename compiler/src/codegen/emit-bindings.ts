import { commentText } from "./comment-text.ts";
import { genVar } from "./var-counter.ts";
import { emitStringFromTree, parseExprToNode } from "../expression-parser.ts";
import { emitExprField, reparseRequestRefEscapeHatch } from "./emit-expr.ts";
import type { ExprNode } from "../types/ast.ts";
import { collectMarkupNodes } from "./collect.ts";
import { getNodes } from "./collect.ts";
import { rewriteTemplateAttrValue, rewriteReactiveRefs, rewriteVariantTagReads } from "./rewrite.js";
import { lowerMapCellBracketReads } from "./map-bracket-read-lowering.ts";
import { dataAttrWriteGuard, guardedAttrWrite, quotedUrlAttrNeedsGuard, urlGuardTarget, wrapUrlGuard } from "./url-attr-guard.ts";
import type { EncodingContext } from "./type-encoding.ts";
import type { CompileContext } from "./context.ts";
import { refinementOf, refinementAtPath, judgeBaseType, judgeTypeExpr, type Refinement } from "./emit-predicates.ts";
import { collectCompoundLeafTargets, collectMapVarNames, collectOrderedMapVarNames, collectRequestIds, collectSetVarNames } from "./reactive-deps.ts";

/** A loosely-typed AST node from the pipeline. */
type ASTNode = Record<string, unknown>;

/** An attribute value node. */
interface AttrValue {
  kind: string;
  name?: string;
  value?: string;
  raw?: string;      // expr kind: raw expression string (e.g. "(@tool === \"select\")")
  refs?: string[];   // expr kind: reactive variable names referenced in the expression
  exprNode?: unknown; // expr kind: pre-parsed ExprNode when the parser attached one (variant-aware lowering)
  [key: string]: unknown;
}

/** An attribute node on a markup element. */
interface Attr {
  name: string;
  value?: AttrValue;
  _bindId?: string;
  _tplId?: string;
  [key: string]: unknown;
}

// i174 — form controls whose live state lives in the `value` PROPERTY, not the
// `value` ATTRIBUTE. `setAttribute("value", …)` writes only the DEFAULT value,
// which the browser ignores once the control is dirty (the user has typed), so a
// reactive template-string `value="${@cell}"` silently stops applying and a
// programmatic `@cell = ""` never clears the visible field. Mirrors
// FORM_VALUE_ELEMENTS in emit-html.ts (the paren `value=(expr)` path); SPEC
// §5.5.4 makes `value=` on a form control the exclusive owner of the `.value`
// property, and §5's boolean/property rule makes emitting setAttribute here a
// compiler defect.
const FORM_VALUE_ELEMENTS = new Set(["input", "textarea", "select"]);

// ---------------------------------------------------------------------------
// buildEnumVarMap
// ---------------------------------------------------------------------------

/**
 * Build a map from reactive variable name → enum type name by:
 *   1. Collecting all enum type declarations from fileAST.typeDecls.
 *   2. Building a set of all known variant names per enum type.
 *   3. Walking all logic block bodies to find state-decl nodes.
 *   4. For each state-decl, checking if the init expression matches a known
 *      enum variant (handles `.Light`, `::Light`, and bare `Light`).
 *
 * This enables bind:value on <select> to auto-coerce via the generated
 * `<EnumTypeName>_toEnum` lookup table (§14.4.1).
 *
 * @param fileAST — the file AST (raw or TypedFileAST)
 * @returns Map<varName, enumTypeName>
 */
export function buildEnumVarMap(fileAST: any): Map<string, string> {
  const result = new Map<string, string>();

  // Step 1: build a map from variant name → enum type name from typeDecls
  const typeDecls: any[] = fileAST.typeDecls ?? fileAST.ast?.typeDecls ?? [];
  const variantToEnum = new Map<string, string>();

  for (const decl of typeDecls) {
    if (!decl || decl.kind !== "type-decl" || decl.typeKind !== "enum") continue;
    const typeName: string = decl.name ?? "";
    if (!typeName) continue;

    // Collect variant names from structured variants array or fall back to raw parse
    const variants = collectEnumVariantNames(decl);
    for (const v of variants) {
      // Only map the first enum that defines a given variant name (no ambiguity for common names)
      if (!variantToEnum.has(v)) {
        variantToEnum.set(v, typeName);
      }
    }
  }

  if (variantToEnum.size === 0) return result;

  // Step 2: walk all nodes in the file to find state-decl nodes inside logic blocks
  const topNodes: any[] = fileAST.nodes ?? (fileAST.ast ? fileAST.ast.nodes : []);
  walkForReactiveDecls(topNodes, variantToEnum, result);

  return result;
}

/**
 * Recursively walk nodes, descend into logic block bodies, and collect
 * state-decl nodes whose init expression matches a known enum variant.
 */
function walkForReactiveDecls(
  nodes: any[],
  variantToEnum: Map<string, string>,
  result: Map<string, string>,
): void {
  for (const node of nodes) {
    if (!node || typeof node !== "object") continue;

    if (node.kind === "logic" && Array.isArray(node.body)) {
      for (const stmt of node.body) {
        if (!stmt || typeof stmt !== "object") continue;
        // Phase A1a Step 11.5 — `reactive-derived-decl` folded into state-decl.
        if (stmt.kind === "state-decl") {
          const varName: string = stmt.name ?? "";
          // Phase 4d: ExprNode-first, string fallback
          const init: string = (stmt as any).initExpr ? emitStringFromTree((stmt as any).initExpr).trim() : (typeof stmt.init === "string" ? stmt.init.trim() : "");
          if (!varName || !init) continue;
          // Match init to a known enum variant:
          //   ".Light"    → "Light"
          //   "::Light"   → "Light"
          //   "Light"     → "Light"  (bare PascalCase — only match if it's a known variant)
          const stripped = init.replace(/^::/, "").replace(/^\./, "");
          const enumTypeName = variantToEnum.get(stripped);
          if (enumTypeName) {
            result.set(varName, enumTypeName);
          }
        }
      }
    }

    // Descend into children (markup elements can contain logic blocks)
    if (Array.isArray(node.children)) {
      walkForReactiveDecls(node.children, variantToEnum, result);
    }
  }
}

/**
 * Extract all variant names from an enum type declaration.
 * Uses structured variants array when present, falls back to raw parse.
 */
function collectEnumVariantNames(decl: any): string[] {
  if (Array.isArray(decl.variants)) {
    return decl.variants
      .map((v: any) => v.name ?? "")
      .filter((name: string) => typeof name === "string" && /^[A-Z]/.test(name));
  }

  const raw: string = decl.raw ?? "";
  let body = raw.trim();
  if (body.startsWith("{")) body = body.slice(1);
  if (body.endsWith("}")) body = body.slice(0, -1);
  body = body.trim();
  if (!body) return [];

  const names: string[] = [];
  for (const part of body.split(/[\n,|]+/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    // Strip leading :: or . (enum variant prefix forms)
    const clean = trimmed.replace(/^::/, "").replace(/^\./, "");
    // For payload variants like Found(id: number), extract just the name
    const name = clean.split(/[\s(]/)[0];
    if (/^[A-Z][A-Za-z0-9_]*$/.test(name)) {
      names.push(name);
    }
  }
  return names;
}

/**
 * Build a map from reactive variable name → { typeAnnotation, tag } by walking
 * logic block bodies and finding state-decl nodes.
 * Used to detect predicated types for bind:value runtime validation (§53.7.2).
 *
 * Exported (C16) for emit-html.ts to derive HTML validation attrs (§53.7.1).
 */
/**
 * reactive var → typeAnnotation, plus (S458 one reader) `refinements`:
 * reactive var → the TS-resolved refinement stamped on its declaration
 * (`stmt.predicateCheck`). The §53.7 bind:value check and HTML attrs read
 * `refinements`; nothing re-parses the annotation string.
 */
export type ReactiveTypeMap = Map<string, string> & { refinements?: Map<string, Refinement> };

/** The TS-resolved refinement of reactive cell `name`, or null. */
export function cellRefinement(map: Map<string, string> | null | undefined, name: string): Refinement | null {
  const r = (map as ReactiveTypeMap | null | undefined)?.refinements?.get(name);
  return r ?? null;
}

export function buildReactiveTypeMap(fileAST: any): ReactiveTypeMap {
  const result = new Map<string, string>() as ReactiveTypeMap;
  result.refinements = new Map();
  const topNodes: any[] = fileAST.nodes ?? (fileAST.ast ? fileAST.ast.nodes : []);
  walkForReactiveTypes(topNodes, result);
  return result;
}

function walkForReactiveTypes(nodes: any[], result: ReactiveTypeMap): void {
  for (const node of nodes) {
    if (!node || typeof node !== "object") continue;
    if (node.kind === "logic" && Array.isArray(node.body)) {
      for (const stmt of node.body) {
        if (!stmt) continue;
        if ((stmt.kind === "state-decl") && stmt.name && stmt.typeAnnotation) {
          result.set(stmt.name, stmt.typeAnnotation as string);
          const ref = refinementOf(stmt.predicateCheck);
          if (ref) result.refinements!.set(stmt.name, ref);
        }
      }
    }
    if (Array.isArray(node.children)) {
      walkForReactiveTypes(node.children, result);
    }
  }
}

// ---------------------------------------------------------------------------
// A1c C4 — bind dispatch by render-spec (SPEC §5.4.1, L17)
// ---------------------------------------------------------------------------

/** The bind flavour selected for a given render-spec element shape. */
interface BindDispatch {
  /** `bind:value` | `bind:checked` | `bind:files` | `bind:group` */
  flavour: "value" | "checked" | "files" | "group";
  /** DOM event the listener subscribes to (`input` for text-shape, `change` for the rest). */
  inputEvent: "input" | "change";
  /** True for `<input type="number"/>` and `<input type="range"/>` — apply Number() coercion on write. */
  isNumeric: boolean;
}

// ---------------------------------------------------------------------------
// A1c C8 — per-field `touched` synth event-listener wiring (§55.7).
//
// When a bind:* directive points at a COMPOUND CHILD (dotted path like
// `signup.email`), the corresponding per-field `touched` cell — registered by
// emit-synth-surface.ts at compound-emit time — should be set to `true` on the
// FIRST user interaction with the element. Per §55.7 lines 25148-25152, the
// most-permissive trigger is chosen so the surface "feels right":
//   - `bind:value` change (input event for text/textarea, change for select)
//   - `bind:checked` change (change event for checkbox)
//   - first focus-out (focusout event, fires regardless of value change)
//
// Once `touched=true`, never reverts (until `reset(@compound)`).
//
// **Trigger predicate:** the bound path has a dot (compound.field). Top-level
// cells (no dot) have NO per-field synth surface per §55.5 L11 Edge A —
// `touched` is meaningless there.
//
// **Idempotency:** the listener is wired once per use site; multiple use
// sites for the same field each get their own listener (and each fires on
// its own element's interaction). Internal guard avoids redundant
// reactive-set when already true.
//
// Cross-references:
//   - SPEC §55.6 (per-field `touched` is one of the three per-field synths)
//   - SPEC §55.7 (event timing — input/change OR first focus-out)
//   - emit-synth-surface.ts (registers the `<compound>.<field>.touched` cell
//     with init `false` and `_scrml_init_set` for reset support)
// ---------------------------------------------------------------------------

/**
 * Append per-field `touched` event-listener emission to `lines` for a single
 * bound element. The emission is wrapped in an idempotency guard so repeated
 * input/change events don't trigger redundant reactive-sets.
 *
 * Skips entirely when the path has no dot (top-level cell — no per-field
 * surface per §55.5 L11 Edge A).
 *
 * @param lines — accumulator the caller is writing into; emission appends
 * @param bVarRaw — the bound path string (e.g. "form.email", "outer.inner.leaf")
 * @param elemVar — the JS variable name holding the DOM element (caller's local)
 * @param inputEvent — the bind dispatch's input/change event
 * @param encodingCtx — encoding context for storage-key encoding (mirrors C5/C7)
 */
function _emitTouchedListenerLines(
  lines: string[],
  bVarRaw: string,
  elemVar: string,
  inputEvent: "input" | "change",
  encodingCtx: EncodingContext | null | undefined,
): void {
  // Skip top-level cells (no per-field synth surface).
  if (bVarRaw.indexOf(".") === -1) return;
  const touchedKey = encodingCtx ? encodingCtx.encode(`${bVarRaw}.touched`) : `${bVarRaw}.touched`;
  lines.push(`    // C8: per-field touched event wiring (§55.7)`);
  lines.push(`    ${elemVar}.addEventListener(${JSON.stringify(inputEvent)}, () => {`);
  lines.push(`      if (_scrml_reactive_get(${JSON.stringify(touchedKey)}) !== true) {`);
  lines.push(`        _scrml_reactive_set(${JSON.stringify(touchedKey)}, true);`);
  lines.push(`      }`);
  lines.push(`    });`);
  lines.push(`    ${elemVar}.addEventListener("focusout", () => {`);
  lines.push(`      if (_scrml_reactive_get(${JSON.stringify(touchedKey)}) !== true) {`);
  lines.push(`        _scrml_reactive_set(${JSON.stringify(touchedKey)}, true);`);
  lines.push(`      }`);
  lines.push(`    });`);
}

/**
 * Map a render-spec (tag + attributes) to the bind:* flavour per SPEC §5.4.1.
 *
 * - `<input type="checkbox"/>` → bind:checked / "change"
 * - `<input type="file"/>`     → bind:files   / "change"
 * - `<input type="radio"/>`    → bind:group   / "change"
 * - `<input type="number"/>` or `<input type="range"/>` → bind:value / "input" + numeric coercion
 * - any other `<input>` (text, email, url, password, tel, search, date, time, datetime-local,
 *   color, hidden, …)             → bind:value / "input"
 * - `<textarea/>`                  → bind:value / "input"
 * - `<select>...</>`               → bind:value / "change"
 * - other (defensive fallback; should not arise — B6/C3 already gate non-bindable shapes)
 *                                  → bind:value / "input"
 *
 * Pure function. The caller refines the write-back expression for enum-typed cells
 * (auto-coerce via `<EnumName>_toEnum[...]`) when `tag === "select"`.
 */
function dispatchByRenderSpec(tag: string, attrs: any[]): BindDispatch {
  const rawTypeAttr = ((attrs ?? []).find(
    (a: any) => a && a.name === "type",
  )?.value?.value ?? "") as string;
  // HTML `type` is ASCII-case-insensitive per WHATWG — `type="CHECKBOX"`
  // renders a real checkbox, so dispatch on the normalized value.
  const typeAttr = rawTypeAttr.toLowerCase();
  if (tag === "input") {
    if (typeAttr === "checkbox") return { flavour: "checked", inputEvent: "change", isNumeric: false };
    if (typeAttr === "file")     return { flavour: "files",   inputEvent: "change", isNumeric: false };
    if (typeAttr === "radio")    return { flavour: "group",   inputEvent: "change", isNumeric: false };
    const isNumeric = typeAttr === "number" || typeAttr === "range";
    return { flavour: "value", inputEvent: "input", isNumeric };
  }
  if (tag === "textarea") return { flavour: "value", inputEvent: "input",  isNumeric: false };
  if (tag === "select")   return { flavour: "value", inputEvent: "change", isNumeric: false };
  // Defensive fallback. B6 (E-CELL-RENDER-SPEC-NOT-BINDABLE) blocks non-bindable shapes
  // at A1b time, and C3 only stamps render-by-tag bindings for `_cellKind === "bindable"`,
  // so this branch is unreachable in well-formed compilations.
  return { flavour: "value", inputEvent: "input", isNumeric: false };
}

/**
 * Emit ref= attribute wiring and bind:/class: directive wiring.
 *
 * These connect markup attributes to reactive state via DOM element references.
 * Wiring happens on module load (before DOMContentLoaded is needed for querySelector
 * on attributes that are injected at render time).
 *
 * @param params.fileAST — the file AST to generate wiring for
 * @returns JS lines to append to the client module
 */

/**
 * Lowered `class:` directive condition — shared between the top-level wiring
 * path (this module, `document.querySelector`) and the `<match>` arm wire
 * function (emit-variant-guard.ts, `_root.querySelector`).
 *
 * `jsExpr` is the boolean condition (already `_scrml_reactive_get(...)`-lowered).
 * `refs` are the reactive cell names it depends on (sans `@`); when empty the
 * caller toggles the class once at mount with no `_scrml_effect`.
 *
 * Mirrors the four §5.5.2 RHS forms handled inline in `emitBindings`:
 *   1. variable-ref @var   2. variable-ref obj.path
 *   3. expr (paren bool)   4. call-ref fn(...)
 */
export interface LoweredDirective {
  jsExpr: string;
  refs: string[];
}

export function lowerClassDirectiveCondition(
  attrValue: AttrValue,
  // §59.6 / §59.12 (S494) — `mapVarNames` / `setVarNames` / `orderedMapVarNames`
  // are the file's value-native MAP / SET cell names. Without them
  // `emit-expr.ts mapIndexRootName` resolves to null and a
  // `class:flag=(@m[k] is not)` directive emitted a RAW property read on the
  // runtime map object (always `undefined`, so a PRESENT key read as absent and
  // the class toggled the wrong way, exit 0, no diagnostic — gap
  // g-impl1-map-bracket-read-raw-outside-functions-s491). Absent / empty → no
  // map interception, the pre-S494 behaviour.
  ctx: {
    derivedNames?: Set<string>;
    synthCellKeys?: Set<string>;
    requestIds?: Set<string>;
    mapVarNames?: Set<string> | null;
    setVarNames?: Set<string> | null;
    orderedMapVarNames?: Set<string> | null;
  },
): LoweredDirective | null {
  if (!attrValue) return null;
  if (attrValue.kind === "variable-ref") {
    const rawName = (attrValue.name ?? "") as string;
    if (rawName.startsWith("@")) {
      // Form 1: class:active=@isActive
      const cVarName = rawName.replace(/^@/, "");
      return { jsExpr: `_scrml_reactive_get(${JSON.stringify(cVarName)})`, refs: [cVarName] };
    }
    // Form 2: class:done=todo.completed — subscribe to the root reactive key.
    const dotIndex = rawName.indexOf(".");
    const rootKey = dotIndex !== -1 ? rawName.slice(0, dotIndex) : rawName;
    const pathStr = dotIndex !== -1 ? rawName.slice(dotIndex) : "";
    const readExpr = pathStr
      ? `_scrml_reactive_get(${JSON.stringify(rootKey)})${pathStr}`
      : `_scrml_reactive_get(${JSON.stringify(rootKey)})`;
    return { jsExpr: readExpr, refs: [rootKey] };
  }
  if (attrValue.kind === "expr") {
    // Form 3: class:active=(@view == .Home) — variant-aware ExprNode lowering.
    const rawExpr = (attrValue.raw ?? "") as string;
    const exprRefs = (attrValue.refs ?? []) as string[];
    let exprNode = (attrValue.exprNode ?? null) as ExprNode | null;
    if (!exprNode && rawExpr) {
      try {
        exprNode = parseExprToNode(rawExpr, "<class-directive>", 0) as ExprNode | null;
      } catch {
        exprNode = null;
      }
    }
    // g-request-is-some-in-value-bool-class-attr — a `class:x=<#r>.data is some`
    // directive expr arrives as an ESCAPE-HATCH (the `!exprNode` guard above
    // never fires because `val.exprNode` is set to the escape-hatch node); re-parse
    // it and thread `requestIds` so the ref routes to `_scrml_request_<r>` instead
    // of the mis-routing/mangling string fallback. Scoped to `<#`-bearing raws.
    exprNode = reparseRequestRefEscapeHatch(exprNode, rawExpr, "<class-directive>", ctx.requestIds, /* gateToRegisteredRequests */ true) as ExprNode | null;
    const rewrittenExpr = emitExprField(exprNode, rawExpr, {
      mode: "client",
      derivedNames: ctx.derivedNames,
      synthCellKeys: ctx.synthCellKeys,
      requestIds: ctx.requestIds,
      // §59.6 / §59.12 (S494) — see the `ctx` doc comment above.
      ...(ctx.mapVarNames && ctx.mapVarNames.size > 0 ? { mapVarNames: ctx.mapVarNames } : {}),
      ...(ctx.setVarNames && ctx.setVarNames.size > 0 ? { setVarNames: ctx.setVarNames } : {}),
      ...(ctx.orderedMapVarNames && ctx.orderedMapVarNames.size > 0 ? { orderedMapVarNames: ctx.orderedMapVarNames } : {}),
    }) as string;
    return { jsExpr: rewrittenExpr, refs: exprRefs };
  }
  if (attrValue.kind === "call-ref") {
    // Form 4: class:active=isComplete() — serialize + rewrite @var args.
    const fnName = (attrValue.name ?? "") as string;
    const fnArgs = (attrValue.args ?? []) as string[];
    const rawArgs = fnArgs.join(", ");
    const callExpr = rawArgs ? `${fnName}(${rawArgs})` : `${fnName}()`;
    // S470 (review F1 audit) — a call-ref is emitted as code: lower a `.variant` value read in its args.
    // §59 (S495) — and its map / set CELL access. An UNPARENTHESIZED map-method
    // directive (`class:flag=@m.has(k)`) arrives HERE as a call-ref, not as the
    // Form-3 expr above, so it never met emit-expr's method lowering: it emitted a
    // RAW `_scrml_reactive_get("m").has(k)` that throws at wire time, while the
    // PARENTHESIZED spelling `class:flag=(@m.has(k))` took Form 3 and lowered
    // correctly — two spellings of one directive disagreeing.
    // Gap: g-impl1-map-method-raw-call-in-text-path-s494.
    const rewrittenCall = lowerMapCellBracketReads(
      rewriteVariantTagReads(rewriteReactiveRefs(callExpr) as string),
      ctx.mapVarNames,
      ctx.setVarNames,
    );
    const callRefs: string[] = [];
    const refRe = /@([A-Za-z_$][A-Za-z0-9_$]*)/g;
    let refMatch: RegExpExecArray | null;
    while ((refMatch = refRe.exec(rawArgs)) !== null) {
      if (!callRefs.includes(refMatch[1])) callRefs.push(refMatch[1]);
    }
    return { jsExpr: rewrittenCall, refs: callRefs };
  }
  return null;
}

/**
 * Lowered `attr-template` directive — the template-literal attribute value
 * (`style="transform: translateX(${@x}px)"`). Shared between the top-level
 * wiring path and the `<match>` arm wire function.
 *
 * `jsExpr` is the JS template-literal string; `refs` are the reactive cell
 * names it interpolates (sans `@`); empty refs → set once at mount.
 *
 * KNOWN GAP g-request-is-some-in-mixed-text-attr-template-misroute (a sibling of
 * g-request-is-some-in-value-bool-class-attr, docs/known-gaps.md) — a `<#request>`
 * ref inside a MIXED-TEXT attribute template (`title="state: ${<#userReq>.data
 * is some}"`) is NOT routed to `_scrml_request_<id>` here: unlike the single-
 * expression attribute callsites (value / bool / class), which recover a real
 * ExprNode via `reparseRequestRefEscapeHatch(requestIds)` and emit through the
 * structured `emitExprField` path, this lowering delegates to the RAW-STRING
 * `rewriteTemplateAttrValue`, which never builds an ExprNode and leaves the
 * `<#…>.data is some` interpolation RAW → E-CODEGEN-INVALID-LOGIC. This FAILS
 * LOUD (compile error, NO client bundle written — never a silently-shipped stale
 * client), so it is a build-blocker the adopter sees immediately, not a
 * miscompile. Fixing it means routing each `${…}` interpolation through the
 * expression parser inside the broadly-shared `rewriteTemplateAttrValue` (used by
 * every `style=`/`title=`/… template attribute) — a rework larger and riskier
 * than the surgical per-callsite reparse, so it is deferred to a follow-on rather
 * than widened blindly here. Workaround: use the single-expression form
 * `title=${<#userReq>.data is some ? "…" : "…"}` (already routed).
 */
export function lowerAttrTemplateValue(rawValue: string): LoweredDirective {
  const { jsExpr, reactiveVars } = rewriteTemplateAttrValue(rawValue) as {
    jsExpr: string;
    reactiveVars: Set<string>;
  };
  return { jsExpr, refs: Array.from(reactiveVars) };
}

/**
 * Options for {@link emitBindDirectiveBody} — the root-agnostic emission of a
 * single `bind:*` directive's wiring body.
 *
 * Family-A convergence (HALF 1, 2026-06-23). The bind:* lowering was previously
 * inlined inside {@link emitBindings} (the file-scope, top-level pass) and
 * acquired its element via `document.querySelector` and subscribed via a bare
 * file-scope `_scrml_effect(...)`. That pass walks `collectMarkupNodes`, which
 * never descends into `<match>` arm / `<engine>` state-child bodies — so a
 * `bind:value=@cell` on an input inside an arm body emitted the
 * `data-scrml-bind-value` placeholder but NO wiring (silent typed-input loss,
 * `g-bindvalue-wiring-dropped-in-match-arm`, HIGH).
 *
 * This helper factors the per-flavour body out so BOTH the file-scope path
 * (default options → byte-identical output) AND the per-arm wire function
 * (`emit-variant-guard.ts:emitArmWireFunction`, `_root`-rooted acquire +
 * `_disposers` sink) can share one lowering. Mirrors the
 * {@link lowerClassDirectiveCondition} / {@link lowerAttrTemplateValue}
 * convergence (S212 flogence Bug B) one tier up.
 */
export interface BindDirectiveBodyOpts {
  /**
   * Element-acquisition expression builder. Given the `[data-scrml-...]`
   * selector, returns the JS expression that yields the DOM element.
   *   - file-scope (default): `(root || document).querySelector('${sel}')`
   *   - arm wire fn:          `_root.querySelector('${sel}')`
   */
  acquire: (selector: string) => string;
  /**
   * Wrap a `_scrml_effect(...)` call site. The file-scope path emits the bare
   * call (fire-and-forget, lives for the page lifetime); the arm path pushes
   * the dispose handle onto `_disposers` so a variant change tears it down.
   *   - file-scope (default): identity (returns `effectCall` unchanged)
   *   - arm wire fn:          `_disposers.push(${effectCall})`
   */
  wrapEffect: (effectCall: string) => string;
  /** enum var → enum type name (bind:value <select> coercion, §14.4.1 / §5.4). */
  enumVarMap: Map<string, string>;
  /** reactive var → typeAnnotation (bind:value predicate write-gating, §53.7.2). */
  reactiveTypeMap: Map<string, string>;
  /** encoding context for per-field `touched` storage-key encoding (§55.7). */
  encodingCtx: EncodingContext | null | undefined;
  /**
   * Variant-C structural-compound (form-group) retarget sets, from
   * {@link collectCompoundLeafTargets}. When a dotted `bind:value=@form.field`'s
   * ROOT is a compound PARENT (`compoundParentNames`), the parent is a DERIVED
   * `_scrml_derived_declare` proxy — a `_scrml_deep_set` on it is a no-op that
   * the next recompute clobbers (typed input never sticks, §55 validity surface
   * stays dead). The read/write must instead target the field's BACKING LEAF
   * SOURCE cell (`compoundLeafKeys`, e.g. `form.field`). This is the DOM-bind
   * analog of Bug B's statement-write retarget (`stampCompoundDeepSetTargets`)
   * and the hand-authored analog of the formFor `_flatBindKey` synth-bind path.
   * Optional: callers that omit them (or files with no compound parents) keep
   * the generic `_scrml_deep_set` lowering byte-for-byte.
   */
  compoundLeafKeys?: Set<string>;
  compoundParentNames?: Set<string>;
  /**
   * Optional placeholder-id override for the `data-scrml-bind-*` selector. The
   * file-scope path leaves this undefined and the helper derives the selector
   * from `bAttr._bindId`. The per-arm path passes the per-render `bindId` it
   * captured at registration time (the engine renders a state-child body more
   * than once, each minting a fresh id; `_bindId` is sticky from the first
   * render and would diverge from this binding's own arm-render HTML).
   */
  bindIdOverride?: string;
}

/**
 * Emit the wiring body for a single `bind:*` directive on `mkNode`, returning
 * the JS lines (including the leading `// bind:...` comment and the wrapping
 * `{ ... }` block). Pure with respect to `lines` — returns a fresh array.
 *
 * Preserves every bind:value special case from the original inline lowering:
 *   - enum-`<select>` coercion via `<Enum>_toEnum[event.target.value]`
 *   - numeric-input coercion (`Number(event.target.value)`) for type=number/range
 *   - §53.7.2 predicated-type write-gating (validate before reactive-set)
 *   - the `_flatBindKey` dotted-path branch (formFor synth-bind flat storage key)
 *   - per-field `touched` listener wiring for compound (dotted) paths
 *
 * Element acquisition + effect-disposal are parameterized via {@link BindDirectiveBodyOpts}
 * so the file-scope and per-arm callers share this one lowering. With the
 * DEFAULT options (`acquire` = `document.querySelector`, `wrapEffect` = identity)
 * the output is byte-identical to the pre-extraction inline emission.
 *
 * Returns `[]` when `bAttr` is not a recognized `bind:*` directive whose RHS is
 * a `variable-ref` (the caller's guard already filters, but be defensive).
 */
export function emitBindDirectiveBody(
  bAttr: Attr,
  mkNode: ASTNode,
  opts: BindDirectiveBodyOpts,
): string[] {
  const lines: string[] = [];
  if (!bAttr || !bAttr.name || !bAttr.name.startsWith("bind:")) return lines;
  if (!bAttr.value || bAttr.value.kind !== "variable-ref") return lines;

  const { acquire, wrapEffect, enumVarMap, reactiveTypeMap, encodingCtx, bindIdOverride, compoundLeafKeys, compoundParentNames } = opts;

  const bVarRaw = (bAttr.value.name ?? "").replace(/^@/, ""); // e.g. "name" or "form.email"
  const bElemId = genVar(`bind_elem_${(mkNode.tag as string) ?? "el"}`);
  const bindDataAttr = `data-scrml-${bAttr.name.replace(":", "-")}`;
  // The per-arm caller pins the placeholder id it captured at registration time
  // (engine bodies render more than once; `_bindId` is sticky from the first
  // render and would point at a stale id). The file-scope caller leaves it
  // undefined and falls back to `_bindId` → byte-identical to the prior emission.
  const _bindIdForSelector = bindIdOverride ?? bAttr._bindId;
  const bindSelector = _bindIdForSelector
    ? `[${bindDataAttr}="${_bindIdForSelector}"]`
    : `[${bindDataAttr}]`;

  // Decompose dotted path: "form.email.field" → rootKey="form", pathSegs=["email","field"]
  //
  // Bug 58 (S140): `_flatBindKey` (set by formFor's synth bind) forces the
  // ENTIRE dotted name to be treated as a single flat storage key.
  const _flatBindKey = (bAttr.value as { _flatBindKey?: boolean })._flatBindKey === true;
  const dotIndex = bVarRaw.indexOf(".");
  const isPath = _flatBindKey ? false : dotIndex !== -1;
  const rootKey = isPath ? bVarRaw.slice(0, dotIndex) : bVarRaw;
  const pathSegs = isPath ? bVarRaw.slice(dotIndex + 1).split(".") : [];

  // ss20 g-compound-bind: when the dotted path's ROOT is a Variant-C structural
  // compound PARENT, the parent (`loginForm`) is a DERIVED `_scrml_derived_declare`
  // proxy that recomputes `{ email, password }` from per-field SOURCE cells on
  // every read. A `_scrml_deep_set` on it is a no-op clobbered by the next
  // recompute (typed input never sticks; §55 validity surface stays dead). So we
  // retarget the read/write to the field's BACKING LEAF source cell — the deepest
  // statically-resolvable leaf along the path — mirroring the statement-write
  // retarget in `stampCompoundDeepSetTargets` (reactive-deps.ts, Bug B). A PLAIN
  // nested-object cell (`<a> = { x }`) is NOT a compound parent, so its bind keeps
  // the `_scrml_deep_set` on the real cell value.
  let leafRetarget: { leafKey: string; residual: string[] } | null = null;
  if (isPath && compoundParentNames?.has(rootKey) && compoundLeafKeys) {
    let bestKey: string | null = null;
    let bestLen = 0;
    let acc = rootKey;
    for (let i = 0; i < pathSegs.length; i++) {
      acc = `${acc}.${pathSegs[i]}`;
      if (compoundLeafKeys.has(acc)) { bestKey = acc; bestLen = i + 1; }
    }
    if (bestKey !== null) leafRetarget = { leafKey: bestKey, residual: pathSegs.slice(bestLen) };
  }

  const readExpr = leafRetarget
    ? `_scrml_reactive_get(${JSON.stringify(leafRetarget.leafKey)})${leafRetarget.residual.map(s => `.${s}`).join("")}`
    : isPath
      ? `_scrml_reactive_get(${JSON.stringify(rootKey)})${pathSegs.map(s => `.${s}`).join("")}`
      : `_scrml_reactive_get(${JSON.stringify(rootKey)})`;

  const writeExpr = (newValExpr: string): string => {
    if (leafRetarget) {
      // residual empty → plain set of the source cell; non-empty → deep_set the
      // remainder INTO the source cell's value (a leaf cell holding an object).
      return leafRetarget.residual.length === 0
        ? `_scrml_reactive_set(${JSON.stringify(leafRetarget.leafKey)}, ${newValExpr})`
        : `_scrml_reactive_set(${JSON.stringify(leafRetarget.leafKey)}, _scrml_deep_set(_scrml_reactive_get(${JSON.stringify(leafRetarget.leafKey)}), ${JSON.stringify(leafRetarget.residual)}, ${newValExpr}))`;
    }
    return isPath
      ? `_scrml_reactive_set(${JSON.stringify(rootKey)}, _scrml_deep_set(_scrml_reactive_get(${JSON.stringify(rootKey)}), ${JSON.stringify(pathSegs)}, ${newValExpr}))`
      : `_scrml_reactive_set(${JSON.stringify(rootKey)}, ${newValExpr})`;
  };

  const elemExpr = acquire(bindSelector);

  if (bAttr.name === "bind:value") {
    // SPEC §5.4: <select> uses "change" event; all other elements use "input"
    const elementTag = (mkNode.tag as string) ?? "";
    const inputEvent = elementTag === "select" ? "change" : "input";

    // §5.4 / §14.4.1: enum-typed @var on a <select> auto-coerces via <Enum>_toEnum.
    const enumTypeName = elementTag === "select" ? enumVarMap.get(rootKey) : undefined;
    // §5.4: Auto-coerce to number for type="number" and type="range" inputs
    const inputType = (mkNode.attributes ?? mkNode.attrs ?? []).find(
      (a: any) => a && a.name === "type" && a.value?.value
    )?.value?.value ?? "";
    const isNumericInput = inputType === "number" || inputType === "range";

    // §53.7.2: predicated-type write-gating (also drives the <select> cell-type
    // coercion below — a numeric refinement's base type is read off _bvPredInfo).
    // S458 2a-fix F1 — the judge of the BOUND POSITION, not of the root cell:
    // `bind:value=@p.name` is judged by field `name`'s own refinement (none
    // when the field is unrefined), never by the struct's whole-type judge.
    const _bvTypeAnnotation = reactiveTypeMap.get(rootKey);
    const _bvPredInfo = leafRetarget
      ? refinementAtPath(cellRefinement(reactiveTypeMap, leafRetarget.leafKey), leafRetarget.residual)
      : _bvTypeAnnotation ? refinementAtPath(cellRefinement(reactiveTypeMap, rootKey), pathSegs) : null;
    const _bvBase = _bvPredInfo ? judgeBaseType(_bvPredInfo.judge) : "";

    // §5.4 (D-FORM-5): a <select> carries no `type=` attr, so `isNumericInput`
    // never fires for it. When the bound cell is number/boolean-typed — and NOT
    // an enum (enum coercion is handled above via <Enum>_toEnum) — coerce the
    // string `event.target.value` to the cell's declared type per §5.4:
    //   number / integer / numeric-refinement → Number(event.target.value)
    //   boolean                               → event.target.value === "true"
    //   string / unannotated                  → no coercion (raw string)
    const _selectBaseType = elementTag === "select" && !enumTypeName && _bvTypeAnnotation
      ? (_bvPredInfo ? _bvBase : _bvTypeAnnotation.trim())
      : "";
    const isNumericSelectCell = _selectBaseType === "number" || _selectBaseType === "integer";
    const isBooleanSelectCell = _selectBaseType === "boolean";
    // §53.7.1 — a numeric refinement renders `type="number"`, so its input value
    // is the number the field holds, not the raw text (the judge checks the
    // base type, and the cell must hold a number).
    const isNumericRefinement = _bvBase === "number" || _bvBase === "integer";

    const writeValue = enumTypeName
      ? `(${enumTypeName}_toEnum[event.target.value] ?? event.target.value)`
      : isNumericInput || isNumericSelectCell || isNumericRefinement
        ? "_scrml_g.Number(event.target.value)"
        : isBooleanSelectCell
          ? `event.target.value === "true"`
          : "event.target.value";

    lines.push(`// bind:value=@${commentText(bVarRaw)}`);
    lines.push(`{`);
    lines.push(`  const ${bElemId} = ${elemExpr};`);
    lines.push(`  if (${bElemId}) {`);
    lines.push(`    ${bElemId}.value = ${readExpr};`);
    if (_bvPredInfo) {
      // §53.7.2 — the check judges the value that is WRITTEN (after coercion).
      lines.push(`    ${bElemId}.addEventListener(${JSON.stringify(inputEvent)}, (event) => {`);
      lines.push(`      // §53.7.2 runtime predicate check before reactive assignment`);
      lines.push(`      const _scrml_bv = ${writeValue};`);
      lines.push(`      if (${judgeTypeExpr(_bvPredInfo.judge, "_scrml_bv")}) { ${writeExpr("_scrml_bv")}; }`);
      lines.push(`    });`);
    } else {
      lines.push(`    ${bElemId}.addEventListener(${JSON.stringify(inputEvent)}, (event) => ${writeExpr(writeValue)});`);
    }
    lines.push(`    ${wrapEffect(`_scrml_effect(() => { ${bElemId}.value = ${readExpr}; })`)};`);
    _emitTouchedListenerLines(lines, bVarRaw, bElemId, inputEvent, encodingCtx);
    lines.push(`  }`);
    lines.push(`}`);
  } else if (bAttr.name === "bind:valueAsNumber") {
    // SPEC §5.4 M-3: bind:valueAsNumber coerces event.target.value to Number.
    const elementTag = (mkNode.tag as string) ?? "";
    const inputEvent = elementTag === "select" ? "change" : "input";
    lines.push(`// bind:valueAsNumber=@${commentText(bVarRaw)}`);
    lines.push(`{`);
    lines.push(`  const ${bElemId} = ${elemExpr};`);
    lines.push(`  if (${bElemId}) {`);
    lines.push(`    ${bElemId}.value = ${readExpr};`);
    lines.push(`    ${bElemId}.addEventListener(${JSON.stringify(inputEvent)}, (event) => ${writeExpr("_scrml_g.Number(event.target.value)")});`);
    lines.push(`    ${wrapEffect(`_scrml_effect(() => { ${bElemId}.value = ${readExpr}; })`)};`);
    _emitTouchedListenerLines(lines, bVarRaw, bElemId, inputEvent, encodingCtx);
    lines.push(`  }`);
    lines.push(`}`);
  } else if (bAttr.name === "bind:checked") {
    lines.push(`// bind:checked=@${commentText(bVarRaw)}`);
    lines.push(`{`);
    lines.push(`  const ${bElemId} = ${elemExpr};`);
    lines.push(`  if (${bElemId}) {`);
    lines.push(`    ${bElemId}.checked = ${readExpr};`);
    lines.push(`    ${bElemId}.addEventListener("change", (event) => ${writeExpr("event.target.checked")});`);
    lines.push(`    ${wrapEffect(`_scrml_effect(() => { ${bElemId}.checked = ${readExpr}; })`)};`);
    _emitTouchedListenerLines(lines, bVarRaw, bElemId, "change", encodingCtx);
    lines.push(`  }`);
    lines.push(`}`);
  } else if (bAttr.name === "bind:selected") {
    lines.push(`// bind:selected=@${commentText(bVarRaw)}`);
    lines.push(`{`);
    lines.push(`  const ${bElemId} = ${elemExpr};`);
    lines.push(`  if (${bElemId}) {`);
    lines.push(`    ${bElemId}.value = ${readExpr};`);
    lines.push(`    ${bElemId}.addEventListener("change", (event) => ${writeExpr("event.target.value")});`);
    lines.push(`    ${wrapEffect(`_scrml_effect(() => { ${bElemId}.value = ${readExpr}; })`)};`);
    _emitTouchedListenerLines(lines, bVarRaw, bElemId, "change", encodingCtx);
    lines.push(`  }`);
    lines.push(`}`);
  } else if (bAttr.name === "bind:files") {
    lines.push(`// bind:files=@${commentText(bVarRaw)}`);
    lines.push(`{`);
    lines.push(`  const ${bElemId} = ${elemExpr};`);
    lines.push(`  if (${bElemId}) {`);
    lines.push(`    ${bElemId}.addEventListener("change", (event) => ${writeExpr("event.target.files")});`);
    lines.push(`    ${wrapEffect(`_scrml_effect(() => { /* files are read-only from DOM — effect tracks @${commentText(bVarRaw)} */ ${readExpr}; })`)};`);
    _emitTouchedListenerLines(lines, bVarRaw, bElemId, "change", encodingCtx);
    lines.push(`  }`);
    lines.push(`}`);
  } else if (bAttr.name === "bind:group") {
    lines.push(`// bind:group=@${commentText(bVarRaw)}`);
    lines.push(`{`);
    lines.push(`  const ${bElemId} = ${elemExpr};`);
    lines.push(`  if (${bElemId}) {`);
    lines.push(`    ${bElemId}.checked = (${readExpr} === ${bElemId}.value);`);
    lines.push(`    ${bElemId}.addEventListener("change", (event) => ${writeExpr("event.target.value")});`);
    lines.push(`    ${wrapEffect(`_scrml_effect(() => { ${bElemId}.checked = (${readExpr} === ${bElemId}.value); })`)};`);
    _emitTouchedListenerLines(lines, bVarRaw, bElemId, "change", encodingCtx);
    lines.push(`  }`);
    lines.push(`}`);
  }
  return lines;
}

export function emitBindings(ctx: CompileContext): string[] {
  const { fileAST, encodingCtx } = ctx;
  const lines: string[] = [];
  // §53.7.2: Build map of reactive variable name → typeAnnotation for predicate checking.
  const reactiveTypeMap = buildReactiveTypeMap(fileAST);
  // ss20 g-compound-bind: compound-parent + backing-leaf sets so a dotted
  // `bind:value=@form.field` writes the field's SOURCE cell, not a no-op
  // `_scrml_deep_set` on the derived parent. Computed once per file.
  const { leafKeys: compoundLeafKeys, parentNames: compoundParentNames } =
    collectCompoundLeafTargets(fileAST as Record<string, unknown>);
  // g-request-is-some-in-value-bool-class-attr — request ids for this file, so a
  // `class:x=<#r>.data is some` directive expr routes the ref to
  // `_scrml_request_<r>` (mirrors emit-html's `requestIdsForBindings`).
  // FOLLOW-ON (efficiency): `collectRequestIds(fileAST)` is a per-file AST walk
  // already recomputed independently across emit-bindings / emit-html / emit-
  // event-wiring / emit-match / emit-reactive-wiring (this is the established
  // per-module convention). Memoizing it once on `CompileContext` would remove
  // the redundancy but requires migrating every one of those callsites + the
  // context constructor — a broader refactor than this fix, deferred rather than
  // destabilize the fix for a micro-optimization over a single cheap file walk.
  const requestIds: Set<string> = fileAST ? collectRequestIds(fileAST) : new Set<string>();
  // §59.6 / §59.12 / §59.8 (S494) — the file's value-native MAP / SET / ordered-map
  // cell names, so a `class:` directive predicate's `@m[k]` read (and a
  // `@m.<method>` / `@s.add` call in it) lowers through the `_scrml_map_*`
  // runtime instead of a raw property read on the map object. Same per-file
  // collector convention as `requestIds` directly above.
  const bindingsMapVarNames: Set<string> = fileAST ? collectMapVarNames(fileAST) : new Set<string>();
  const bindingsSetVarNames: Set<string> = fileAST ? collectSetVarNames(fileAST) : new Set<string>();
  const bindingsOrderedMapVarNames: Set<string> = fileAST ? collectOrderedMapVarNames(fileAST) : new Set<string>();

  // -------------------------------------------------------------------------
  // Step 2.5: Generate ref= attribute wiring (DOM element references)
  // -------------------------------------------------------------------------
  const allMarkupNodes = ctx.analysis?.markupNodes ?? collectMarkupNodes(getNodes(fileAST));
  const refMarkupNodes = allMarkupNodes;
  for (const mkNode of refMarkupNodes as ASTNode[]) {
    const nodeAttrs = (mkNode.attributes ?? mkNode.attrs ?? []) as Attr[];
    for (const rAttr of nodeAttrs) {
      if (!rAttr || rAttr.name !== "ref") continue;
      if (rAttr.value && rAttr.value.kind === "variable-ref") {
        const refVarName = (rAttr.value.name ?? "").replace(/^@/, "");
        const encodedRefName = encodingCtx ? encodingCtx.encode(refVarName) : refVarName;
        const refElemId = genVar(`ref_elem_${(mkNode.tag as string) ?? "el"}`);
        // GUARDED, and it must stay guarded. `emitBindings`' output is a
        // root-scoped `_scrml_bind_rewire(root)` that is re-invoked with a
        // freshly-mounted `if=` subtree as its scope (§17.1). Every OTHER ref= on
        // the page fails to resolve in that scope, so an unguarded
        // `_scrml_reactive_set(name, querySelector(...))` would store `null` over
        // a perfectly good element on every mount anywhere in the file — and when
        // the predicate is true at boot the mount runs inside
        // `_scrml_nav_rewire(document)` during `_scrml_boot`, so the ref would be
        // absent before first paint. Same `if (el)` shape as every other block here.
        lines.push(`// ref=@${commentText(refVarName)}`);
        lines.push(`{`);
        lines.push(`  const ${refElemId} = (_scrml_root || _scrml_g.document).querySelector('[data-scrml-ref="${refVarName}"]');`);
        lines.push(`  if (${refElemId}) {`);
        lines.push(`    _scrml_reactive_set(${JSON.stringify(encodedRefName)}, ${refElemId});`);
        // A ref= INSIDE an if= subtree must not outlive the subtree: after unmount
        // the node is detached, and an adopter writing through a stale ref mutates
        // a node that is not in the document. Reset to absence (§42.9 `not` → null)
        // when THIS mount's scope tears down, and only if the cell still holds THIS
        // element (a remount that already replaced it must win). `_scrml_mount_track`
        // is a no-op outside a mount, so a top-level ref= registers nothing and
        // persists exactly as before.
        lines.push(`    _scrml_mount_track(function() { if (_scrml_reactive_get(${JSON.stringify(encodedRefName)}) === ${refElemId}) _scrml_reactive_set(${JSON.stringify(encodedRefName)}, null); });`);
        lines.push(`  }`);
        lines.push(`}`);
        lines.push("");
      }
    }
  }

  // -------------------------------------------------------------------------
  // Build enum var map once for this file — used to coerce bind:value on
  // <select> elements when the bound @var is an enum type (§14.4.1 / §5.4).
  // -------------------------------------------------------------------------
  const enumVarMap = buildEnumVarMap(fileAST);

  // -------------------------------------------------------------------------
  // Step 3: Generate bind: directive wiring and class: directives
  // -------------------------------------------------------------------------
  const bindMarkupNodes = allMarkupNodes;
  for (const mkNode of bindMarkupNodes as ASTNode[]) {
    const nodeAttrs = (mkNode.attributes ?? mkNode.attrs ?? []) as Attr[];
    for (const bAttr of nodeAttrs) {
      if (!bAttr || !bAttr.name) continue;

      // bind: directives — two-way binding
      if (bAttr.name.startsWith("bind:") && bAttr.value && bAttr.value.kind === "variable-ref") {
        // Family-A convergence (HALF 1): the per-flavour bind:* lowering lives in
        // the root-agnostic `emitBindDirectiveBody` helper so the file-scope path
        // (here) and the per-arm wire fn (emit-variant-guard.ts) share it. DEFAULT
        // options (document.querySelector acquire + bare file-scope `_scrml_effect`)
        // reproduce the pre-extraction emission byte-for-byte.
        for (const _bindLine of emitBindDirectiveBody(bAttr, mkNode, {
          acquire: (sel) => `(_scrml_root || _scrml_g.document).querySelector('${sel}')`,
          // §17.1 — the whole emitBindings output is a root-scoped
          // `_scrml_bind_rewire(root)` re-invoked when an `if=` subtree mounts, so
          // the effect it creates must be owned by that mount's scope. Outside a
          // mount `_scrml_mount_track` is the identity, so the boot emission is
          // behaviourally unchanged.
          wrapEffect: (effectCall) => `_scrml_mount_track(${effectCall})`,
          enumVarMap,
          reactiveTypeMap,
          encodingCtx,
          compoundLeafKeys,
          compoundParentNames,
        })) {
          lines.push(_bindLine);
        }
        lines.push("");
      }

      // class: directives — conditional class toggling
      // Supports four RHS forms per §5.5.2 (widened from @variable-only):
      //   1. variable-ref @var:   class:active=@isActive (simple reactive variable)
      //   2. variable-ref obj.p:  class:done=todo.completed (property access; subscribes to root key)
      //   3. expr:                class:active=(@tool === "select") (parenthesized boolean expression)
      //   4. call-ref:            class:active=isComplete() (function call)
      if (bAttr.name.startsWith("class:") && bAttr.value && (
        bAttr.value.kind === "variable-ref" ||
        bAttr.value.kind === "expr" ||
        bAttr.value.kind === "call-ref"
      )) {
        const cClassName = bAttr.name.slice(6); // strip "class:"
        const cElemId = genVar(`class_elem_${(mkNode.tag as string) ?? "el"}`);
        const classDataAttr = `data-scrml-${bAttr.name.replace(":", "-")}`;
        const classSelector = bAttr._bindId
          ? `[${classDataAttr}="${bAttr._bindId}"]`
          : `[${classDataAttr}]`;

        if (bAttr.value.kind === "variable-ref") {
          const rawName = (bAttr.value.name ?? "") as string;
          const isReactive = rawName.startsWith("@");

          if (isReactive) {
            // §5.5.2 form 1: class:active=@isActive — reactive variable
            const cVarName = rawName.replace(/^@/, "");
            lines.push(`// class:${commentText(cClassName)}=@${commentText(cVarName)}`);
            lines.push(`{`);
            lines.push(`  const ${cElemId} = (_scrml_root || _scrml_g.document).querySelector('${classSelector}');`);
            lines.push(`  if (${cElemId}) {`);
            lines.push(`    if (_scrml_reactive_get(${JSON.stringify(cVarName)})) { ${cElemId}.classList.add(${JSON.stringify(cClassName)}); }`);
            lines.push(`    _scrml_mount_track(_scrml_effect(() => { ${cElemId}.classList.toggle(${JSON.stringify(cClassName)}, !!_scrml_reactive_get(${JSON.stringify(cVarName)})); }));`);
            lines.push(`  }`);
            lines.push(`}`);
          } else {
            // §5.5.2 form 2: class:done=todo.completed — property access on a reactive root
            // The tokenizer reads dotted paths as a single ATTR_IDENT, e.g. "todo.completed".
            // Subscribe to the root reactive key; project the path on each update.
            const dotIndex = rawName.indexOf(".");
            const rootKey = dotIndex !== -1 ? rawName.slice(0, dotIndex) : rawName;
            const pathStr = dotIndex !== -1 ? rawName.slice(dotIndex) : ""; // e.g. ".completed"
            const readExpr = pathStr
              ? `_scrml_reactive_get(${JSON.stringify(rootKey)})${pathStr}`
              : `_scrml_reactive_get(${JSON.stringify(rootKey)})`;
            lines.push(`// class:${commentText(cClassName)}=${commentText(rawName)}`);
            lines.push(`{`);
            lines.push(`  const ${cElemId} = (_scrml_root || _scrml_g.document).querySelector('${classSelector}');`);
            lines.push(`  if (${cElemId}) {`);
            lines.push(`    if (${readExpr}) { ${cElemId}.classList.add(${JSON.stringify(cClassName)}); }`);
            lines.push(`    _scrml_mount_track(_scrml_effect(() => { ${cElemId}.classList.toggle(${JSON.stringify(cClassName)}, !!(${readExpr})); }));`);
            lines.push(`  }`);
            lines.push(`}`);
          }
        } else if (bAttr.value.kind === "expr") {
          // §5.5.2 form 3: class:active=(@tool === "select")
          // Lower the directive expression the SAME way `if=` / `${}` do —
          // through the variant-aware ExprNode emitter (`emitExprField`), NOT
          // the raw-string `rewriteReactiveRefs` shortcut. The shortcut only
          // rewrites `@var` → `_scrml_reactive_get("var")` and leaves variant
          // literals (`.Home`, `Step::Info`) + `==`/`!=` RAW, which emits
          // invalid JS for `class:active=(@view == .Home)` (the gate's
          // E-CODEGEN-INVALID-LOGIC). `emitExprField` lowers `.Variant` to its
          // string tag and `==`/`!=` to `_scrml_structural_eq(...)`, matching
          // the `if=` markup path (emit-event-wiring.ts:804). Parse failures
          // fall back to the prior raw-string rewrite (regression-preserving).
          //
          // Delegate the expr lowering to the shared `lowerClassDirectiveCondition`
          // (the SAME helper the match-arm class: path uses) so the parse →
          // reparseRequestRefEscapeHatch(requestIds) → emitExprField sequence —
          // including the g-request-is-some-in-value-bool-class-attr routing of a
          // `class:x=<#req>.data is some` ref to `_scrml_request_<req>` — lives in
          // ONE place and the two paths cannot drift.
          const rawExpr = (bAttr.value.raw ?? "") as string;
          const _loweredDir = lowerClassDirectiveCondition(bAttr.value as AttrValue, {
            derivedNames: ctx.derivedNames,
            synthCellKeys: ctx.synthCellKeys,
            requestIds,
            // §59.6 / §59.12 (S494) — map / set cell names, so a bracket read in
            // the directive's predicate lowers to `_scrml_map_get`.
            mapVarNames: bindingsMapVarNames,
            setVarNames: bindingsSetVarNames,
            orderedMapVarNames: bindingsOrderedMapVarNames,
          });
          const rewrittenExpr = (_loweredDir ? _loweredDir.jsExpr : "") as string;
          const exprRefs = (_loweredDir ? _loweredDir.refs : []) as string[];
          lines.push(`// class:${commentText(cClassName)}=${commentText(rawExpr)}`);
          lines.push(`{`);
          lines.push(`  const ${cElemId} = (_scrml_root || _scrml_g.document).querySelector('${classSelector}');`);
          lines.push(`  if (${cElemId}) {`);
          lines.push(`    if (${rewrittenExpr}) { ${cElemId}.classList.add(${JSON.stringify(cClassName)}); }`);
          // Auto-tracking effect handles all reactive dependencies automatically
          if (exprRefs.length > 0) {
            lines.push(`    _scrml_mount_track(_scrml_effect(() => { ${cElemId}.classList.toggle(${JSON.stringify(cClassName)}, !!(${rewrittenExpr})); }));`);
          } else {
            lines.push(`    // No reactive refs — class toggled once at mount based on initial expression value`);
          }
          lines.push(`  }`);
          lines.push(`}`);
        } else if (bAttr.value.kind === "call-ref") {
          // §5.5.2 form 4: class:active=isComplete() — function call
          // Serialize the call to a JS expression string. Scan args for @var reactive deps.
          const fnName = (bAttr.value.name ?? "") as string;
          const fnArgs = (bAttr.value.args ?? []) as string[];
          const rawArgs = fnArgs.join(", ");
          const callExpr = rawArgs ? `${fnName}(${rawArgs})` : `${fnName}()`;
          // Rewrite any @var references in the call args to _scrml_reactive_get() calls
          // S470 (review F1 audit) — a call-ref is emitted as code: lower a `.variant` value read in its args.
          // §59 (S495) — and its map / set CELL access. An UNPARENTHESIZED map-method
          // directive (`class:flag=@m.has(k)`) arrives HERE as a call-ref, not as the
          // Form-3 expr above, so it never met emit-expr's method lowering: it emitted a
          // RAW `_scrml_reactive_get("m").has(k)` that throws at wire time, while the
          // PARENTHESIZED spelling `class:flag=(@m.has(k))` took Form 3 and lowered
          // correctly — two spellings of one directive disagreeing.
          // Gap: g-impl1-map-method-raw-call-in-text-path-s494.
          const rewrittenCall = lowerMapCellBracketReads(
            rewriteVariantTagReads(rewriteReactiveRefs(callExpr) as string),
            bindingsMapVarNames,
            bindingsSetVarNames,
          );
          // Collect reactive dep names from raw args (before rewrite)
          const callRefs: string[] = [];
          const refRe = /@([A-Za-z_$][A-Za-z0-9_$]*)/g;
          let refMatch: RegExpExecArray | null;
          while ((refMatch = refRe.exec(rawArgs)) !== null) {
            if (!callRefs.includes(refMatch[1])) callRefs.push(refMatch[1]);
          }
          lines.push(`// class:${commentText(cClassName)}=${commentText(callExpr)}`);
          lines.push(`{`);
          lines.push(`  const ${cElemId} = (_scrml_root || _scrml_g.document).querySelector('${classSelector}');`);
          lines.push(`  if (${cElemId}) {`);
          lines.push(`    if (${rewrittenCall}) { ${cElemId}.classList.add(${JSON.stringify(cClassName)}); }`);
          if (callRefs.length > 0) {
            lines.push(`    _scrml_mount_track(_scrml_effect(() => { ${cElemId}.classList.toggle(${JSON.stringify(cClassName)}, !!(${rewrittenCall})); }));`);
          } else {
            lines.push(`    // No reactive refs in call args — class toggled once at mount`);
          }
          lines.push(`  }`);
          lines.push(`}`);
        }
        lines.push("");
      }

      // template-attr: dynamic attribute from template literal interpolation
      // Detected by _tplId marker set on the attr by emit-html.js.
      // Example: class="item-${@status}" → setAttribute("class", `item-${...}`)
      if (
        bAttr.value &&
        bAttr.value.kind === "string-literal" &&
        bAttr._tplId
      ) {
        const attrName = bAttr.name;
        const rawValue = (bAttr.value.value ?? "") as string;
        const tplSelector = `[data-scrml-attr-tpl-${attrName}="${bAttr._tplId}"]`;
        const tplElemId = genVar(`tpl_elem_${(mkNode.tag as string) ?? "el"}`);

        // Rewrite the template literal value: @var → _scrml_reactive_get("var")
        const { jsExpr, reactiveVars } = rewriteTemplateAttrValue(rawValue) as {
          jsExpr: string;
          reactiveVars: Set<string>;
        };

        // i174 — `value` on a form control (<input>/<textarea>/<select>) is the
        // `.value` PROPERTY, not the `value` attribute (SPEC §5.5.4). The
        // template-string form `value="${@cell}"` lands here, and emitting
        // setAttribute writes only the DEFAULT value: once the user types, the
        // property diverges and a reactive `@cell = ""` never clears the field.
        // Write the live property instead, guarded by an inequality test so a
        // re-assignment of the identical string cannot reset the caret
        // mid-typing (matches emitValueAttrApply, the paren `value=(expr)` path).
        const mkTag = String((mkNode.tag as string) ?? "").toLowerCase();
        // Axiom ① (§5.5.4): the `.value` property has at most one WHOLESALE
        // owner. `bind:value` is the sanctioned two-way owner, so take the
        // property path ONLY when `value=` is the SOLE `.value` writer. When a
        // `bind:value` is also present we fall through to the unchanged
        // setAttribute (the pre-i174 behavior for that combo) rather than emit a
        // second, competing `.value` writer — the property fix must never
        // introduce a same-surface conflict it would otherwise catch.
        const hasBindValue = nodeAttrs.some(
          (a) => a && (a.name === "bind:value" || a.name === "bind:valueAsNumber"),
        );
        const isFormControlValue =
          attrName === "value" && FORM_VALUE_ELEMENTS.has(mkTag) && !hasBindValue;

        lines.push(`// template-attr ${commentText(attrName)}="${commentText(rawValue)}"`);
        lines.push(`{`);
        lines.push(`  const ${tplElemId} = (_scrml_root || _scrml_g.document).querySelector('${tplSelector}');`);
        lines.push(`  if (${tplElemId}) {`);
        if (isFormControlValue) {
          const vVar = genVar("tpl_val");
          lines.push(`    { const ${vVar} = ${jsExpr}; if (${tplElemId}.value !== ${vVar}) ${tplElemId}.value = ${vVar}; }`);
          // Auto-tracking effect handles all reactive dependencies automatically
          if (reactiveVars.size > 0) {
            lines.push(`    _scrml_mount_track(_scrml_effect(() => { const ${vVar} = ${jsExpr}; if (${tplElemId}.value !== ${vVar}) ${tplElemId}.value = ${vVar}; }));`);
          }
        } else {
          // §5.2 rule 3 (S457) — a URL attribute whose literal prefix commits to no scheme
          // (`href="${@u}"`): the data supplies the scheme, so the write goes through the
          // runtime guard. A literal relative path / safe scheme stays byte-identical.
          // S457 — an SVG animation value (`<set attributeName="href" to="${@u}">`) is a
          // write of the animated URL attribute: guarded, with that attribute as the target.
          const valueJs = quotedUrlAttrNeedsGuard(mkTag, attrName, rawValue, nodeAttrs)
            ? wrapUrlGuard(tplElemId, attrName, jsExpr, urlGuardTarget(mkTag, attrName, nodeAttrs))
            : jsExpr;
          // §5.2 (S479 carve-out 2) — a CSS-url attribute (`fill="${@c}"`) or a `<link>`'s `href`:
          // the guarded setter (a refused value REMOVES the attribute). Otherwise unchanged.
          const writeGuard = dataAttrWriteGuard(mkTag, attrName, nodeAttrs);
          const write = writeGuard !== null
            ? `${guardedAttrWrite(tplElemId, attrName, jsExpr, writeGuard)};`
            : `${tplElemId}.setAttribute(${JSON.stringify(attrName)}, ${valueJs});`;
          lines.push(`    ${write}`);
          // Auto-tracking effect handles all reactive dependencies automatically
          if (reactiveVars.size > 0) {
            lines.push(`    _scrml_mount_track(_scrml_effect(() => { ${write} }));`);
          }
        }
        lines.push(`  }`);
        lines.push(`}`);
        lines.push("");
      }
    }
  }

  // -------------------------------------------------------------------------
  // A1c C4 — render-by-tag bind dispatch (SPEC §5.4.1, L17, Wave 1 closer).
  //
  // C3 stamped a `data-scrml-render-by-tag="<placeholderId>"` attribute on
  // each rendered element when expanding a Shape 2 bindable cell at a
  // `<cellName/>` use site, and recorded a LogicBinding with
  // `kind === "render-by-tag"` carrying the cellName, renderSpecTag, and
  // renderSpecAttrs. C4 walks those bindings and emits the bind:* wiring
  // dispatched by render-spec element type per §5.4.1's table.
  //
  // Reuse: enumVarMap (built above) covers <select>+enum coercion;
  // reactiveTypeMap covers §53.7.2 predicate-gated writes for refinement-
  // typed cells; the wiring shapes mirror the source-level bind:* dispatch
  // above (lines ~269-362) — same `_scrml_reactive_get` / `_scrml_reactive_set`
  // / `_scrml_effect` runtime API.
  //
  // Multi-render correctness (L16): if a cell appears at multiple use sites,
  // C3 records ONE binding per site (each with its own placeholderId). Each
  // binding emits its own JS block; both DOM elements update reactively when
  // the underlying cell is written.
  // -------------------------------------------------------------------------
  const renderByTagBindings = ((ctx as any).registry?.logicBindings ?? [])
    .filter((b: any) => b && b.kind === "render-by-tag");

  for (const binding of renderByTagBindings as any[]) {
    const cellName: string = binding.cellName ?? "";
    const placeholderId: string = binding.placeholderId ?? "";
    const renderSpecTag: string = binding.renderSpecTag ?? "";
    const renderSpecAttrs: any[] = binding.renderSpecAttrs ?? [];
    if (!cellName || !placeholderId || !renderSpecTag) continue;

    const dispatch = dispatchByRenderSpec(renderSpecTag, renderSpecAttrs);
    const selector = `[data-scrml-render-by-tag="${placeholderId}"]`;
    const elemId = genVar(`render_by_tag_elem_${renderSpecTag}`);

    const readExpr = `_scrml_reactive_get(${JSON.stringify(cellName)})`;
    const writeExpr = (val: string): string =>
      `_scrml_reactive_set(${JSON.stringify(cellName)}, ${val})`;

    // §53.7.2 predicate gating — only meaningful for bind:value writes (the
    // checked/files/group flavours produce DOM-typed values that don't carry
    // refinement constraints in v0.next). Mirrors the source-level path.
    const typeAnnotation = reactiveTypeMap.get(cellName);
    const predInfo = typeAnnotation ? cellRefinement(reactiveTypeMap, cellName) : null;

    // §5.4 / §14.4.1 enum coercion for <select> + enum-typed cell.
    const enumTypeName = renderSpecTag === "select" ? enumVarMap.get(cellName) : undefined;

    // Build the write-back expression per dispatch flavour.
    let writeValueExpr: string;
    switch (dispatch.flavour) {
      case "value":
        if (enumTypeName) {
          writeValueExpr = `(${enumTypeName}_toEnum[event.target.value] ?? event.target.value)`;
        } else if (dispatch.isNumeric || (predInfo && (judgeBaseType(predInfo.judge) === "number" || judgeBaseType(predInfo.judge) === "integer"))) {
          writeValueExpr = "_scrml_g.Number(event.target.value)";
        } else {
          writeValueExpr = "event.target.value";
        }
        break;
      case "checked":
        writeValueExpr = "event.target.checked";
        break;
      case "files":
        writeValueExpr = "event.target.files";
        break;
      case "group":
        writeValueExpr = "event.target.value";
        break;
    }

    lines.push(
      `// render-by-tag bind:${commentText(dispatch.flavour)}=@${commentText(cellName)} (cell=${commentText(cellName)}, tag=${commentText(renderSpecTag)})`,
    );
    lines.push(`{`);
    lines.push(`  const ${elemId} = (_scrml_root || _scrml_g.document).querySelector('${selector}');`);
    lines.push(`  if (${elemId}) {`);

    // Initial DOM read — synchronise the rendered element with the cell's
    // current value at mount time. Files have no programmatic write path
    // (DOM-readonly), so we skip the initial DOM-write but keep the
    // tracking effect (per source-level bind:files convention).
    if (dispatch.flavour === "value") {
      lines.push(`    ${elemId}.value = ${readExpr};`);
    } else if (dispatch.flavour === "checked") {
      lines.push(`    ${elemId}.checked = ${readExpr};`);
    } else if (dispatch.flavour === "group") {
      lines.push(`    ${elemId}.checked = (${readExpr} === ${elemId}.value);`);
    }

    // Event listener — write back to the cell. Predicate-gate when the
    // cell is refinement-typed (§53.7.2; only for bind:value).
    if (predInfo && dispatch.flavour === "value") {
      lines.push(
        `    ${elemId}.addEventListener(${JSON.stringify(dispatch.inputEvent)}, (event) => {`,
      );
      lines.push(`      // §53.7.2 runtime predicate check before reactive assignment`);
      lines.push(`      const _scrml_bv = ${writeValueExpr};`);
      lines.push(`      if (${judgeTypeExpr(predInfo.judge, "_scrml_bv")}) { ${writeExpr("_scrml_bv")}; }`);
      lines.push(`    });`);
    } else {
      lines.push(
        `    ${elemId}.addEventListener(${JSON.stringify(dispatch.inputEvent)}, (event) => ${writeExpr(writeValueExpr)});`,
      );
    }

    // Reactive effect — keep the DOM element in sync when the cell is
    // written from anywhere (including programmatic writes from logic).
    if (dispatch.flavour === "value") {
      lines.push(`    _scrml_mount_track(_scrml_effect(() => { ${elemId}.value = ${readExpr}; }));`);
    } else if (dispatch.flavour === "checked") {
      lines.push(`    _scrml_mount_track(_scrml_effect(() => { ${elemId}.checked = ${readExpr}; }));`);
    } else if (dispatch.flavour === "group") {
      lines.push(
        `    _scrml_mount_track(_scrml_effect(() => { ${elemId}.checked = (${readExpr} === ${elemId}.value); }));`,
      );
    } else if (dispatch.flavour === "files") {
      lines.push(
        `    _scrml_mount_track(_scrml_effect(() => { /* files are read-only from DOM — effect tracks @${commentText(cellName)} */ ${readExpr}; }));`,
      );
    }

    // C8: per-field touched event wiring (§55.7). Only fires for compound-
    // child paths (cellName contains a dot). Top-level cells have no
    // per-field surface per §55.5 L11 Edge A.
    _emitTouchedListenerLines(lines, cellName, elemId, dispatch.inputEvent, encodingCtx);

    lines.push(`  }`);
    lines.push(`}`);
    lines.push("");
  }

  return lines;
}
