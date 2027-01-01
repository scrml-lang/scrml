// map-bracket-read-lowering.ts
// ---------------------------------------------------------------------------
// §59.6 — map bracket-READ lowering for the TEXT rewrite paths.
//
// SPEC.md:3638, §59.6: "Map reads ARE bracket-native (`@m[k]` → `V | not`,
// §59.6)." The STRUCTURED emitter already honours that: `emit-expr.ts emitIndex`
// sees an `index` ExprNode whose chain root is a known value-native map cell and
// emits `_scrml_map_get(<receiver>, <key>)` (a key-MISS yields `not`, so the read
// composes with `given` / `is some` / `is not`).
//
// The STRING pipeline holds no ExprNode. Its `@`-ref rewrite turns `@m` into
// `_scrml_reactive_get("m")` and leaves the `[k]` verbatim, so a map cell's
// bracket read became a RAW property read on the runtime map's internal
// representation — ALWAYS `undefined`, so a PRESENT key read as absent. Exit 0,
// no diagnostic: the fail-open shape of
// `g-impl1-map-bracket-read-raw-outside-functions-s491`.
//
// Every text path that reaches here is one of:
//   - `emit-expr.ts emitExprField`'s raw-string fallback (a `when … changes`
//     body statement / a block event-handler body statement that is not a bare
//     `@cell = expr` — a `const` declaration, an `if (…) {…}`),
//   - `emit-expr.ts emitEscapeHatch` (an arrow event-handler body),
//   - `emit-each.ts rewriteAtCellAccess` (an `<each>` row `if=` / row text).
//
// ⚑ PARSE, DON'T SCAN. The input here is already JS-shaped (this runs as the
// LAST client pass, after every scrml form is lowered — the same position and
// the same reason as `rewriteVariantTagReads`), so acorn's tree is available and
// is the only honest way to tell a READ from a WRITE TARGET. A text scan cannot:
// `[xs[0], xs[1]] = [xs[1], xs[0]]`, `(o["a"]) = 3` and `for (o["a"] of xs)` are
// bracket TARGETS, not reads, and wrapping one is a new refusal / a broken emit.
// Text that does not parse is returned UNCHANGED (the pre-fix behaviour — never a
// new refusal).
//
// §59.7 is NOT this module's business: `@m[k] = v` on a map cell is refused at
// type-check (`type-system.ts`, `E-MAP-BRACKET-WRITE`), long before codegen. This
// module simply never wraps a target, so that refusal is untouched.
// ---------------------------------------------------------------------------

import { parseWhole } from "./string-equality-lowering.ts";

type AnyNode = { type: string; start: number; end: number; [k: string]: unknown };

/**
 * The receiver spellings a reactive cell read can carry at this point in the
 * pipeline. `_scrml_reactive_get` / `_scrml_derived_get` are what the `@`-ref
 * rewrite emits; the `_scrml_cs_*` pair is the chunk cell-scope rename of the
 * same two (accepted so the lowering is position-independent if a caller runs
 * it after that rename).
 */
const CELL_GETTERS: ReadonlySet<string> = new Set([
  "_scrml_reactive_get",
  "_scrml_derived_get",
  "_scrml_cs_reactive_get",
  "_scrml_cs_derived_get",
]);

/** Cheap pre-filter text: a run that cannot contain a cell read needs no parse. */
const GETTER_HINT = /_scrml_(?:cs_)?(?:reactive|derived)_get\s*\(/;

/**
 * Resolve the bare cell name at the root of a computed-member chain, or null.
 *
 * The ESTree twin of `emit-expr.ts mapIndexRootName`: descend through nested
 * computed members so `@outer["a"]["b"]` (here
 * `_scrml_reactive_get("outer")["a"]["b"]`) reports `outer`, then require the
 * root to be a cell-getter call with a string-literal key.
 */
function cellChainRootName(node: AnyNode): string | null {
  let cursor: AnyNode = node;
  while (cursor.type === "MemberExpression" && cursor.computed === true) {
    cursor = cursor.object as AnyNode;
  }
  if (cursor.type !== "CallExpression") return null;
  const callee = cursor.callee as AnyNode | undefined;
  if (!callee || callee.type !== "Identifier" || typeof callee.name !== "string") return null;
  if (!CELL_GETTERS.has(callee.name as string)) return null;
  const args = cursor.arguments as AnyNode[] | undefined;
  if (!Array.isArray(args) || args.length === 0) return null;
  const key = args[0];
  if (!key || key.type !== "Literal" || typeof key.value !== "string") return null;
  return key.value as string;
}

/**
 * Mark every node on an assignment / binding TARGET spine, so the read lowering
 * can skip it. Descends patterns and the `object` side of a member chain; it does
 * NOT descend into a computed `property`, because a key expression inside a
 * target (`o[@m["k"]] = v`) is a genuine READ.
 */
function markTargetSpine(node: AnyNode | null | undefined, marked: Set<AnyNode>): void {
  if (!node || typeof node !== "object" || typeof node.type !== "string") return;
  switch (node.type) {
    case "MemberExpression":
      marked.add(node);
      markTargetSpine(node.object as AnyNode, marked);
      return;
    // `[a, b] = …` parses its LHS as an ArrayPattern in a declaration and may
    // parse as an ArrayExpression in a plain assignment, depending on position;
    // both spellings are handled. Same for the object forms.
    case "ArrayPattern":
    case "ArrayExpression":
      for (const el of (node.elements as (AnyNode | null)[]) ?? []) markTargetSpine(el, marked);
      return;
    case "ObjectPattern":
    case "ObjectExpression":
      for (const p of (node.properties as AnyNode[]) ?? []) {
        if (!p) continue;
        if (p.type === "RestElement" || p.type === "SpreadElement") markTargetSpine(p.argument as AnyNode, marked);
        else markTargetSpine(p.value as AnyNode, marked);
      }
      return;
    // `[a = 1] = xs` — the DEFAULT (`right`) is a read; only `left` is a target.
    case "AssignmentPattern":
      markTargetSpine(node.left as AnyNode, marked);
      return;
    case "RestElement":
    case "SpreadElement":
      markTargetSpine(node.argument as AnyNode, marked);
      return;
    case "VariableDeclarator":
      markTargetSpine(node.id as AnyNode, marked);
      return;
    default:
      return;
  }
}

/** Walk every child node of an ESTree tree, in source order of discovery. */
function visitAll(root: AnyNode, fn: (n: AnyNode) => void): void {
  const seen = new Set<unknown>();
  const go = (n: unknown): void => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { for (const c of n) go(c); return; }
    if (seen.has(n)) return;
    const node = n as AnyNode;
    if (typeof node.type !== "string") return;
    seen.add(n);
    fn(node);
    for (const key of Object.keys(node)) {
      if (key === "start" || key === "end" || key === "loc" || key === "range" || key === "parent") continue;
      const v = (node as Record<string, unknown>)[key];
      if (v && typeof v === "object") go(v);
    }
  };
  go(root);
}

