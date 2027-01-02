// map-bracket-read-lowering.ts
// ---------------------------------------------------------------------------
// §59 — value-native map / set CELL ACCESS lowering for the TEXT rewrite
// paths: the bracket READ (§59.6), the METHOD surface (§59.7/§59.8/§59.12) and
// the `.size` MEMBER (§59.6). (The file name predates the method + `.size`
// twin, which landed with `g-impl1-map-method-raw-call-in-text-path-s494`.)
//
// SPEC.md:3638, §59.6: "Map reads ARE bracket-native (`@m[k]` → `V | not`,
// §59.6)." The STRUCTURED emitter already honours that: `emit-expr.ts emitIndex`
// sees an `index` ExprNode whose chain root is a known value-native map cell and
// emits `_scrml_map_get(<receiver>, <key>)` (a key-MISS yields `not`, so the read
// composes with `given` / `is some` / `is not`).
//
// The STRING pipeline holds no ExprNode. Its `@`-ref rewrite turns `@m` into
// `_scrml_reactive_get("m")` and leaves everything after it verbatim, so every
// §59 access became a RAW operation on the runtime map's internal
// representation — which is a tagged PLAIN object with no methods on it. Three
// shapes, ALL at exit 0 with no diagnostic:
//
//   - `@m[k]` → a raw property read, ALWAYS `undefined`, so a PRESENT key read
//     as absent (`g-impl1-map-bracket-read-raw-outside-functions-s491`);
//   - `@m.has(k)` → a raw CALL that throws `.has is not a function`, which the
//     runtime's subscriber CATCHES and logs, so the statement silently fails to
//     complete and the write it guarded never happens;
//   - ⚡ `@m.size` → a raw MEMBER read, which does NOT throw: there is no call
//     to trip over, so `undefined > 0` is simply `false` and the body completes
//     with a PLAUSIBLE WRONG ANSWER — no console error at all. The worst of the
//     three, and the one an author cannot possibly notice
//     (`g-impl1-map-method-raw-call-in-text-path-s494`).
//
// The lowering each shape needs is NOT written here: `map-surface-lowering.ts`
// renders it, and the STRUCTURED emitter (`emit-expr.ts`) renders through the
// same functions. The two paths therefore cannot answer differently for the
// same source — which a copied template could not guarantee.
//
// Every text path that reaches here is one of:
//   - `emit-expr.ts emitExprField`'s raw-string fallback (a `when … changes`
//     body statement / a block event-handler body statement that is not a bare
//     `@cell = expr` — a `const` declaration, an `if (…) {…}`),
//   - `emit-expr.ts emitEscapeHatch` (an arrow event-handler body),
//   - `emit-each.ts rewriteAtCellAccess` (an `<each>` row `if=` / row text),
//   - `rewrite.ts rewriteTemplateAttrValue` (a quoted attribute TEMPLATE,
//     `title="n=${@m.size}"` — S495),
//   - `emit-bindings.ts` Form-4 call-ref (an UNPARENTHESIZED `class:` directive,
//     `class:flag=@m.has(k)` — S495; the parenthesized spelling goes structured).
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
// module simply never wraps a target, so that refusal is untouched. (That refusal
// does NOT reach a write nested inside a text statement — measured identical on
// base, filed as
// `g-impl1-map-bracket-write-nested-in-a-text-statement-unrefused-s495`. The
// target-spine marking below is what keeps THIS pass out of it either way.)
// ---------------------------------------------------------------------------

import { parseWhole } from "./string-equality-lowering.ts";
import {
  isMapSurfaceMethod,
  renderMapMethodCall,
  renderMapSizeRead,
  renderSetMethodCall,
  SET_NATIVE_METHODS,
} from "./map-surface-lowering.ts";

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
 * The ESTree twin of `emit-expr.ts mapCellBareName`: the bare cell name when
 * `node` IS a direct cell-getter call (`_scrml_reactive_get("m")`), else null.
 *
 * STRICTER than `cellChainRootName` on purpose, and the strictness is MEASURED,
 * not cautious. The structured emitter gates its `.size` / method lowering on
 * `mapCellBareName`, which requires the receiver to be a bare `@m` IDENT — so
 * `@nest["a"].has("b")` is NOT lowered there either: it emits
 * `_scrml_map_get(_scrml_reactive_get("nest"), "a").has("b")`, byte for byte what
 * this path emits (verified on both paths). An inner map is a VALUE type that no
 * name-set can see, so lowering it HERE would make the text path disagree with a
 * `function` body — the very defect this module exists to close. The nested
 * receiver is a separate, path-INDEPENDENT gap
 * (`g-impl1-map-method-on-non-ident-receiver-raw-both-paths-s495`), fixed where
 * the classifier lives, for both paths at once.
 */
