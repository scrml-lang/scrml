// map-surface-lowering.ts
// ---------------------------------------------------------------------------
// §59 / §59.12 — the value-native MAP / SET method surface, as ONE text
// generator shared by BOTH lowering paths.
//
// scrml's runtime map is a tagged PLAIN object (`{ __scrml_map, … }`) with NO
// methods on it, so every author-facing map/set method must be lowered to a
// `_scrml_map_*` runtime helper. There are two paths that must do that, and
// they used to be able to drift:
//
//   - the STRUCTURED path — `emit-expr.ts emitCall` / `emitMember`, which walks
//     an ExprNode tree (a `function` body, a bare `@cell = expr` statement);
//   - the STRING TEXT path — `map-bracket-read-lowering.ts`, the last client
//     rewrite pass, which parses already-finished JS (a `when … changes` body
//     statement, a block / arrow event-handler body, an `<each>` row).
//
// They DID drift: the text path had no method lowering at all, so a map cell's
// `.has(...)` emitted a raw call that threw mid-statement (caught and logged by
// the subscriber, so the statement silently failed to complete) and `.size`
// emitted a raw member read that did NOT throw — `undefined > 0` is `false`, a
// plausible WRONG ANSWER with no console error at all
// (`g-impl1-map-method-raw-call-in-text-path-s494`).
//
// The fix is not a copy of the structured emitter's templates — a copy is the
// next drift. Both paths now render through the functions below, so the two
// CANNOT answer differently: they are the same bytes from the same template.
// Each renderer takes ALREADY-EMITTED receiver / argument JS strings, which is
// all the two paths disagree about (`emitExpr(node)` vs. an acorn source span).
// ---------------------------------------------------------------------------

/**
 * §59 (D4) — map method surface → runtime helper name table.
 *
 * The camelCase scrml surface method maps to the snake_case `_scrml_map_*`
 * runtime helper (runtime-template.js). Read/getOr/has + write/insert/remove/
 * update/insertAll + iteration keys/values/entries/sorted/sortedBy. The first
 * helper arg is always the map receiver; surface args follow. `.size` is a
 * MEMBER access (not a call) and is rendered by `renderMapSizeRead`. `.get` is
 * the method form of the bracket-read (`@m.get(k)` ≡ `@m[k]`).
 */
export const MAP_METHOD_HELPERS: Record<string, string> = {
  get: "_scrml_map_get",
  has: "_scrml_map_has",
  getOr: "_scrml_map_get_or",
  insert: "_scrml_map_insert",
  remove: "_scrml_map_remove",
  update: "_scrml_map_update",
  insertAll: "_scrml_map_insert_all",
  keys: "_scrml_map_keys",
  values: "_scrml_map_values",
  entries: "_scrml_map_entries",
  sorted: "_scrml_map_sorted",
  sortedBy: "_scrml_map_sorted_by",
};

/**
 * §59.12 (D4) — the set-NATIVE vocabulary. A set IS a map `[K: bool]`, so the
 * SHARED surface (`.has` / `.remove` / the `.size` member) is NOT here: it
 * belongs to `MAP_METHOD_HELPERS`, which lowers it identically for a set. Only
 * the spellings that have no map twin live here, and a caller MUST try this
 * table first for a set receiver so these win.
 */
export const SET_NATIVE_METHODS: ReadonlySet<string> = new Set([
  "add",
  "elements",
  "union",
  "intersect",
  "difference",
]);

/**
 * §59.6 — `@m.size` / `m.size` → the entry count. The map count member is
 * `.size` (divergent from the array `.length` member — §59.6, intentional).
 */
export function renderMapSizeRead(receiver: string): string {
  return `_scrml_map_size(${receiver})`;
}

/**
 * Is `method` part of the §59 map surface? Callers check this BEFORE emitting
 * the receiver / argument text, because emission is not free of side effects
 * (diagnostics, lints, source-map marks): a `@m.<unknown>(...)` call falls
 * through to ordinary member-call emission, which emits those operands itself,
 * and emitting them twice would double every diagnostic they raise.
 */
export function isMapSurfaceMethod(method: string): boolean {
  return Object.prototype.hasOwnProperty.call(MAP_METHOD_HELPERS, method);
}

/**
 * §59.7/§59.8 (D4) — render a MAP method call from already-emitted operand
 * text, or null when `method` is not in the §59 surface (the caller then falls
 * through to ordinary member-call emission, so a genuinely-unknown method
 * surfaces as a runtime-undefined error — the loudest signal).
 *
 * The write methods are PURE (they return a NEW map), so `@m = @m.insert(k, v)`
 * rides the existing reactive-reassignment path and introduces no new
 * reactivity.
 */
export function renderMapMethodCall(method: string, receiver: string, args: readonly string[]): string | null {
  const helper = MAP_METHOD_HELPERS[method];
  if (!helper) return null;
  return `${helper}(${[receiver, ...args].join(", ")})`;
}

/**
 * §59.12 (D4) — render a SET-NATIVE method call from already-emitted operand
 * text, or null when `method` is not set-native (the caller then falls through
 * to `renderMapMethodCall`, which lowers a set's shared surface identically).
 *
 *   .add(k)        → _scrml_map_insert(s, k, true)   (the `true` membership
 *                    marker is compiler-internal — never author-visible)
 *   .elements()    → _scrml_map_keys(s)              (the ELEMENTS = map keys,
 *                    NOT the markers)
 *   .union/.intersect/.difference(t) → DELEGATE to the shipped `scrml:data`
 *                    value-canonical algebra (plain-array in/out; struct-
 *                    correct via §59.5), then rebuild a set: each result
 *                    element → `[k, true]` and `_scrml_map_from_entries`. ONE
 *                    algebra implementation — surfaced as methods, not
 *                    re-implemented (limit-primitives).
 */
export function renderSetMethodCall(method: string, receiver: string, args: readonly string[]): string | null {
  switch (method) {
    case "add":
      return `_scrml_map_insert(${receiver}, ${args[0]}, true)`;
    case "elements":
      return `_scrml_map_keys(${receiver})`;
    case "union":
    case "intersect":
    case "difference": {
      const dataFn = method === "union" ? "union"
        : method === "intersect" ? "intersection"
        : "difference";
      const other = args[0];
      return `_scrml_map_from_entries(_scrml_stdlib.data.${dataFn}(` +
        `_scrml_map_keys(${receiver}), _scrml_map_keys(${other})` +
        `).map(function(_e) { return [_e, true]; }), false)`;
    }
    default:
      // `.has` / `.remove` / anything else — not set-native; the caller falls
      // through to the map-method surface.
      return null;
  }
}