/**
 * Lower every value-native map CELL bracket READ in already-JS-shaped `code` to
 * `_scrml_map_get(<receiver>, <key>)`, byte-for-byte preserving everything else.
 *
 * `mapCellNames` holds the BARE names (no `@`) of the file's value-native map
 * cells — `reactive-deps.ts collectMapVarNames` (a set cell IS a map cell and is
 * in that same set, §59.12). A receiver whose name is not in the set is left
 * alone, which is what keeps an ordinary array / object index (`@rows[0]`,
 * `@cfg["theme"]`) untouched.
 *
 * Returns `code` unchanged when: the set is empty, the text holds no cell read,
 * the text does not parse, or no candidate node was found.
 */
export function lowerMapCellBracketReads(code: string, mapCellNames: ReadonlySet<string> | null | undefined): string {
  if (!code || typeof code !== "string") return code;
  if (!mapCellNames || mapCellNames.size === 0) return code;
  // Cheap pre-filters, not the decision: no `[` and no cell getter means there
  // is nothing a map bracket read could be hiding in (and nothing to parse).
  if (!code.includes("[") || !GETTER_HINT.test(code)) return code;

  const parsed = parseWhole(code);
  if (parsed === null) return code;
  const { root, src } = parsed;

  const marked = new Set<AnyNode>();
  visitAll(root, (n) => {
    switch (n.type) {
      case "AssignmentExpression":
        markTargetSpine(n.left as AnyNode, marked);
        return;
      case "UpdateExpression":
        markTargetSpine(n.argument as AnyNode, marked);
        return;
      case "UnaryExpression":
        if (n.operator === "delete") markTargetSpine(n.argument as AnyNode, marked);
        return;
      case "ForInStatement":
      case "ForOfStatement":
        markTargetSpine(n.left as AnyNode, marked);
        return;
      case "VariableDeclarator":
        markTargetSpine(n.id as AnyNode, marked);
        return;
      default:
        return;
    }
  });

  const candidates: AnyNode[] = [];
  visitAll(root, (n) => {
    if (n.type !== "MemberExpression" || n.computed !== true) return;
    // An OPTIONAL computed member (`m?.[k]`) sits in a ChainExpression whose
    // short-circuit would be lost by rewriting it to a call. Left as it is.
    if (n.optional === true) return;
    if (marked.has(n)) return;
    const rootName = cellChainRootName(n);
    if (rootName === null || !mapCellNames.has(rootName)) return;
    candidates.push(n);
  });
  if (candidates.length === 0) return code;

  // Outermost-first ordering, so `renderSpan` emits each candidate once and
  // recurses into the nested ones through the receiver span.
  candidates.sort((a, b) => a.start - b.start || b.end - a.end);

  const renderSpan = (from: number, to: number): string => {
    let out = "";
    let cursor = from;
    for (const n of candidates) {
      if (n.start < cursor || n.end > to) continue; // outside, or already inside a rendered one
      out += src.slice(cursor, n.start) + renderGet(n);
      cursor = n.end;
    }
    return out + src.slice(cursor, to);
  };
  const renderGet = (n: AnyNode): string => {
    const obj = n.object as AnyNode;
    const prop = n.property as AnyNode;
    // The `[` / `]` and any whitespace or comment between the operands is
    // DROPPED — the call's own `(`, `,` and `)` replace that punctuation. A
    // trailing `//` comment inside the brackets would otherwise swallow the
    // `, key)` that follows it.
    const receiver = renderSpan(obj.start, obj.end);
    const key = renderSpan(prop.start, prop.end);
    // A call binds tighter than every operator the member read could sit under,
    // and starts with an identifier — so it neither needs grouping parens nor
    // continues the previous line under ASI.
    return `_scrml_map_get(${receiver}, ${key})`;
  };

  return renderSpan(0, src.length);
}