function directCellGetterName(node: AnyNode | null | undefined): string | null {
  if (!node || node.type !== "CallExpression") return null;
  const callee = node.callee as AnyNode | undefined;
  if (!callee || callee.type !== "Identifier" || typeof callee.name !== "string") return null;
  if (!CELL_GETTERS.has(callee.name as string)) return null;
  const args = node.arguments as AnyNode[] | undefined;
  if (!Array.isArray(args) || args.length === 0) return null;
  const key = args[0];
  if (!key || key.type !== "Literal" || typeof key.value !== "string") return null;
  return key.value as string;
}

/**
 * One lowering site found in the tree. `node` is the span that gets REPLACED;
 * the kinds differ in which sub-spans are re-rendered inside the replacement.
 */
type Candidate =
  | { kind: "read"; node: AnyNode }
  | { kind: "size"; node: AnyNode }
  | { kind: "method"; node: AnyNode; method: string; isSet: boolean };

/**
 * Lower every value-native map / set CELL access in already-JS-shaped `code` to
 * its `_scrml_map_*` runtime helper, byte-for-byte preserving everything else:
 *
 *   - `@m[k]`        → `_scrml_map_get(m, k)`        (§59.6, bracket READ)
 *   - `@m.size`      → `_scrml_map_size(m)`          (§59.6, MEMBER)
 *   - `@m.has(k)`    → `_scrml_map_has(m, k)`        (§59.7/§59.8, the surface)
 *   - `@s.add(k)`    → `_scrml_map_insert(s, k, true)` (§59.12, set-native)
 *
 * `mapCellNames` holds the BARE names (no `@`) of the file's value-native map
 * cells — `reactive-deps.ts collectMapVarNames`. `setCellNames` holds the SET
 * cells, a strict SUBSET of that (a set IS a map, §59.12); it keys the set-NATIVE
 * vocabulary only, and may be null/empty (the file then has no set cell, and the
 * set spellings lower as ordinary unknown methods — exactly as in a `function`
 * body with no set names threaded). A receiver whose name is in NEITHER set is
 * left alone, which is what keeps an ordinary array / object access untouched:
 * `@rows.keys()` on an array cell stays the real JS array iterator.
 *
 * Returns `code` unchanged when: the map set is empty, the text holds no cell
 * read, the text does not parse, or no candidate node was found.
 */
export function lowerMapCellBracketReads(
  code: string,
  mapCellNames: ReadonlySet<string> | null | undefined,
  setCellNames?: ReadonlySet<string> | null,
): string {
  if (!code || typeof code !== "string") return code;
  if (!mapCellNames || mapCellNames.size === 0) return code;
  // Cheap pre-filters, not the decision: a cell getter is needed for ANY
  // candidate, and then a `[` (a bracket read) or a `.` (a method / `.size`)
  // for there to be an access on it at all. The getter spelling itself carries
  // no `.`, so the second filter is real.
  if (!GETTER_HINT.test(code)) return code;
  if (!code.includes("[") && !code.includes(".")) return code;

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

  /** The method name of a `<member>(...)` call whose receiver is a known cell. */
  const methodCandidate = (n: AnyNode): Candidate | null => {
    if (n.type !== "CallExpression") return null;
    const callee = n.callee as AnyNode | undefined;
    if (!callee || callee.type !== "MemberExpression") return null;
    // An OPTIONAL call / member (`m?.has(k)`) keeps its short-circuit only as a
    // ChainExpression; rewriting it to a plain call would lose that. Left alone.
    if (callee.computed === true || callee.optional === true || n.optional === true) return null;
    const prop = callee.property as AnyNode | undefined;
    if (!prop || prop.type !== "Identifier" || typeof prop.name !== "string") return null;
    const method = prop.name as string;
    const cell = directCellGetterName(callee.object as AnyNode);
    if (cell === null) return null;
    // §59.12 — the set-NATIVE vocabulary wins for a SET cell, exactly as in
    // `emit-expr.ts emitCall` (the set block runs BEFORE the map block there).
    // The SHARED surface (`.has` / `.remove` / …) is not set-native and falls
    // through to the map table, which lowers it identically.
    if (setCellNames && setCellNames.has(cell) && SET_NATIVE_METHODS.has(method)) {
      return { kind: "method", node: n, method, isSet: true };
    }
    if (mapCellNames.has(cell) && isMapSurfaceMethod(method)) {
      return { kind: "method", node: n, method, isSet: false };
    }
    // A method on a map cell that is in NEITHER surface falls through
    // untouched — the structured path does the same, and the resulting
    // runtime-undefined error is the loudest available signal.
    return null;
  };

  const candidates: Candidate[] = [];
  visitAll(root, (n) => {
    const asMethod = methodCandidate(n);
    if (asMethod !== null) { candidates.push(asMethod); return; }
    if (n.type !== "MemberExpression") return;
    if (n.optional === true) return;
    if (marked.has(n)) return;
    if (n.computed === true) {
      const rootName = cellChainRootName(n);
      if (rootName === null || !mapCellNames.has(rootName)) return;
      candidates.push({ kind: "read", node: n });
      return;
    }
    // §59.6 — the `.size` MEMBER (the map count member is `.size`, divergent
    // from the array `.length` member). A non-computed member is a candidate
    // ONLY for `.size`: every other property on a map cell falls through, as it
    // does in `emit-expr.ts emitMember`.
    const prop = n.property as AnyNode | undefined;
    if (!prop || prop.type !== "Identifier" || prop.name !== "size") return;
    const cell = directCellGetterName(n.object as AnyNode);
    if (cell === null || !mapCellNames.has(cell)) return;
    candidates.push({ kind: "size", node: n });
  });
  if (candidates.length === 0) return code;

  // Outermost-first ordering, so `renderSpan` emits each candidate once and
  // recurses into the nested ones through the receiver / key / argument spans.
  // A method call and its own receiver member-read can START at the same byte
  // (`_scrml_reactive_get("m")["a"].has(k)`), so the longer span must come
  // first — it is the one that encloses the other.
  candidates.sort((a, b) => a.node.start - b.node.start || b.node.end - a.node.end);

  const renderSpan = (from: number, to: number): string => {
    let out = "";
    let cursor = from;
    for (const c of candidates) {
      const n = c.node;
      if (n.start < cursor || n.end > to) continue; // outside, or already inside a rendered one
      out += src.slice(cursor, n.start) + render(c);
      cursor = n.end;
    }
    return out + src.slice(cursor, to);
  };

  const render = (c: Candidate): string => {
    if (c.kind === "read") {
      const obj = c.node.object as AnyNode;
      const prop = c.node.property as AnyNode;
      // The `[` / `]` and any whitespace or comment between the operands is
      // DROPPED — the call's own `(`, `,` and `)` replace that punctuation. A
      // trailing `//` comment inside the brackets would otherwise swallow the
      // `, key)` that follows it.
      return `_scrml_map_get(${renderSpan(obj.start, obj.end)}, ${renderSpan(prop.start, prop.end)})`;
    }
    if (c.kind === "size") {
      const obj = c.node.object as AnyNode;
      return renderMapSizeRead(renderSpan(obj.start, obj.end));
    }
    // A method call: the receiver and each argument are re-rendered (so a map
    // access nested in either lowers too), then handed to the SHARED surface
    // renderer — the same one `emit-expr.ts` uses.
    const callee = c.node.callee as AnyNode;
    const obj = callee.object as AnyNode;
    const receiver = renderSpan(obj.start, obj.end);
    const args = ((c.node.arguments as AnyNode[]) ?? []).map((a) => renderSpan(a.start, a.end));
    const lowered = c.isSet
      ? renderSetMethodCall(c.method, receiver, args)
      : renderMapMethodCall(c.method, receiver, args);
    // Unreachable: a candidate is only recorded for a method the matching
    // surface renders. Falling back to the untouched source keeps this pass's
    // contract — never a new refusal, never invalid output.
    return lowered ?? src.slice(c.node.start, c.node.end);
  };

  return renderSpan(0, src.length);
}
