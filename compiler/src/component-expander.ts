/**
 * Component Expander — Stage 3.2 of the scrml compiler pipeline (CE).
 *
 * Runs after TAB (Stage 3) and Module Resolution, before BPP (Stage 3.5).
 * For each file, builds a component registry from `component-def` nodes
 * in `ast.components`, then replaces all markup nodes resolved to a user-component
 * with expanded copies of the component's root element.
 *
 * Phase 1 scope:
 *   - Same-file resolution only (no cross-file imports)
 *   - Simple prop passing: caller attrs become named identifiers in component body
 *   - Children flow to `${children}` placeholder only
 *   - No typed props validation
 *   - No slot system
 *
 * Input contract:
 *   { filePath: string, ast: FileAST, errors: TABError[] }
 *   — same shape as TAB output and BPP input
 *
 * Output contract:
 *   { filePath: string, ast: FileAST, errors: CEError[] }
 *   — `component-def` nodes are consumed from ast.components and ast.nodes (removed)
 *   — markup nodes with `resolvedKind === "user-component"` are replaced by expanded HTML markup nodes
 *   — No node at any depth of the AST retains kind === "component-def"
 *   — No markup node with `resolvedKind === "user-component"` remains (resolved ones are expanded;
 *     unresolved ones produce E-COMPONENT-020 and are left in place as-is)
 *
 * Error codes:
 *   E-COMPONENT-020 — component reference not found in file scope
 *   E-COMPONENT-021 — component body failed to re-parse (malformed component definition)
 *
 * Background on component-def.raw format:
 *   The `raw` field in a component-def node is produced by `collectExpr()` in the
 *   TAB logic parser. It is a space-joined sequence of logic tokenizer tokens, e.g.:
 *     `< div class = "card" / >`  (self-closing)
 *     `< div class = "card" >`   (block-form)
 *   The logic tokenizer treats `<` as a PUNCT token, so there is always a space
 *   between `<` and the tag name. Before re-parsing, this must be normalized
 *   back to valid scrml markup source.
 *
 * Performance budget: <= 5 ms per file.
 * Parallelism: per-file — fully parallel across Bun workers.
 */

import { rawOpenerGateDiagnostic, type GateAttrName, GATE_ATTR_CASE_CODE, gateAttrCaseVariant, gateAttrCaseMessage } from "./gate-attr-refusal.ts";
import { placeholderParam } from "./placeholder-nonce.ts";
import { readUnquotedAttrValue, unquotedRejectDiagnostic } from "./unquoted-attr-value.ts";
import { nativeParseFile } from "../native-parser/parse-file.js";
import { splitBlocks } from "./block-splitter.js";
import { sourceHasMdElement } from "./md-lower.ts";
import { buildAST, unreadBodyErrors, attachHandlerStatementListsInTree, parseHandlerStatementsForCheck, handlerMarkupRefusals } from "./ast-builder.js";
import { escapeHatchBodyStatements } from "./escape-hatch-body.ts";
import { isEventHandlerAttrName } from "./multi-statement-scan.ts";
import { desugarImpliedLiftMarkupArms } from "./implied-lift-desugar.ts";
import { collectRefusedElements, refusedElementMessage } from "./element-refusal.ts";
import { collectExecutableSinkErrors } from "./validators/attribute-interpolation.ts";
import { isQuotedStaticHandler, classifyStaticExecutableAttr } from "./attr-injection-sink.ts";
import { exprNodeMatchesIdent, exprNodeContainsCall, emitStringFromTree, parseExprToNode, hasLostTrailingContent } from "./expression-parser.ts";
import {
  substitutePropsInJsSource, propNamesReferencedInUnparsedText, bindingNamesOfForHeader,
} from "./component-prop-js-substitute.ts";
import { boundNamesOf, declareIn } from "./binding-names.ts";
import { walkBodyNarrowed, type NarrowSpan } from "./presence-narrowing.ts";
import type {
  Span,
  FileAST,
  ASTNode,
  AttrNode,
  AttrValue,
  MarkupNode,
  LogicNode,
  ComponentDefNode,
  ImportDeclNode,
  TABErrorInfo,
  ExprNode,
  ExprSpan,
  IdentExpr,
  LitExpr,
  ArrayExpr,
  ObjectExpr,
  SpreadExpr,
  UnaryExpr,
  BinaryExpr,
  AssignExpr,
  TernaryExpr,
  MemberExpr,
  IndexExpr,
  CallExpr,
  NewExpr,
  LambdaExpr,
  CastExpr,
  MatchExpr,
  EscapeHatchExpr,
  ResetExpr,
  LogicStatement,
  LetDeclNode,
  ConstDeclNode,
  TildeDeclNode,
  LinDeclNode,
  ReactiveDeclNode,
  // S79 — ReactiveDebouncedDeclNode retired (§6.13 reactivity attribute).
  ReactiveNestedAssignNode,
  FunctionDeclNode,
  IfStmtNode,
  IfExprNode,
  ForExprNode,
  ForStmtNode,
  WhileStmtNode,
  ReturnStmtNode,
  ThrowStmtNode,
  SwitchStmtNode,
  TryStmtNode,
  MatchStmtNode,
  MatchArmInlineNode,
  BareExprNode,
  PropagateExprNode,
  GuardedExprNode,
  WhenMessageNode,
  CleanupRegistrationNode,
  UploadCallNode,
  TransactionBlockNode,
  MetaNode,
  LiftExprNode,
  TextNode,
} from "./types/ast.ts";
// F8 / v0.6 — dual-mode meta-block kind test (live `"meta"` / native `"Meta"`).
import { isMetaKind } from "./types/ast.ts";
import { classifyFileShape } from "./library-shape.js";
import { programRoleOptionsOf } from "./program-role.ts";
import { ENGINE_IN_ROW_REFUSED } from "./engine-in-each-row.ts";
import type { ComponentOrigin } from "./imported-engines.ts";

// ---------------------------------------------------------------------------
// Error type
// ---------------------------------------------------------------------------

/** A CE error produced during component expansion. */
export interface CEError {
  code: string;
  message: string;
  span: Span;
  severity?: string;
}

/**
 * Create a CEError value object.
 */
function makeCEError(
  code: string,
  message: string,
  span: Span,
  severity: string = "error"
): CEError {
  return { code, message, span, severity };
}

// ---------------------------------------------------------------------------
// §15.13.5 / §51.0.K — engines are forbidden inside component bodies
// ---------------------------------------------------------------------------
//
// An `<engine>` is a SINGLETON in its declaring scope (§51.0.A); a component is
// MULTI-INSTANCE (every `<Card/>` use-site is a fresh instance). Instantiating
// an engine inside a component body would need one engine per component
// instance, contradicting the singleton invariant — so it is rejected with
// `E-COMPONENT-ENGINE-SCOPE` (§34). The B17 typer walker
// (`fireComponentEngineScope`, symbol-table.ts) already rejects an
// `engine-decl` that reaches a `component-def.defChildren` array, but a body
// engine authored inside the component's `raw` markup is unreachable there:
// `parseComponentBody` re-parses that markup (so the engine becomes an AST
// node) but historically DISCARDED the result's engine list. CE now fires the
// same `E-COMPONENT-ENGINE-SCOPE` from the re-parsed body, closing the gap for
// all three authoring shapes (structural / lift-value / cross-engine mount).

/**
 * Normalized descriptor for an engine found inside a re-parsed component body.
 * Sourced from either an `engine-decl` node (structural form — carries
 * `varName` + `governedType`) or a raw `markup` node with `tag === "engine"`
 * (the `${ <engine/> }` lift / markup-value form — only `governedType` is
 * recoverable, from the `for=` attribute).
 */
interface BodyEngine {
  varName?: string;
  governedType?: string;
  span?: Span;
}

/**
 * Build an `E-COMPONENT-ENGINE-SCOPE` CEError for an engine declared inside a
 * component body. The message construction MIRRORS `fireComponentEngineScope`
 * (symbol-table.ts — the §B17.1-9 synthesized-AST walker) so the diagnostic is
 * byte-consistent across the two fire sites (SPEC §15.13.5, §51.0.K, §34).
 */
function makeComponentEngineScopeError(
  engine: BodyEngine,
  componentName: string,
  filePath: string,
): CEError {
  const span: Span = engine.span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 };
  const engineLabel: string =
    typeof engine.varName === "string" && engine.varName.length > 0
      ? `\`<engine for=${engine.governedType ?? "Type"} ...>\` (var \`${engine.varName}\`)`
      : typeof engine.governedType === "string" && engine.governedType.length > 0
        ? `\`<engine for=${engine.governedType} ...>\``
        : "\`<engine ...>\`";
  return makeCEError(
    "E-COMPONENT-ENGINE-SCOPE",
    `E-COMPONENT-ENGINE-SCOPE: ${engineLabel} appears inside the body of component ` +
      `\`${componentName}\`. Engines are singletons; instantiating \`${componentName}\` ` +
      `multiple times would produce multiple "singleton" engines, violating the ` +
      `singleton invariant. ` +
      `Either declare the engine at file scope and mount it inside the component ` +
      `via \`<EngineName/>\` (§51.0.D), or use plain reactive cells (\`@cell\`) inside ` +
      `the component for per-instance state. ` +
      `(SPEC §51.0.K + §34.)`,
    span,
    "error",
  );
}

/** Extract an engine's governed type from a raw `<engine for=T>` markup node's attrs. */
function engineGovernedTypeFromAttrs(attrs: unknown): string | undefined {
  if (!Array.isArray(attrs)) return undefined;
  const forAttr = attrs.find(
    (a) => a && typeof a === "object" && (a as { name?: string }).name === "for",
  );
  if (!forAttr) return undefined;
  const val = (forAttr as { value?: { name?: string; text?: string } }).value;
  if (!val || typeof val !== "object") return undefined;
  if (typeof val.name === "string" && val.name.length > 0) return val.name;
  if (typeof val.text === "string" && val.text.length > 0) return val.text.replace(/^\./, "");
  return undefined;
}

/**
 * Collect every engine declared inside a re-parsed component body, in both
 * authoring forms:
 *
 *   1. Structural — `<div><engine for=T initial=.X>…</engine></div>`. The
 *      ast-builder hoists the engine into `reparsed.ast.machineDecls` (each
 *      carries `varName` / `governedType` / `span`).
 *   2. Lift / markup-value — `<div>${ <engine for=T .../> }</div>`. Inside a
 *      `${…}` logic context engine-decls are NOT recognised; the engine
 *      survives as a raw `markup` node (`tag === "engine"`) wrapped in a
 *      `markup-value` exprNode, so `machineDecls` is empty and we scan the tree.
 *
 * De-duped by span so a node reachable via two walk edges is reported once.
 */
/**
 * Stamp ENGINE_IN_ROW_REFUSED on the `engine-decl` nodes of a re-parsed component body that
 * parseComponentDef REPORTS (matched by span to `collectBodyEngines`) — only those: an engine the
 * CE walk misses (one in an `<each>` row of the body) stays unmarked, so the codegen row
 * backstop still refuses it rather than nobody.
 */
function markEngineDeclsRefused(root: unknown, reported: BodyEngine[]): void {
  const keys = new Set(reported.filter((e) => e.span).map((e) => `${e.span!.start}:${e.span!.end}`));
  if (keys.size === 0) return;
  const seen = new WeakSet<object>();
  const visit = (n: any): void => {
    if (!n || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const x of n) visit(x); return; }
    if (n.kind === "engine-decl" && n.span && keys.has(`${n.span.start}:${n.span.end}`)) n[ENGINE_IN_ROW_REFUSED] = true;
    for (const k of Object.keys(n)) {
      if (k === "span" || k === "parent") continue;
      const v = n[k];
      if (v && typeof v === "object") visit(v);
    }
  };
  visit(root);
}

function collectBodyEngines(reparsedAst: FileAST): BodyEngine[] {
  const out: BodyEngine[] = [];
  const seenSpanKeys = new Set<string>();
  const push = (e: BodyEngine): void => {
    const key = e.span ? `${e.span.start}:${e.span.end}` : `noSpan:${out.length}`;
    if (seenSpanKeys.has(key)) return;
    seenSpanKeys.add(key);
    out.push(e);
  };

  // Form 1 — hoisted engine-decls (includes nested engines per collectHoisted).
  const machineDecls =
    ((reparsedAst as { machineDecls?: Array<Record<string, unknown>> }).machineDecls) ?? [];
  for (const m of machineDecls) {
    if (!m || typeof m !== "object") continue;
    push({
      varName: typeof m.varName === "string" ? m.varName : undefined,
      governedType: typeof m.governedType === "string" ? m.governedType : undefined,
      span: (m.span as Span) ?? undefined,
    });
  }

  // Form 2 — raw `markup` engine nodes anywhere in the tree (a generic property
  // walk reaches `exprNode.node` subtrees, e.g. inside a `markup-value`).
  const visited = new WeakSet<object>();
  const walk = (n: unknown): void => {
    if (!n || typeof n !== "object" || visited.has(n)) return;
    visited.add(n);
    if (Array.isArray(n)) {
      for (const c of n) walk(c);
      return;
    }
    const node = n as Record<string, unknown>;
    // Form 1b — a structural engine-decl that `collectHoisted` did not hoist: it walks
    // only `markup.children`, so an engine under an `if=`/`else` chain branch
    // (`if-chain.branches[].element` / `elseBranch`) or in an `<each>` row
    // (`templateChildren`) never reached `machineDecls` and the body compiled clean
    // (g-engine-in-if-else-chain-branch-renders-nothing-s469). De-duped by span against Form 1.
    if (node.kind === "engine-decl") {
      push({
        varName: typeof node.varName === "string" ? node.varName : undefined,
        governedType: typeof node.governedType === "string" ? node.governedType : undefined,
        span: (node.span as Span) ?? undefined,
      });
    }
    if (node.kind === "markup" && node.tag === "engine") {
      push({
        governedType: engineGovernedTypeFromAttrs(node.attrs),
        span: (node.span as Span) ?? undefined,
      });
    }
    for (const k of Object.keys(node)) {
      const v = node[k];
      if (v && typeof v === "object") walk(v);
    }
  };
  walk(reparsedAst.nodes);

  return out;
}

/**
 * The same-file engine "mount names" for the file CURRENTLY being expanded by
 * `runCEFile`. Consumed by `expandComponentNode` to divert an uppercase mount
 * tag that names a same-file engine (`<Phase/>`) away from the misleading
 * E-COMPONENT-020 ("component not defined") to the precise
 * `E-COMPONENT-ENGINE-SCOPE`: same-file engines have NO mount tag (declaration
 * IS mount, §51.0.D), and a component body SHALL NOT host an engine
 * (§15.13.5 / §51.0.K), so the tag is doubly-illegal. component-expander
 * processes one file at a time with no reentrancy into `runCEFile`, so this
 * module-level value is safe; it is reset at the top of every `runCEFile` call.
 */
let _currentFileEngineMountNames: Set<string> = new Set();

/**
 * S458 F3 — the `const <name>` DERIVED cells of the file currently being expanded
 * (`state-decl` with `isConst` + `shape: "derived"`, as SYM registers them for
 * E-DERIVED-WRITE). A component `bind:prop=@d` of one of them is refused at the bind
 * site: the bind channel writes the caller's cell, and a derived cell is not writable.
 * Same lifetime discipline as `_currentFileEngineMountNames` (reset per `runCEFile`).
 * (A reactive cell cannot be exported, E-EXPORT-001, so the file is the whole scope.)
 */
let _currentFileDerivedCellNames: Set<string> = new Set();
/** S459 round 6 (F3) — the current file's source text + path, to place a body diagnostic. */
let _currentFileSource: { path: string; text: string } | null = null;

/** 1-based line / col of `offset` in `text`. */
function lineColAt(text: string, offset: number): { line: number; col: number } {
  let line = 1;
  let lastNl = -1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) { line++; lastNl = i; }
  }
  return { line, col: offset - lastNl };
}

/**
 * S459 rounds 6–7 (F3, items 2 and 5) — the SOURCE span of a node of a component body
 * re-parse. The re-parse reads a NORMALIZED copy of the body (comments dropped, whitespace
 * re-laid: `if (x)` → `if(x)`, `</>` → `< / >`), so its offsets do not address the file.
 * The node's normalized text is located in the definition's own source range instead,
 * WHITESPACE-INSENSITIVELY and skipping source comments (an occurrence inside a `//` /
 * block comment is not one the re-parse saw; a `//` inside a `"…"` value — a URL — is
 * not a comment): the k-th occurrence there, where k is its occurrence index in the
 * normalized body. Falls back to the definition's start (with its line/col computed from
 * the source) when the definition is in another file or the text is not found.
 */
interface SquashedText { chars: string; offs: number[] }
function squashSource(text: string, from: number, to: number): SquashedText {
  let chars = "";
  const offs: number[] = [];
  let i = from;
  let inStr = false;
  while (i < to) {
    const c = text[i];
    if (inStr) {
      if (c === "\\" && i + 1 < to) { chars += c + text[i + 1]; offs.push(i, i + 1); i += 2; continue; }
      if (c === "\"") inStr = false;
      if (!/\s/.test(c)) { chars += c; offs.push(i); }
      i++;
      continue;
    }
    if (c === "\"") { inStr = true; chars += c; offs.push(i); i++; continue; }
    if (c === "/" && text[i + 1] === "/") { while (i < to && text[i] !== "\n") i++; continue; }
    if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? to : Math.min(to, end + 2);
      continue;
    }
    if (!/\s/.test(c)) { chars += c; offs.push(i); }
    i++;
  }
  return { chars, offs };
}
function squash(text: string): string { return text.replace(/\s+/g, ""); }

function defStartSpan(defSpan: Span): Span {
  const src = _currentFileSource;
  if (!src || !defSpan || (defSpan.file && defSpan.file !== src.path) || typeof defSpan.start !== "number") return defSpan;
  const { line, col } = lineColAt(src.text, defSpan.start);
  return { ...defSpan, line, col };
}

/** Locate normalized-body text [start, end) in the definition's source; null when not found. */
function locateNormalizedInSource(defSpan: Span, normalizedBody: string, start: number, end: number): Span | null {
  const src = _currentFileSource;
  if (!src || !defSpan || (defSpan.file && defSpan.file !== src.path)) return null;
  if (!(end > start) || end > normalizedBody.length) return null;
  const needle = squash(normalizedBody.slice(start, end));
  if (!needle) return null;
  const prefix = squash(normalizedBody.slice(0, start));
  let occurrence = 0;
  for (let i = (prefix + needle).indexOf(needle); i >= 0 && i < prefix.length; i = (prefix + needle).indexOf(needle, i + 1)) occurrence++;
  const from = defSpan.start ?? 0;
  const to = Math.min(src.text.length, (defSpan.end ?? src.text.length) + 1);
  const sq = squashSource(src.text, from, to);
  let at = -1;
  let p = 0;
  for (let k = 0; k <= occurrence; k++) {
    at = sq.chars.indexOf(needle, p);
    if (at < 0) return null;
    p = at + 1;
  }
  const s0 = sq.offs[at];
  const s1 = sq.offs[at + needle.length - 1] + 1;
  const { line, col } = lineColAt(src.text, s0);
  return { file: src.path, start: s0, end: s1, line, col };
}

function bodyDiagnosticSourceSpan(defSpan: Span, normalizedBody: string, start: number | undefined, end: number | undefined): Span {
  if (typeof start === "number" && typeof end === "number") {
    const at = locateNormalizedInSource(defSpan, normalizedBody, start, end);
    if (at) return at;
  }
  return defStartSpan(defSpan);
}

function collectFileDerivedCellNames(ast: FileAST): Set<string> {
  const names = new Set<string>();
  const seen = new WeakSet<object>();
  const visit = (n: unknown): void => {
    if (!n || typeof n !== "object" || seen.has(n as object)) return;
    seen.add(n as object);
    if (Array.isArray(n)) { for (const x of n) visit(x); return; }
    const r = n as Record<string, unknown>;
    if (r.kind === "state-decl" && r.isConst === true && r.shape === "derived" && typeof r.name === "string") {
      names.add(r.name);
    }
    for (const k of Object.keys(r)) {
      if (k === "span" || k === "_record" || k === "parent") continue;
      const v = r[k];
      if (v && typeof v === "object") visit(v);
    }
  };
  visit(ast.nodes ?? []);
  return names;
}

/** Collect the set of same-file engine mount names from a file's machineDecls. */
function collectFileEngineMountNames(ast: FileAST): Set<string> {
  const names = new Set<string>();
  const machineDecls =
    ((ast as { machineDecls?: Array<Record<string, unknown>> }).machineDecls) ?? [];
  for (const m of machineDecls) {
    if (!m || typeof m !== "object") continue;
    for (const key of ["engineName", "governedType", "varName"]) {
      const v = m[key];
      if (typeof v === "string" && v.length > 0) names.add(v);
    }
  }
  return names;
}

// ---------------------------------------------------------------------------
// Internal types
// ---------------------------------------------------------------------------

/** A single prop declaration inside a < props> block. */
interface PropDecl {
  name: string;
  type: string;
  optional: boolean;
  default: string | null;
  bindable: boolean;
  isSnippet: boolean;              // §14.9 — true when type is snippet/snippet?/snippet(...)
  snippetParamType: string | null; // §14.9 — raw type string, e.g. "Tab" in snippet(tab: Tab)
}

/** Mutable counter for assigning unique node IDs. */
interface NodeCounter {
  next: number;
}

/** An entry in the component registry built from component-def nodes. */
interface RegistryEntry {
  nodes: MarkupNode[];
  defSpan: Span;
  propsDecl: PropDecl[] | null;
  defChildren: ASTNode[];
  snippetProps: Map<string, PropDecl>;  // §14.9 — snippet-typed props
  /** The module the body was written in and the cells it names; set for a cross-file component. */
  origin?: ComponentOrigin;
}

/** The cells (`@name`) a component's body names, wherever in it they stand. */
function cellsNamedIn(value: unknown, out = new Set<string>(), seen = new WeakSet<object>()): Set<string> {
  if (typeof value === "string") {
    for (const m of value.matchAll(/@([A-Za-z_$][\w$]*)/g)) out.add(m[1]);
  } else if (value && typeof value === "object" && !seen.has(value)) {
    seen.add(value);
    for (const v of Object.values(value)) cellsNamedIn(v, out, seen);
  }
  return out;
}

/** The cross-file components whose bodies stand in the expanded tree. */
function componentOriginsIn(nodes: unknown, registry: Map<string, RegistryEntry>): ComponentOrigin[] {
  if (![...registry.values()].some((e) => e.origin && e.origin.cells.size > 0)) return [];
  const names = new Set<string>();
  const seen = new WeakSet<object>();
  const walk = (v: unknown): void => {
    if (!v || typeof v !== "object" || seen.has(v)) return;
    seen.add(v);
    const from = (v as { _expandedFrom?: unknown })._expandedFrom;
    if (typeof from === "string") names.add(from);
    for (const c of Object.values(v)) walk(c);
  };
  walk(nodes);
  return [...names].flatMap((n) => registry.get(n)?.origin ?? []);
}

/**
 * A component-def node as it appears at runtime, which carries additional
 * fields set by ast-builder.js beyond the base ComponentDefNode interface.
 */
interface ExtendedComponentDefNode extends ComponentDefNode {
  /** Sibling AST nodes that are part of the component body (CSS, logic, etc.). */
  defChildren?: ASTNode[];
}

/**
 * An import node that may carry a `specifiers` array (alternate shape from
 * some import paths) in addition to the standard `names` array.
 */
type ImportWithSpecifiers = ImportDeclNode & {
  specifiers?: Array<{ imported: string; local: string }>;
};

/** Per-component / per-state-type export info stored in the export registry.
 *  P3.A: extended with `category` for state-type-aware routing. */
interface ExportInfo {
  isComponent: boolean;
  category?: string;
}

/** Is this export-registry record a user component? Prefers NR's `category`
 *  ("user-component"); falls back to the legacy `isComponent` boolean only when
 *  `category` is absent (pre-NR / older registry records). The single canonical
 *  classification for the cross-file enrichment + helper-hoisting filters. */
export function exportIsUserComponent(info: ExportInfo | undefined): boolean {
  if (!info) return false;
  return info.category === "user-component" || (info.category == null && info.isComponent === true);
}


// ---------------------------------------------------------------------------
// P3-FOLLOW: NR-authoritative user-component predicate
// ---------------------------------------------------------------------------
//
// Returns true when a markup node represents a user-component reference.
// The predicate prefers NR's resolvedKind (authoritative when NR has run);
// when resolvedKind is absent (unit-test paths that call runCE without first
// running runNR), it falls back to BS's legacy isComponent boolean. The
// fallback preserves backwards compatibility for direct CE callers; in
// production (api.js) NR always runs before CE so the resolvedKind path
// dominates. When NR ran AND classified the tag as something else
// (html-builtin, user-state-type, etc.) the predicate refuses to call it
// a component reference — NR wins over the BS heuristic.
//
// NOTE: cross-file imports use info.category === "user-component" on the
// exportRegistry record (also NR-authoritative); see lookupImportedComponent
// helpers further below.
export function isUserComponentMarkup(node: unknown): boolean {
  if (!node || typeof node !== "object") return false;
  const m = node as { kind?: string; resolvedKind?: string; isComponent?: boolean };
  if (m.kind !== "markup") return false;
  if (m.resolvedKind === "user-component") return true;
  if (m.resolvedKind == null && m.isComponent === true) return true;
  return false;
}

/** Cross-file export registry: source-path → (name → ExportInfo). */
type ExportRegistry = Map<string, Map<string, ExportInfo>>;

/** A TAB output record keyed by file path, used for cross-file lookups. */
interface TABFileRecord {
  ast: FileAST | null;
}

/** Map of file path → TAB output record. */
type FileASTMap = Map<string, TABFileRecord>;

/**
 * A single import entry produced by `module-resolver.buildImportGraph`.
 * `absSource` is the resolved absolute filesystem path — the canonical key
 * used by `fileASTMap` and `exportRegistry`. `source` is preserved for
 * span-aware diagnostics. See SPEC §15.14.4 + §21.7 (W2).
 */
interface ImportGraphEntry {
  names: string[];
  source: string;
  absSource: string;
  isDefault?: boolean;
  span?: unknown;
}

/** Per-file import-graph node from `module-resolver.buildImportGraph`. */
interface ImportGraphNode {
  imports: ImportGraphEntry[];
}

/**
 * Import graph keyed by absolute file path, as produced by
 * `module-resolver.resolveModules` (`moduleResult.importGraph`).
 *
 * When provided to CE, lookups into `exportRegistry` and `fileASTMap` use
 * `entry.absSource` (canonical absolute-path keying). This mirrors the
 * cross-file pattern at `api.js:626-660` (TS pass) and
 * `lsp/workspace.js` (workspace bootstrap). See W2 deep-dive §6 (B2-b).
 */
type ImportGraph = Map<string, ImportGraphNode>;

// ---------------------------------------------------------------------------
// CE stage input/output shapes
// ---------------------------------------------------------------------------

/** A single file's record as it flows into CE. */
export interface CEFileInput {
  filePath: string;
  ast: FileAST;
  errors: TABErrorInfo[];
  /**
   * The file's original source text, attached to the TAB result in api.js. CE
   * is the earliest stage handed it (PRECG / NR / TC / SYM receive only
   * `{filePath, ast}`), which is why the §17.6.10 implied-`lift` desugar runs
   * here — it has to re-read the arm's markup from the source.
   */
  _sourceText?: string;
}

/** A single file's record output from CE. */
export interface CEFileOutput {
  filePath: string;
  ast: FileAST;
  errors: CEError[];
  /** The cross-file components whose bodies now stand in this file. */
  componentOrigins?: ComponentOrigin[];
}

/** Input shape for the multi-file pipeline entry point `runCE`. */
export interface CEInput {
  files: CEFileInput[];
  exportRegistry?: ExportRegistry;
  fileASTMap?: FileASTMap;
  /**
   * Per-file import graph as produced by `module-resolver.resolveModules`.
   * When provided, CE uses `entry.absSource` (canonical absolute-path
   * keying) for cross-file `exportRegistry` and `fileASTMap` lookups.
   * If omitted (legacy callers / unit-test synthesis), CE falls back to
   * `imp.source` keying for backward compatibility (M17 fixture path).
   * See SPEC §15.14.4 + §21.7 + W2 deep-dive §6.
   */
  importGraph?: ImportGraph;
}

/** Output shape for the multi-file pipeline entry point `runCE`. */
export interface CEOutput {
  files: CEFileOutput[];
  errors: CEError[];
}

// Primitive types allowed for bind: props (§15.11.1)
const BIND_PROP_PRIMITIVE_TYPES: Set<string> = new Set(["string", "number", "boolean"]);

// Detect function-typed prop: type expression contains '=>'
function isFunctionType(typeStr: unknown): boolean {
  return typeof typeStr === "string" && (typeStr.includes("=>") || typeStr.trim().startsWith("("));
}

// ---------------------------------------------------------------------------
// Node ID counter helper
// ---------------------------------------------------------------------------

/**
 * Walk an AST node tree and return the highest `id` found.
 * Used to initialize the CE node-ID counter so new nodes do not collide
 * with IDs assigned by TAB.
 */
function findMaxId(nodes: ASTNode[]): number {
  let max = 0;

  function visit(node: unknown): void {
    if (!node || typeof node !== "object") return;
    const n = node as Record<string, unknown>;
    if (typeof n.id === "number" && n.id > max) max = n.id;
    for (const key of Object.keys(n)) {
      if (key === "span") continue;
      const val = n[key];
      if (Array.isArray(val)) {
        for (const child of val) visit(child);
      } else if (val && typeof val === "object") {
        visit(val);
      }
    }
  }

  for (const node of nodes) visit(node);
  return max;
}

// ---------------------------------------------------------------------------
// Raw normalization
// ---------------------------------------------------------------------------

/**
 * Normalize a tokenized `raw` string from component-def back to parseable
 * scrml markup source.
 *
 * The raw field is a space-joined sequence of logic tokenizer tokens. The logic
 * tokenizer treats `<` as a PUNCT character, so the format is:
 *   `< tagname attr1 = "val1" attr2 / >`  (self-closing)
 *   `< tagname attr1 = "val1" attr2 >`    (block-form)
 *
 * After normalization:
 *   `<tagname attr1="val1" attr2/>`  (self-closing)
 *   `<tagname attr1="val1" attr2>`   (block-form)
 */
/**
 * Task 3 (css-wave1 round-4) — mask every `#{ … }` CSS block in a component-body
 * raw string with an inert `\x00<idx>\x00` placeholder, returning the masked
 * string + the extracted verbatim blocks. The `#{}` content in the raw is already
 * clean source (the logic tokenizer preserves it verbatim); the markup-focused
 * collapse passes in `normalizeTokenizedRaw` (member-access `X . Y` → `X.Y`;
 * strip-space-before-`>`) would otherwise MISCOMPILE a CSS descendant combinator
 * (`.card .title` → `.card.title`, a compound selector) or a child combinator
 * (`.a > .b` → `.a> .b`). Masking protects CSS from ALL collapse steps; the
 * native / live re-parse tokenizes the restored block itself.
 *
 * The `\x00` (NUL) delimiter is matched by NO collapse-step char class (`\w`,
 * `\s`, `< > = . - : ? ( ) " '` …), so the placeholder is inert through every
 * step. Brace matching is depth-counted with string awareness (`content: "}"`).
 */
function maskCssBlocks(s: string): { masked: string; blocks: string[] } {
  const blocks: string[] = [];
  let out = "";
  let i = 0;
  const n = s.length;
  while (i < n) {
    // Mask EVERY `#{ … }` block by matched-brace span, unconditionally. We do NOT
    // do top-level string tracking here: the component-body `raw` is a LOGIC-token
    // re-emission in which an apostrophe in UI text (`<p>don't panic</p>`) becomes
    // a SPURIOUS, unbalanced `"` that would swallow a following `#{}` as "string
    // content" and defeat the masking (the descendant space then collapses). A
    // literal `#{` inside a real attribute string is harmless regardless — the
    // masked block is stored + `restoreCssBlocks` puts it back VERBATIM, so the
    // attribute round-trips unchanged whether or not it was masked.
    if (s[i] === "#" && s[i + 1] === "{") {
      let j = i + 2;
      let depth = 1;
      let str: string | null = null;
      while (j < n && depth > 0) {
        const c = s[j];
        if (str !== null) {
          if (c === "\\") { j += 2; continue; }
          if (c === str) str = null;
          j++;
          continue;
        }
        if (c === '"' || c === "'" || c === "`") { str = c; j++; continue; }
        if (c === "{") { depth++; j++; continue; }
        if (c === "}") { depth--; j++; continue; }
        j++;
      }
      out += `\x00${blocks.length}\x00`;
      blocks.push(s.slice(i, j));
      i = j;
      continue;
    }
    out += s[i];
    i++;
  }
  return { masked: out, blocks };
}

/** Restore the `#{ … }` blocks masked by `maskCssBlocks` (verbatim). */
function restoreCssBlocks(s: string, blocks: string[]): string {
  return s.replace(/\x00(\d+)\x00/g, (_m, idx) => blocks[Number(idx)] ?? "");
}

/**
 * SPEC §67.2 (S462 md phase 2) — mask every `<md>…</md>` element (opener, markdown body and
 * closer) so the collapse passes below never touch it: an md body is markdown, where spaces,
 * blank lines, `#`, `(`, `=` and `-` are structure or text, and its `${…}` slots are taken
 * verbatim. A component holding an `<md>` reaches here with its markup as written
 * (ast-builder.js `mdComponentVerbatimRaw`). Self-closing `<md …/>` has no body and is left.
 */
function maskMdElements(s: string): { masked: string; mdBlocks: string[] } {
  const mdBlocks: string[] = [];
  let out = "";
  let i = 0;
  const opener = /<m[dD](?=[\s>\/])/g;
  for (;;) {
    opener.lastIndex = i;
    const m = opener.exec(s);
    if (!m) break;
    const start = m.index;
    // the opener's `>` — skipping quoted attribute values and `{…}` / `${…}` values
    let j = start + 3;
    let depth = 0;
    let q: string | null = null;
    while (j < s.length) {
      const c = s[j];
      if (q !== null) { if (c === q) q = null; j++; continue; }
      if (c === '"' || c === "'") { q = c; j++; continue; }
      if (c === "{") { depth++; j++; continue; }
      if (c === "}") { if (depth > 0) depth--; j++; continue; }
      if (c === ">" && depth === 0) break;
      j++;
    }
    if (j >= s.length || s[j - 1] === "/") { out += s.slice(i, j + 1); i = j + 1; continue; }
    const close = s.slice(j + 1).search(/<\/[mM][dD]>/);
    if (close < 0) break;
    const end = j + 1 + close + 5;
    out += s.slice(i, start) + `\x01${mdBlocks.length}\x01`;
    mdBlocks.push(s.slice(start, end));
    i = end;
  }
  out += s.slice(i);
  return { masked: out, mdBlocks };
}

function normalizeTokenizedRaw(raw: string): string {
  // S462 md phase 2 — `<md>` elements are kept verbatim (maskMdElements).
  const { masked: mdMasked, mdBlocks } = maskMdElements(raw.trim());
  const restoreMd = (t: string): string =>
    mdBlocks.length === 0 ? t : t.replace(/\x01(\d+)\x01/g, (_m, idx) => mdBlocks[Number(idx)] ?? "");
  // Task 3 — protect `#{}` CSS blocks from the markup-focused collapse passes so
  // a CSS descendant / child combinator's whitespace is not miscompiled.
  const { masked, blocks } = maskCssBlocks(mdMasked);
  let s = masked;

  // Step 0 (Bug-batch S93 — Bug 4): Normalize tokenized HTML comments.
  //   The logic tokenizer splits `<!-- ... -->` into the token stream
  //   `< ! - - ... - - >` (with the `<` being an opener token, `!` punct,
  //   `- -` two hyphen tokens, and the closing `- - >` similarly). When
  //   the component-def body is re-split by BS, this tokenized form is
  //   parsed as a sequence of stray tokens — the comment-suppression at
  //   block-splitter.js:655 only matches the literal four-char prefix
  //   `<!--` (no spaces). Pre-fix, this caused BS to interpret `<!`
  //   followed by content as a stray tag opener attempt + text, and the
  //   downstream component-def body parse failed (zero markup nodes
  //   returned by `parseComponentBody`), surfacing as E-COMPONENT-020 at
  //   the use-site (the registry never received the Card component).
  //
  //   Collapse back to canonical `<!-- ... -->` so BS's comment skip
  //   machinery recognizes and discards the comment cleanly.
  //
  //   The pattern `<\s*!\s*-\s*-\s*([\s\S]*?)\s*-\s*-\s*>` non-greedily
  //   matches the tokenized comment span. Body content is preserved
  //   verbatim (no internal normalization) because comments are
  //   discarded downstream regardless.
  s = s.replace(/<\s*!\s*-\s*-\s*([\s\S]*?)\s*-\s*-\s*>/g, "<!-- $1 -->");

  // Step 0b (S94 BS-batch v2 — Shape #12): Normalize tokenized logic-block
  //   openers: "$ {" → "${" (and "$\n{" → "${").
  //
  //   When a `const Name = <markup>` component-def is declared at <program>
  //   direct-child level, the BS-batch v1 Bug 2 fix synthesises a
  //   `${ const Name = <markup-raw> }` lift wrapper with `children: []` —
  //   dropping the BS-layer BLOCK_REFs that the original markup body had
  //   for inner `${children}` / `${render name()}` slots. When parseLogicBody
  //   re-tokenizes the synthetic body, the logic tokenizer (tokenizer.ts:571)
  //   classifies `$` as `isIdentStart`, so `${children}` becomes the token
  //   stream IDENT(`$`) PUNCT(`{`) IDENT(`children`) PUNCT(`}`) — re-joined
  //   by `joinWithNewlines` as `$ { children }`. This space-separated form
  //   reaches parseComponentBody (here), and the downstream BS re-split
  //   inside parseComponentBody no longer recognises `$ {` as the logic-
  //   block opener (BS only matches the literal 2-char `${`). The inner
  //   `${children}` slot marker is silently lost; component-expander's
  //   children-slot detector finds no slot; E-COMPONENT-031 fires at every
  //   use-site that passes unslotted children.
  //
  //   Collapsing `$\s+{` back to `${` re-enables BS's logic-block detection
  //   inside the component body. The matching `}` (later in the content,
  //   at the same brace-depth) closes the synthesized logic block. Inner
  //   whitespace inside the logic body (e.g. `${ children }` after collapse)
  //   is benign — parseLogicBody trims/skips whitespace.
  //
  //   Specificity: `$` followed by whitespace followed by `{` is the
  //   tokenized form of `${`. JS identifier `$foo` has no whitespace; a
  //   regular `${...}` source has no whitespace. So this rewrite touches
  //   ONLY the tokenized re-emission shape — no false positives.
  //
  //   Must run before Step 1's `< ` → `<` collapse so the result is then
  //   subject to all subsequent markup normalisation passes.
  s = s.replace(/\$\s+\{/g, "${");

  // Step 1a': Normalize tokenized BARE closers: "< / >" → "</>"
  //   Multi-line component bodies contain internal bare closers like "</>" that
  //   the logic tokenizer emits as "< / >" (three tokens with spaces). Must run
  //   before Step 1 so the `<` is not misidentified as an opener.
  s = s.replace(/< \/ >/g, "</>");

  // Step 1a: Normalize tokenized NAMED closing tags: "< / ident >" → "</ident>"
  //   Closing tags like "</div>" appear as "< / div >" (with spaces) in the raw.
  s = s.replace(/< \/ ([A-Za-z][A-Za-z0-9_-]*) >/g, "</$1>");

  // Step 1: Remove space between `<` and the tag name (applied globally)
  //   "< tagname" → "<tagname"
  //   The logic tokenizer produces `< tagname` with a space for every opening tag.
  //   Changed from anchored /^<\s+/ to global /< ([A-Za-z])/g to handle nested tags.
  s = s.replace(/< ([A-Za-z])/g, "<$1");

  // Step 1b: Strip whitespace before `>` inside open tags (applied globally, not
  //   end-anchored). Multi-line component bodies have many internal open tags
  //   like `<div class="x" >` — the token-join leaves a space before `>`. Strip
  //   it whenever the token BEFORE the `>` is an ident-like or string-literal
  //   token (word char or closing quote), which indicates we're inside a tag.
  //   Runs before self-close handling so `/ >` is preserved.
  s = s.replace(/([A-Za-z0-9_"])\s+>/g, "$1>");

  // Step 1c (F-COMPONENT-001 F4 fix): Collapse self-closing "/ >" globally.
  //   The logic tokenizer emits `/` and `>` as separate space-padded tokens for
  //   EVERY self-closing tag in a multi-line component body, not only the body's
  //   final element. Pre-fix, only the end-anchored Step 2 below collapsed this,
  //   so an internal self-close like `<LoadStatusBadge status=load.status / >`
  //   inside a multi-root component body survived as an unmatched opening tag —
  //   block-splitter then reported E-CTX-001 (mismatched closer) + E-CTX-003
  //   (unclosed root) and `parseComponentBody` returned 0 nodes, causing
  //   E-COMPONENT-035 to fire on every cross-file use site. The pattern
  //   `\s+/\s+>` will not match inside string-literal attribute values because
  //   the logic tokenizer quote-encloses them, and will not match `</foo>`
  //   closers (no whitespace between `<` and `/`).
  s = s.replace(/\s+\/\s+>/g, "/>");

  // Step 2: Handle self-closing closer "/ >" at end → "/>"
  //   The logic tokenizer produces `/` and `>` as separate tokens,
  //   so they appear as "/ >" (with spaces) in the raw. Step 1c above handles
  //   the global case; this end-anchored sweep is retained to also catch the
  //   trailing-whitespace variant `/ >  $`.
  s = s.replace(/\s+\/\s+>(\s*)$/, "/>");
  s = s.replace(/\s+\/>\s*$/, "/>");

  // Step 3: Handle closing ">" at end → ">"
  //   Remove leading whitespace before the closing `>`.
  s = s.replace(/\s+>\s*$/, ">");

  // Step 4: Rejoin hyphenated attribute names
  //   "data - msg" → "data-msg", "aria - label" → "aria-label"
  //   The logic tokenizer splits hyphens as separate PUNCT tokens with spaces.
  s = s.replace(/(\w)\s+-\s+(\w)/g, "$1-$2");

  // Step 4b: Normalize optional prop markers: "name ? :" → "name?:"
  //   The logic tokenizer splits `?` as a separate PUNCT token with spaces.
  //   "onClose ? : type" → "onClose?: type"
  s = s.replace(/(\w)\s+\?\s*:/g, "$1?:");

  // Step 4c (Bug 2c — bind:value HTML mangle fix): Rejoin colon-separator
  // directive prefixes — "bind : value" → "bind:value", "class : active" →
  // "class:active", "on : click" → "on:click", "transition : fade" →
  // "transition:fade", "xml : lang" → "xml:lang", etc.
  //
  // Symmetric to step 4 (hyphen) and shares its safety profile: the regex
  // matches `<word>\s+:\s+<word>` globally, which also collapses spaces in
  // object literal keys (`{key : value}` → `{key:value}`), TS-style
  // annotations (`name : string` → `name:string`), and ternaries
  // (`a ? b : c` → `a ? b:c`). All three remain syntactically valid for the
  // downstream consumer (acorn / propsBlock parser / etc.) so no regression
  // is introduced.
  //
  // Without this step, the markup tokenizer's ATTR_NAME regex
  // (`[A-Za-z0-9_:\-@]`, tokenizer.ts:248) consumes no whitespace and emits
  // `bind` and `value` as two separate ATTR_NAME tokens. The `=@firstName`
  // is then bound to the second name, producing the literal HTML attribute
  // `bind value="firstName"` — a complete loss of the bind:value reactive
  // wiring contract (§5.4 / §5.4.1).
  s = s.replace(/(\w)\s+:\s+(\w)/g, "$1:$2");

  // Step 5: Remove spaces around `=` for attributes
  //   "attr = \"val\"" → "attr=\"val\""
  //   Be careful not to affect content inside attribute values.
  //   Since logic tokenizer puts spaces around every `=`, we can use
  //   a simple global replacement.
  //   Pattern: space-IDENT-space-equals or equals-space
  s = s.replace(/(\w)\s+=\s+/g, "$1=");
  s = s.replace(/\s+=\s+/g, "=");

  // Step 6 (S97 — Bug 4 root cause): Collapse tokenized call-form spacing
  // so `ident ( args )` becomes `ident(args)`. The logic tokenizer emits
  // every `(` / `)` as its own space-padded token; in attribute values
  // like `ondrop=dropOn ( name )` the markup tokenizer reads `dropOn` as
  // ATTR_IDENT (stops at the space) and then treats `(`/`name`/`)` as
  // stray attribute fragments — `name` ends up as a separate boolean
  // attribute, the original `dropOn(name)` call shape is lost, and HTML
  // emit produces `<li ondrop="dropOn" name>` instead of the intended
  // call-ref binding. Collapsing the call-form spacing restores ATTR_CALL
  // tokenization at the markup-tokenizer level (tokenizer.ts:403
  // `ch() === "("` check fires correctly).
  //
  // Three sub-steps cover the shapes the logic tokenizer emits:
  //   (a) `\w\s+\(` → `\w(`  — close the ident-to-open-paren gap
  //   (b) `\(\s+`   → `(`    — strip leading whitespace inside parens
  //   (c) `\s+\)`   → `)`    — strip trailing whitespace before close
  //
  // (a) is the load-bearing one for ATTR_CALL detection. (b)+(c) keep
  // the resulting call args tidy and prevent re-introduction of the
  // tokenized-whitespace shape downstream.
  //
  // Safety: this only collapses whitespace tokens — content inside the
  // parens (the args themselves) is preserved verbatim. The logic
  // tokenizer doesn't put newlines mid-call, so `\s+` matches only the
  // single space the tokenizer inserts. Multi-line call args (rare in
  // template bodies) would still survive because the inner content's
  // structure isn't whitespace-tokenized this way.
  s = s.replace(/(\w)\s+\(/g, "$1(");
  s = s.replace(/\(\s+/g, "(");
  s = s.replace(/\s+\)/g, ")");

  // each-in-enclosing-scope (S153) — collapse the tokenized contextual sigil
  //   `@ . ident` → `@.ident` (and bare `@ .` → `@.`). The logic tokenizer
  //   space-pads the `.` member operator, so a component body's `<each key=@.id>`
  //   round-trips as `@ . id`. The each-block codegen's `rewriteContextualSigil`
  //   matches only `@.ident` (no interior whitespace) — the space-padded form
  //   leaks the raw `@ . id` into the emitted keyFn (invalid JS). Collapse here
  //   so the re-parsed each-block carries a clean `@.id` keyExprRaw, matching the
  //   top-level (non-component) each path.
  //
  //   Specificity: a real source `@.id` has no interior whitespace; this rewrite
  //   touches ONLY the tokenized re-emission shape (same argument as the `< / >`
  //   and `$ {` collapses above). The optional-whitespace pattern handles both
  //   `@ . id` and `@.id` (idempotent).
  s = s.replace(/@\s*\.\s*([A-Za-z_$])/g, "@.$1");

  // g-nested-component-member-arg-misparse (S200) — collapse the tokenized
  //   GENERAL member-access spacing `obj . field` → `obj.field`. Same mechanism
  //   as the `@.`-sigil and call-form collapses above: the logic tokenizer
  //   space-pads the `.` member operator, so a component body's nested-component
  //   prop arg `<Badge s=row.name/>` round-trips as `s=row . name`. The markup
  //   attribute tokenizer (tokenizer.ts ~654) then reads `row` as ATTR_IDENT
  //   (stops at the space) and strands `.name` — either a phantom bare attr
  //   (E-COMPONENT-011) or, when the stranded segment matches a declared prop,
  //   a silent member-DROP (`status=load.status` → `status=load`). Collapsing
  //   here restores `row.name` before re-tokenization; chained access
  //   (`row.inner.name`) collapses left-to-right under the global replace.
  //   Pre-`.` class `[A-Za-z0-9_$\)\]]` covers ident / call-result `)` /
  //   index-result `]`; post-`.` class `[A-Za-z_$]` requires a letter so numeric
  //   literals (`3.14`, even space-padded `3 . 14`) and bare-variant leading
  //   dots (`.Idle`, no preceding ident char) are never matched. The `@.` sigil
  //   was already collapsed above (its `.` is preceded by `@`, not in this
  //   pre-class), so the two rules compose without double-touch; an `@obj.field`
  //   ref collapses its member tail here and its sigil above.
  s = s.replace(/([A-Za-z0-9_$\)\]])\s*\.\s*([A-Za-z_$])/g, "$1.$2");

  // Task 3 — restore the masked `#{}` CSS blocks (verbatim) so their descendant /
  // child combinators survive the markup collapse passes intact.
  return restoreMd(restoreCssBlocks(s, blocks));
}

// ---------------------------------------------------------------------------
// Component registry builder
// ---------------------------------------------------------------------------

/**
 * Parse a component definition's `raw` expression string into markup AST nodes.
 *
 * The `raw` field from component-def is a space-joined logic token stream.
 * We normalize it back to parseable scrml markup and then run it through
 * BS + TAB to produce proper markup AST nodes.
 *
 * Returns { nodes: MarkupNode[], errors: CEError[] }
 *
 * Multi-root components (Phase 1.7+): all top-level markup nodes are returned.
 * Attrs/class merging applies to the first (primary) root node only.
 * Additional root nodes receive prop substitution but no caller attr override.
 *
 * Phase 1 limitation: Only self-closing and simple open-tag forms are supported.
 * Complex nested component bodies (those with markup children containing logic
 * blocks) are not supported and produce E-COMPONENT-021.
 */
/**
 * Split a string at TOP-LEVEL commas (commas not inside `{}`/`()`/`[]`).
 * Mirrors `splitAtTopLevelCommas` in ast-builder.js L2147 — the parsing
 * dependency for parsePropsBlockRaw below.
 */
function splitAtTopLevelCommasCE(raw: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of raw) {
    if (ch === "{" || ch === "(" || ch === "[") { depth++; current += ch; }
    else if (ch === "}" || ch === ")" || ch === "]") { depth--; current += ch; }
    else if (ch === "," && depth === 0) { parts.push(current); current = ""; }
    else { current += ch; }
  }
  if (current.trim()) parts.push(current);
  return parts;
}

/**
 * Parse a raw props-block source string into a structured PropDecl[] array.
 *
 * Mirrors ast-builder.js `parsePropsBlock` (L2182), but local to CE so the
 * M6.2 native-parser re-parse path produces the same downstream shape the
 * legacy BS+TAB re-parse path produced. The native parser's tag-frame
 * (tag-frame.js L885-889) emits `{ kind: "props-block", propsDecl: <raw> }`
 * carrying the raw source string; the LIVE BS+TAB path emits PropDecl[].
 * Component-expander downstream code (L671 `for (const decl of propsDecl)`,
 * L756, L1818) walks a PropDecl[] — so the helper below upgrades the native
 * string shape to the live PropDecl[] shape inside `reparseSynthesizedFile`.
 *
 * Errors are surfaced as CE-shaped `{ code, message, span }` records and
 * folded into the result's `errors` array, identical to the live behavior.
 */
function parsePropsBlockRaw(
  raw: string,
  span: Span
): { props: PropDecl[]; errors: Array<{ code: string; message: string; span: Span; severity?: string }> } {
  const props: PropDecl[] = [];
  const errors: Array<{ code: string; message: string; span: Span; severity?: string }> = [];
  const parts = splitAtTopLevelCommasCE(raw);
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    let bindable = false;
    let propText = trimmed;
    if (propText.startsWith("bind ")) {
      bindable = true;
      propText = propText.slice(5).trim();
    }
    const match = propText.match(/^([A-Za-z_][A-Za-z0-9_]*)(\?)?\s*:\s*(.+)$/);
    if (!match) {
      errors.push({
        code: "E-COMPONENT-019",
        message: `E-COMPONENT-019: Invalid prop declaration \`${trimmed}\` in props block. ` +
          `Expected format: \`name: type\`, \`name?: type\`, \`name: type = default\`, ` +
          `\`bind name: type\` (bindable prop), or \`name: fn-signature\` (function prop).`,
        span,
      });
      continue;
    }
    const name = match[1];
    const optional = match[2] === "?";
    let typeAndDefault = match[3].trim();
    let defaultValue: string | null = null;
    const eqMatch = typeAndDefault.match(/^(.+?)\s*=(?!=|>)\s*(.+)$/);
    if (eqMatch) {
      typeAndDefault = eqMatch[1].trim();
      defaultValue = eqMatch[2].trim();
    }
    const isFunctionProp = typeAndDefault.includes("=>") || typeAndDefault.trim().startsWith("(");
    props.push({
      name,
      type: typeAndDefault,
      optional: optional || defaultValue !== null,
      default: defaultValue,
      bindable,
      isFunctionProp,
      isSnippet: false,
      snippetParamType: null,
    } as PropDecl);
  }
  return { props, errors };
}

/**
 * Walk the FileAST and upgrade any `props-block` AttrValue carrying a
 * string `propsDecl` (native shape) into one carrying a PropDecl[] (live
 * shape). MUTATES the AttrValue in place — the native AttrValue is freshly
 * synthesized per parse so the mutation is local to this call's tree.
 */
function upgradeNativePropsDeclsInFileAST(
  ast: FileAST,
  errors: Array<{ code: string; message: string; span: Span; severity?: string }>
): void {
  function visitMarkup(node: MarkupNode): void {
    if (Array.isArray(node.attrs)) {
      for (const attr of node.attrs) {
        const val = attr?.value as AttrValue | undefined;
        if (val && (val as { kind?: string }).kind === "props-block") {
          const propsBlock = val as { kind: "props-block"; propsDecl: unknown; span: Span };
          if (typeof propsBlock.propsDecl === "string") {
            const parsed = parsePropsBlockRaw(propsBlock.propsDecl, propsBlock.span);
            propsBlock.propsDecl = parsed.props;
            for (const e of parsed.errors) errors.push(e);
          }
        }
      }
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        if (child && (child as { kind?: string }).kind === "markup") {
          visitMarkup(child as MarkupNode);
        }
      }
    }
  }
  for (const n of ast.nodes ?? []) {
    if (n && (n as { kind?: string }).kind === "markup") {
      visitMarkup(n as MarkupNode);
    }
  }
}

/**
 * Walk the FileAST and, for any `call-ref` attribute value carrying `args:
 * string[]` but lacking `argExprNodes: ExprNode[]`, synthesize the typed
 * `argExprNodes` by parsing each `args` entry via `parseExprToNode`.
 *
 * Native shape (tag-frame.js parseCallArgList) emits the bare
 * `{ kind: "call-ref", name, args: string[], span }` — no typed expression
 * trees. Live BS+TAB (ast-builder.js parseAttributeValue) emits the same
 * `args: string[]` plus a parallel `argExprNodes: ExprNode[]` derived from
 * `parseExprToNode` per arg. Downstream `substituteProps` reads
 * `argExprNodes` to substitute prop refs (call-ref §1.1/§1.2/§1.3 tests);
 * without it the substitution path is skipped and the prop ident survives
 * untyped into the emitted handler. This walker restores shape parity.
 *
 * Any per-arg parse error is silently dropped to an `escape-hatch` ExprNode
 * (best-effort — keeps codegen alive; non-prop args are unaffected since the
 * substitution walker only fires on IdentExpr matches).
 */
function upgradeNativeCallRefArgExprNodesInFileAST(
  ast: FileAST,
  filePath: string,
): void {
  function visitMarkup(node: MarkupNode): void {
    if (Array.isArray(node.attrs)) {
      for (const attr of node.attrs) {
        const val = attr?.value as AttrValue | undefined;
        if (val && (val as { kind?: string }).kind === "call-ref") {
          const callVal = val as {
            kind: "call-ref";
            name: string;
            args: string[];
            argExprNodes?: ExprNode[];
            span: ExprSpan;
          };
          if (
            Array.isArray(callVal.args) &&
            callVal.args.length > 0 &&
            (!Array.isArray(callVal.argExprNodes) || callVal.argExprNodes.length === 0)
          ) {
            const exprSpan: ExprSpan = callVal.span ?? {
              file: filePath,
              start: 0,
              end: 0,
              line: 1,
              col: 1,
            };
            const argNodes: ExprNode[] = [];
            for (const raw of callVal.args) {
              const trimmed = (raw ?? "").trim();
              if (!trimmed) {
                argNodes.push({
                  kind: "escape-hatch",
                  span: exprSpan,
                  nativeKind: "EmptyArg",
                  raw: "",
                } satisfies EscapeHatchExpr);
                continue;
              }
              try {
                argNodes.push(parseExprToNode(trimmed, filePath, exprSpan.start));
              } catch (_e) {
                argNodes.push({
                  kind: "escape-hatch",
                  span: exprSpan,
                  nativeKind: "CallArgParseFailure",
                  raw: trimmed,
                } satisfies EscapeHatchExpr);
              }
            }
            callVal.argExprNodes = argNodes;
          }
        }
      }
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        if (child && (child as { kind?: string }).kind === "markup") {
          visitMarkup(child as MarkupNode);
        }
      }
    }
  }
  for (const n of ast.nodes ?? []) {
    if (n && (n as { kind?: string }).kind === "markup") {
      visitMarkup(n as MarkupNode);
    }
  }
}

/**
 * R4-U6.b — heuristic source-pattern predicate that signals whether the
 * synthesized scrml source contains patterns the native parser (as of HEAD
 * 9c06053f) handles non-equivalently to the live BS+TAB pipeline. When this
 * fires, `reparseSynthesizedFile` falls back to the legacy `splitBlocks +
 * buildAST` path for that single re-parse call. Doing so is correctness-
 * preserving (the legacy path is the long-standing reference) and keeps the
 * M6.2 native migration progressive — the common case (no detected divergent
 * pattern) still flows through `nativeParseFile`.
 *
 * Documented divergences this guards against:
 *  1. `const|let|tilde|lin <hard-kw> = ...` — hard scrml keywords (`fn`,
 *     `lin`, `server`, `pure`) cannot lex as identifiers in a binding
 *     position under the native parser (lex-in-code.js JS_KEYWORDS); the
 *     live Acorn-based pipeline admits them per ECMAScript. Tested by
 *     f-component-004 §3 (`const fn = (name) => name`).
 *  2. Template literals with interpolations — native `translateTemplateLit`
 *     (translate-expr.js L429) collapses `${...}` to the literal `${...}`
 *     placeholder in the live `LitExpr.raw`, losing the interpolation source
 *     text. Downstream `rewriteTemplateInterpolations` then cannot rewrite
 *     prop refs inside the interp. Tested by f-component-004 §5
 *     (`` `Hello ${name}` ``).
 *
 * The heuristic is conservative: false positives merely take the slower
 * (but correct) legacy path; false negatives let the native path through
 * where it diverges, which is exactly the failure mode this guards against.
 */
function sourceNeedsLiveFallback(source: string): boolean {
  // (1) `const|let|tilde|lin <hard-keyword> =` binding
  if (/\b(?:const|let|tilde|lin)\s+(?:fn|lin|server|pure)\s*[:=]/.test(source)) {
    return true;
  }
  // (2) Template literal with interpolation: backtick followed by anything
  // not containing a backtick, then `${`. Conservative — matches even when
  // the interp is escaped, but escape-in-template is not a CE expansion
  // pattern in practice.
  if (/`[^`]*\$\{/.test(source)) {
    return true;
  }
  // (3) each-in-enclosing-scope (S153) — `<each>` / `<match>` structural block.
  //   The native parser does NOT promote `<each>` / `<match>` to the structural
  //   `each-block` / `match-block` AST nodes — it leaves them as generic
  //   `[markup] tag=each` (verified empirically). The legacy BS+TAB path DOES
  //   promote them (block-splitter STRUCTURAL_RAW_BODY_ELEMENTS → ast-builder
  //   each-block / match-block dispatch). When a component body contains an
  //   `<each>` / `<match>`, routing its re-parse through the native path drops
  //   the structural promotion → the iteration never renders + `@.` leaks
  //   (E-SCOPE-001 on `key=@.id`, bare `.name` in the body → E-CODEGEN-INVALID-LOGIC).
  //   Route to the legacy path so the structural node survives re-parse. This is
  //   the same divergence-guard mechanism as (1)/(2): a false positive merely
  //   takes the slower (correct) path; here it is a true positive.
  if (/<\s*(?:each|match)\b/.test(source)) {
    return true;
  }
  // (4) `${render name(...)}` snippet-render call (g-render-snippet-slot-renders-empty,
  //   S375-peter). Same divergence-guard class as (3): the NATIVE translator
  //   discards a Render expr into an empty escape-hatch (translate-expr.js:296
  //   `case ExprKind.Render: return makeEscapeHatch("Render", "")`), so the
  //   downstream render-slot detection in `_injectChildrenWalk` never matches and
  //   the render site renders EMPTY at exit 0. The LEGACY path rewrites
  //   `render name(...)` → `__scrml_render_name__(...)` (expression-parser.ts:1745),
  //   which parses as a real call node the detection consumes. Route a
  //   render-bearing component body through the legacy path so the render slot
  //   survives re-parse. (The native discard itself is a separate native-parser
  //   fix — see the gap's translate-expr.js locus.)
  // Match the CALL form `render name(` specifically (S375 review #3) — not a
  // bare `render <word>`, which fires on incidental prose ("please render your
  // account") or a comment and would needlessly route the body onto the legacy
  // path (skipping the native-only props/call-ref AST upgrades). The render-slot
  // rewrite target is a call, so the `(` is the load-bearing token.
  if (/\brender\s+[A-Za-z_$][A-Za-z0-9_$]*\s*\(/.test(source)) {
    return true;
  }
  // (5) `<md>` (SPEC §67, S462 md phase 2) — the native parser has no `<md>` production;
  //   the live block splitter + ast-builder read the md body and lower it (md-lower.ts).
  if (sourceHasMdElement(source)) {
    return true;
  }
  return false;
}

/**
 * M6.2 — Re-parse a synthesized scrml source string into a `FileAST`-shaped
 * result, replacing the legacy `splitBlocks` + `buildAST` round-trip.
 *
 * Background: component expansion synthesizes scrml source twice — once for
 * component-def body re-parsing (parseComponentBody) and once for re-parsing
 * a tokenized component reference inside a logic expression (walkLogicBody
 * re-parse path). Both sites historically passed the synthesized source
 * through `splitBlocks` then `buildAST`, producing a `{ filePath, ast, errors }`
 * shape. The native parser's `nativeParseFile` is a drop-in replacement that
 * returns the identical shape — see api.js:843-850 for the upstream TAB-stage
 * routing precedent under `--parser=scrml-native`.
 *
 * Error-shape note: `buildAST` emits `TABErrorInfo` (carrying `tabSpan`);
 * `nativeParseFile` emits diagnostics carrying `span` and optional `severity`.
 * Callers that mapped `e.tabSpan` must now read `e.span`. Info-severity
 * diagnostics (e.g. `I-NATIVE-BLOCK-DROPPED`) are emitted by the native
 * assembler and should be filtered alongside warnings when checking for real
 * parse failures.
 *
 * Shape adapter: the native parser emits `{ kind: "props-block",
 * propsDecl: <raw-source-string> }` (tag-frame.js L885), whereas the live
 * BS+TAB path emits `{ kind: "props-block", propsDecl: PropDecl[] }`.
 * Component-expander downstream code walks PropDecl[]. The helper
 * `upgradeNativePropsDeclsInFileAST` post-processes the native FileAST to
 * parse any raw props-block string into PropDecl[], restoring shape parity
 * with the legacy path. Any structural errors from prop parsing are folded
 * into the helper's returned `errors` array.
 *
 * Call-ref adapter: the native parser emits `{ kind: "call-ref", args:
 * string[] }` (no typed `argExprNodes`), whereas the live path emits both
 * `args` and `argExprNodes`. `upgradeNativeCallRefArgExprNodesInFileAST`
 * synthesizes `argExprNodes` from `args` via `parseExprToNode`. Without
 * this, prop substitution into call-ref attribute values (`<li ondrop=
 * dropOn(name)>`) is skipped and the prop ident survives into the emitted
 * handler. Tested by component-prop-substitution-call-ref §1.x.
 *
 * Live-fallback gate: `sourceNeedsLiveFallback(source)` detects known
 * patterns where the native parser diverges from live (hard-keyword
 * bindings, template-literal interpolations). For those sources we use the
 * legacy `splitBlocks + buildAST` path verbatim — correctness over
 * migration progress. The common case (no divergent pattern) still flows
 * through native.
 */
function reparseSynthesizedFile(
  filePath: string,
  source: string
): { ast: FileAST; errors: Array<{ code: string; message: string; span: Span; severity?: string }> } {
  if (sourceNeedsLiveFallback(source)) {
    const bsOut = splitBlocks(filePath, source);
    const tabOut = buildAST(bsOut) as { ast: FileAST; errors: TABErrorInfo[] };
    return {
      ast: tabOut.ast,
      // S491 — the splitter's errors too: an element it could not close is not in the tree.
      errors: [
        ...(unreadBodyErrors(bsOut, source, filePath, "component body") as unknown as TABErrorInfo[]),
        ...(tabOut.errors ?? []),
      ].map((e: TABErrorInfo) => ({
        code: e.code,
        // An unread body's ` (line L, col C)` counts from the body, not the file.
        message: (e as any).bodyUnread === true ? (e as any).baseMessage : e.message,
        span: e.tabSpan,
        severity: e.severity,
        ...((e as any).structuralChainRefusal === true ? { structuralChainRefusal: true } : {}),
      })),
    };
  }
  const result = nativeParseFile(filePath, source) as {
    filePath: string;
    ast: FileAST;
    errors: Array<{ code: string; message: string; span: Span; severity?: string }>;
  };
  const errors = result.errors ?? [];
  upgradeNativePropsDeclsInFileAST(result.ast, errors);
  upgradeNativeCallRefArgExprNodesInFileAST(result.ast, filePath);
  // §5.2.3 handler statement lists — the native parser gives a handler value
  // neither `exprNode` nor `handlerBlock`, so a component body's handler fell
  // to the string lowering: `onclick={ f() !{…} }` emitted a raw `!{`
  // (E-CODEGEN-INVALID-LOGIC), and the §19.4.3 check never saw its statements
  // (S440 F2/F4). Attach them with the SAME statement parser the TAB path and
  // the `<match>` arm re-parse (emit-match.ts) use. The live-fallback branch
  // above already has them — buildAST attaches while building each block.
  attachHandlerStatementListsInTree(result.ast.nodes, filePath, { synthesizeExprNode: false });
  return { ast: result.ast, errors };
}

/**
 * s457 4a (S458 F7) — the one refusal the shared unquoted-value reader can
 * only make on the body AS WRITTEN: a handler expression followed by `>` after
 * inline whitespace (`onclick=@n = @n > 1>t` — a comparison and a tag close read
 * the same). normalizeTokenizedRaw strips the whitespace before `>` (it undoes
 * tokenizer spacing), so the re-parse would read `onclick=@n=@n>` and render
 * ` 1>t` silently. Each handler attribute of the raw text is read here by the
 * SAME reader over the same text the top-level path sees; only its `gt`
 * refusals are taken (every other refusal survives normalization and is made
 * by the re-parse).
 */
function spacedGtHandlerRefusals(raw: string, filePath: string): Array<{ code: string; message: string; span: Span }> {
  const out: Array<{ code: string; message: string; span: Span }> = [];
  const re = /(?:^|[\s"'}])(on[A-Za-z][\w:-]*)=(?=[!(\[A-Za-z0-9_@])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const name = m[1];
    const valueStart = m.index + m[0].length;
    const r = readUnquotedAttrValue(raw, valueStart, name, { inParenList: false, handlerSemicolonTail: false });
    if (r.kind !== "ATTR_OP_REJECT") continue;
    let payload: { reason?: string };
    try { payload = JSON.parse(r.text); } catch { continue; }
    if (payload.reason !== "gt") continue;
    const d = unquotedRejectDiagnostic(name, r.text);
    out.push({ code: d.code, message: d.message, span: { file: filePath, start: 0, end: 0, line: 1, col: 1 } as Span });
  }
  return out;
}

export function parseComponentBody(
  raw: string,
  componentName: string,
  filePath: string
): { nodes: MarkupNode[]; errors: CEError[]; bodyEngines: BodyEngine[]; normalizedBody?: string } {
  try {
    // s457 4a (S458 F7) — whitespace-dependent refusals judged on the body
    // text BEFORE normalizeTokenizedRaw, which strips the space before a `>`.
    const preNormalizeErrors = spacedGtHandlerRefusals(raw, filePath);
    const normalized = normalizeTokenizedRaw(raw);

    const reparsed = reparseSynthesizedFile(filePath + "#" + componentName, normalized);

    // §17.6.10 / §10.1 — the implied `lift`, re-applied HERE for the same reason
    // as at `emit-match.ts`'s arm-body site: this body was re-parsed from
    // `normalizeTokenizedRaw(raw)`, so the copy the CE-head pass desugared is
    // thrown away and a `const Card = <div>${ if (@on) { <p>a</p> } … }</>` body
    // dropped its branches while the identical interpolation OUTSIDE a component
    // rendered (measured: base and fix byte-identical, emitted HTML a bare
    // `<span data-scrml-logic>` anchor with no branch code, while the
    // explicit-`lift` twin rendered on both sides — a live asymmetry against the
    // equivalence §17.6.10 asserts). `normalized` IS the text the re-parsed spans
    // are relative to, so it is what the pass must be given.
    desugarImpliedLiftMarkupArms(reparsed.ast, normalized, filePath + "#" + componentName);

    // Collect ALL markup nodes from the parsed result (multi-root support)
    const markupNodes = reparsed.ast.nodes.filter(n => n && n.kind === "markup") as MarkupNode[];

    // Filter out W-PROGRAM-001, warnings, and native-parser info diagnostics
    // — they're expected for snippets / multi-root fragments / dropped Test
    // blocks and do not indicate parse failure.
    const realErrors = [...preNormalizeErrors, ...reparsed.errors.filter(
      (e) => e.severity !== "warning" && e.severity !== "info" && e.code !== "W-PROGRAM-001"
    )];

    // §51.0.K "one diagnostic per outermost engine" (s469-engine-in-row): every engine in a
    // component body is refused by parseComponentDef (E-COMPONENT-ENGINE-SCOPE), so mark each
    // one — the mark travels with every expanded copy — and the codegen engine-in-row
    // backstops (the component used inside an `<each>` row) do not refuse it a second time.
    const bodyEngines = collectBodyEngines(reparsed.ast);
    markEngineDeclsRefused(reparsed.ast, bodyEngines);

    return {
      nodes: markupNodes,
      errors: realErrors.map((e) => ({
        code: e.code,
        message: e.message,
        span: e.span,
        ...((e as any).structuralChainRefusal === true ? { structuralChainRefusal: true } : {}),
      })),
      // §15.13.5 / §51.0.K — engines declared inside the re-parsed body (both
      // the structural `engine-decl` form and the `${ <engine/> }` lift form).
      bodyEngines,
      normalizedBody: normalized,
    };
  } catch (e) {
    const err = e as Error;
    return {
      nodes: [],
      errors: [{
        code: "E-COMPONENT-021",
        message: err.message,
        span: { file: filePath, start: 0, end: 0, line: 1, col: 1 },
      }],
      bodyEngines: [],
    };
  }
}

/**
 * Parse a single component-def node into a registry entry.
 * Used by both same-file and cross-file component resolution.
 */
function parseComponentDef(
  def: ExtendedComponentDefNode,
  filePath: string,
  ceErrors: CEError[]
): { nodes: MarkupNode[]; propsDecl: PropDecl[] | null; defChildren: ASTNode[] } | null {
  const { name, raw, span, defChildren } = def;
  if (!name || !raw) return null;

  const { nodes, errors: allParseErrors, bodyEngines, normalizedBody: nb } = parseComponentBody(raw, name, filePath);
  const normalizedBody = nb ?? "";

  // S464 Q24 r2 (§17.6.10.1, review N3) — a statement-position element in the body is
  // refused by codegen (markup-statement-refusal.ts) at the span its LEAD carries; the
  // re-parse gave it a span in the normalized body (`comp.scrml#W:3:4`). Map each one
  // to the definition's own source position, as the other body diagnostics here are.
  {
    const defSpan = span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 };
    // The re-parse's span does not always address the normalized body (the native
    // parser numbers a NESTED function body from that body's own start), so the span
    // is trusted only when the text there is the element; otherwise the element is
    // found by its tag: the only `<tag` in the body, or the first at/after the span.
    const elementAt = (tag: string, start: unknown, end: unknown): [number | undefined, number | undefined] => {
      const opener = new RegExp(`<${tag.replace(/[^A-Za-z0-9:-]/g, "")}(?=[\\s/>])`, "g");
      if (typeof start === "number" && typeof end === "number" && end > start) {
        opener.lastIndex = 0;
        const head = normalizedBody.slice(start, end).trimStart();
        if (new RegExp(`^<${tag.replace(/[^A-Za-z0-9:-]/g, "")}(?=[\\s/>])`).test(head)) return [start, end];
      }
      const hits: number[] = [];
      let m: RegExpExecArray | null;
      while ((m = opener.exec(normalizedBody)) !== null) hits.push(m.index);
      if (hits.length === 0) return [undefined, undefined];
      const at = hits.length === 1 ? hits[0] : (hits.find((h) => typeof start === "number" && h >= start) ?? hits[0]);
      const close = normalizedBody.indexOf(`</${tag}>`, at);
      const selfClose = normalizedBody.indexOf("/>", at);
      const stop = close >= 0 ? close + tag.length + 3 : selfClose >= 0 ? selfClose + 2 : at + tag.length + 1;
      return [at, stop];
    };
    const seenNodes = new WeakSet<object>();
    const seenHandlerRefusals = new Set<string>();
    const visit = (n: unknown): void => {
      if (!n || typeof n !== "object" || seenNodes.has(n as object)) return;
      seenNodes.add(n as object);
      if (Array.isArray(n)) { for (const x of n) visit(x); return; }
      const rec = n as Record<string, any>;
      if (rec.kind === "html-fragment" && rec._markupLead) {
        const [s0, s1] = elementAt(String(rec._markupLead.tag ?? ""), rec.span?.start, rec.span?.end);
        rec._markupLead.span = bodyDiagnosticSourceSpan(defSpan, normalizedBody, s0, s1);
      } else if (rec.kind === "bare-expr" && rec.exprNode?.kind === "markup-value") {
        const [s0, s1] = elementAt(String(rec.exprNode?.node?.tag ?? ""), rec.span?.start, rec.span?.end);
        rec._refusalSpan = bodyDiagnosticSourceSpan(defSpan, normalizedBody, s0, s1);
      }
      // S464 Q24 r3 (R2-1) — an event handler in the body (`<button onclick=${ @n = 2⏎
      // <em>z</em> }>`) renders nothing: refuse its statement-position markup with the
      // handler fix, checked on a copy positioned at the handler text in the FILE (the
      // re-parse's spans address the normalized body).
      if (rec.kind === "markup" && Array.isArray(rec.attrs)) {
        const src = _currentFileSource;
        for (const a of rec.attrs) {
          if (!a || typeof a.name !== "string" || !isEventHandlerAttrName(a.name)) continue;
          const v = a.value;
          if (!v || v.kind !== "expr" || typeof v.raw !== "string" || v.raw.trim() === "") continue;
          if (!src || (defSpan.file && defSpan.file !== src.path)) continue;
          let raw = v.raw;
          let at = src.text.indexOf(raw, typeof defSpan.start === "number" ? defSpan.start : 0);
          if (at < 0) {
            // The normalized body re-spaced the value: map the value's own span to the
            // source, and read the handler text there (between its `${` and matching `}`).
            const mapped = bodyDiagnosticSourceSpan(defSpan, normalizedBody, v.span?.start, v.span?.end) as any;
            const open = typeof mapped?.start === "number" ? src.text.indexOf("${", mapped.start) : -1;
            if (open < 0 || open > (mapped.end ?? open) + 2) continue;
            let depth = 0;
            let k = open + 1;
            for (; k < src.text.length; k++) {
              const c = src.text[k];
              if (c === "{") depth++;
              else if (c === "}" && --depth === 0) break;
            }
            if (k >= src.text.length) continue;
            at = open + 2;
            raw = src.text.slice(at, k);
          }
          const lc = lineColAt(src.text, at);
          const copy = { kind: "expr", raw, span: { file: filePath, start: at, end: at + raw.length, line: lc.line, col: lc.col } };
          for (const e of handlerMarkupRefusals(copy, filePath) as any[]) {
            const key = `${e.code}@${(e.tabSpan ?? e.span)?.start}`;
            if (seenHandlerRefusals.has(key)) continue;
            seenHandlerRefusals.add(key);
            ceErrors.push(makeCEError(e.code, String(e.message).replace(/ \(line \d+, col \d+\)$/, ""), (e.tabSpan ?? e.span) as Span));
          }
        }
      }
      for (const k of Object.keys(rec)) if (k !== "span" && k !== "_markupLead") visit(rec[k]);
    };
    visit(nodes);
  }

  // §4.17 (S462) — scrml does not admit `<script>` / `<style>` at any position, a
  // component body included. The body is raw text until this re-parse, so this is
  // where its element nodes first exist; the structural check runs over them for
  // USED and UNUSED defs alike and reports each refused element as itself, at its
  // own source position (never as a "malformed body" E-COMPONENT-021). The node is
  // kept (neutralized) — codegen's backstop refuses any copy that reaches it.
  // The re-parse itself may already have refused the element (the native parser /
  // the block splitter skip it and report E-SCRIPT-001 / E-STYLE-001 without leaving
  // a node); those reports are kept too, mapped the same way, one per position.
  {
    const defSpan = span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 };
    const seen = new Set<string>();
    const report = (code: string, tag: string, start: number | undefined, end: number | undefined): void => {
      const at = bodyDiagnosticSourceSpan(defSpan, normalizedBody, start, end);
      const key = `${code}@${(at as { start?: number }).start ?? 0}`;
      if (seen.has(key)) return;
      seen.add(key);
      ceErrors.push(makeCEError(code, `${code}: ${refusedElementMessage(code, tag, `in component \`${name}\``)}`, at));
    };
    for (const site of collectRefusedElements(nodes)) report(site.code, site.tag, site.span?.start, site.span?.end);
    for (const e of allParseErrors) {
      if (e.code !== "E-SCRIPT-001" && e.code !== "E-STYLE-001") continue;
      report(e.code, e.code === "E-STYLE-001" ? "style" : "script", e.span?.start, e.span?.end);
    }
  }

  // S459 L2 — an attribute-level refusal (E-ATTR-001: a single-quoted value, which is not
  // an attribute-string delimiter) is reported under its OWN code, exactly as outside a
  // component; the attribute recovered as `absent`, so the body is not "malformed".
  // §17.1.2.2 (S469) — an `else` / `else-if=` on a structural element in the body
  // (ast-builder `refuseUnconsumedStructuralChainAttrs`, E-CTRL-001 / -002) is reported as
  // itself, at its own position: the body parsed, so it is not "malformed".
  const isStructuralChainRefusal = (e: any): boolean => e?.structuralChainRefusal === true;
  const forwardedRefusals = new Set<string>();
  for (const e of allParseErrors) {
    if (!isStructuralChainRefusal(e)) continue;
    const defSpan = span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 };
    const at = bodyDiagnosticSourceSpan(defSpan, normalizedBody, e.span?.start, e.span?.end) as any;
    forwardedRefusals.add(`${e.code}@${at?.start ?? 0}`);
    const line = typeof at?.line === "number" ? at.line : 0;
    ceErrors.push(makeCEError(
      e.code,
      `${String(e.message).replace(/\(line \d+\)/, `(line ${line})`)} (in component \`${name}\`)`,
      at,
    ));
  }
  // S469 round 2 — a `<slot>` in a component body carrying `if=` / `show=` / `else` /
  // `else-if=`. impl#1 does not place use-site children at a `<slot>` (§66.15.2 `<slot/>` is
  // the bootstrap's): it appends them after the body and emits `<slot>` as a plain element,
  // so the gate toggled an empty element while the children it was meant to gate rendered
  // anyway. Refused, wherever the `<slot>` sits (a chain member included).
  {
    const defSpan = span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 };
    const seenSlot = new Set<unknown>();
    const visitSlot = (v: unknown): void => {
      if (!v || typeof v !== "object" || seenSlot.has(v)) return;
      seenSlot.add(v);
      if (Array.isArray(v)) { for (const x of v) visitSlot(x); return; }
      const n = v as Record<string, unknown>;
      // §17.1 (S469 round 3) — a case-variant gate name on any body element (the native re-parse
      // runs no TAB pass; a buildAST re-parse's own report was forwarded above — not twice).
      if (typeof n.kind === "string" && Array.isArray(n.attrs) && !(n.kind === "markup" && typeof n.tag === "string" && /^[A-Z]/.test(n.tag))) {
        for (const a of n.attrs as Array<{ name?: unknown; span?: { start?: number; end?: number } }>) {
          const lower = a && gateAttrCaseVariant(a.name);
          if (!lower) continue;
          const at = bodyDiagnosticSourceSpan(defSpan, normalizedBody, a.span?.start, a.span?.end) as any;
          const key = `${GATE_ATTR_CASE_CODE}@${at?.start ?? 0}`;
          if (forwardedRefusals.has(key)) continue;
          forwardedRefusals.add(key);
          ceErrors.push(makeCEError(GATE_ATTR_CASE_CODE, `${gateAttrCaseMessage(String(a.name), lower)} (in component \`${name}\`)`, at));
        }
      }
      if (n.kind === "markup" && n.tag === "slot" && Array.isArray(n.attrs)) {
        for (const a of n.attrs as Array<{ name?: unknown; span?: { start?: number; end?: number } }>) {
          if (a && (a.name === "if" || a.name === "show" || a.name === "else" || a.name === "else-if")) {
            const d = rawOpenerGateDiagnostic(a.name as GateAttrName, "slot", `a component-body \`<slot>\``,
              `impl#1 appends use-site children after the component body rather than at \`<slot>\`; gate the use site instead (\`<div if=COND><${name}>…</></div>\`).`);
            ceErrors.push(makeCEError(d.code, `${d.message} (in component \`${name}\`)`,
              bodyDiagnosticSourceSpan(defSpan, normalizedBody, a.span?.start, a.span?.end)));
          }
        }
      }
      for (const k of Object.keys(n)) {
        if (k === "span" || k === "parent") continue;
        const c = n[k];
        if (c && typeof c === "object") visitSlot(c);
      }
    };
    visitSlot(nodes);
  }
  const parseErrors = allParseErrors.filter((e) => e.code !== "E-ATTR-001" && e.code !== "E-SCRIPT-001" && e.code !== "E-STYLE-001" && !isStructuralChainRefusal(e));
  for (const e of allParseErrors) {
    if (e.code !== "E-ATTR-001") continue;
    const defSpan = span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 };
    ceErrors.push(makeCEError(
      "E-ATTR-001",
      `${e.message.replace(/^E-ATTR-001:\s*/, "E-ATTR-001: ")} (in component \`${name}\`)`,
      // F3 — at the attribute value's own source position, not the definition's.
      // (the error's span addresses the normalized body the re-parse read).
      bodyDiagnosticSourceSpan(defSpan, normalizedBody, e.span?.start, e.span?.end),
    ));
  }

  // §15.13.5 / §51.0.K — a component body SHALL NOT instantiate an engine. Fire
  // E-COMPONENT-ENGINE-SCOPE per body engine (structural + lift forms), for both
  // USED and UNUSED component defs (parseComponentDef runs for every def). The
  // body engine is NOT hoisted into the file's machineDecls (it lives only in the
  // local re-parse), so emission stays unaffected — the loud reject fails the
  // build and emission is moot.
  for (const engine of bodyEngines) {
    ceErrors.push(makeComponentEngineScopeError(engine, name, filePath));
  }

  // s457 4a — a refused unquoted attribute value (the shared reader's
  // E-ATTR-UNQUOTED-OPERATOR / E-ATTR-MULTI-STATEMENT) is reported as itself,
  // anchored at the definition: the body DID parse (the value recovers as
  // `absent`), so failing the whole def as E-COMPONENT-021 would cascade into
  // E-COMPONENT-020 / -035 at every use site and bury the real cause.
  const ATTR_VALUE_REFUSALS = new Set(["E-ATTR-UNQUOTED-OPERATOR", "E-ATTR-MULTI-STATEMENT"]);
  for (const e of parseErrors) {
    if (!ATTR_VALUE_REFUSALS.has(e.code)) continue;
    ceErrors.push(makeCEError(
      e.code,
      `${e.message} (in component \`${name}\`)`,
      span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 },
    ));
  }
  const structuralParseErrors = parseErrors.filter((e) => !ATTR_VALUE_REFUSALS.has(e.code));

  if (structuralParseErrors.length > 0) {
    const parseErrors = structuralParseErrors;
    const defSpan = span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 };
    ceErrors.push(makeCEError(
      "E-COMPONENT-021",
      `E-COMPONENT-021: Component \`${name}\` has a malformed body that could not be re-parsed. ` +
      `Phase 1 supports self-closing and simple open-tag component definitions only. ` +
      `Parse error: ${parseErrors[0].message}`,
      defSpan,
    ));
    return null;
  }

  if (!nodes.length) return null;

  // §5.2 executable-sink rule (S456) — a quoted attribute in the component body whose `${…}` lands in
  // executable text (`onclick="go('${label}')"`, `href="javascript:…${x}"`, `srcdoc`). The
  // body is raw text until this re-parse, and expansion substitutes a prop into a quoted
  // attribute textually, so this is the only stage that sees what the author wrote. Runs
  // for USED and UNUSED defs alike; anchored at the definition (the re-parsed offsets are
  // relative to the body text). The refused attribute is stamped (`markReported`), and the
  // stamp travels with its expanded copies, so VP-3 does not report it again per instance.
  // An attribute whose DEFINITION text is not a sink (`href="${u}"`) is judged again by VP-3
  // on every expanded instance, AFTER the caller's prop text is substituted in.
  // S464 — every attribute in the body whose STATIC value is a sink (a quoted handler, a static
  // `srcdoc`, a static URL with an unadmitted scheme) is stamped with its own SOURCE position
  // (`_srcSpan`), mapped from the re-parsed body. The stamp travels with each expanded copy, so a
  // refusal is anchored where the author wrote it, once — whichever stage reports it (this
  // definition check, or VP-3 when a nested component call's attribute falls through onto the
  // callee's root).
  {
    const defSpan = span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 };
    const stack: unknown[] = [nodes];
    const seenNodes = new Set<object>();
    while (stack.length > 0) {
      const cur = stack.pop();
      if (!cur || typeof cur !== "object" || seenNodes.has(cur as object)) continue;
      seenNodes.add(cur as object);
      if (Array.isArray(cur)) { for (const c of cur) stack.push(c); continue; }
      const rec = cur as Record<string, unknown>;
      if (rec.kind === "markup" && Array.isArray(rec.attrs)) {
        for (const a of rec.attrs as AttrNode[]) {
          const v = a && (a.value as { kind?: string; value?: unknown } | undefined);
          if (!a || typeof a.name !== "string" || !v || v.kind !== "string-literal" || typeof v.value !== "string") continue;
          if (!isQuotedStaticHandler(a.name, v.value) &&
              classifyStaticExecutableAttr(a.name, v.value, { tag: rec.tag as string, attrs: rec.attrs as unknown[] }) === null) continue;
          const sp = a.span as Span | undefined;
          (a as { _srcSpan?: Span })._srcSpan = bodyDiagnosticSourceSpan(defSpan, normalizedBody, sp?.start, sp?.end);
        }
      }
      for (const k of Object.keys(rec)) {
        if (k === "span") continue;
        const v = rec[k];
        if (v && typeof v === "object") stack.push(v);
      }
    }
  }
  for (const e of collectExecutableSinkErrors(nodes, filePath, {
    where: `in component \`${name}\``,
    spanOverride: span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 },
    markReported: true,
  })) {
    const ceErr = makeCEError(e.code, e.message, e.span);
    // S457 — keep the attribute's identity so api.js drops a codegen backstop report of the same
    // attribute (the expanded copy's spans are the body's, not the definition's).
    (ceErr as { attrSinkKey?: string; attrSinkName?: string }).attrSinkKey = (e as { attrSinkKey?: string }).attrSinkKey;
    (ceErr as { attrSinkKey?: string; attrSinkName?: string }).attrSinkName = (e as { attrSinkName?: string }).attrSinkName;
    ceErrors.push(ceErr);
  }

  // Extract propsDecl from the primary (first) root element's `props` attribute
  const primaryNode = nodes[0];
  let propsDecl: PropDecl[] | null = null;
  if (primaryNode && Array.isArray(primaryNode.attrs)) {
    const propsAttr = primaryNode.attrs.find((a: AttrNode) => a && a.name === "props");
    if (propsAttr && propsAttr.value && propsAttr.value.kind === "props-block") {
      propsDecl = propsAttr.value.propsDecl as PropDecl[];
    }
  }

  // §14.9: Post-process — detect snippet-typed props and set isSnippet/snippetParamType
  if (propsDecl) {
    for (const decl of propsDecl) {
      // Set defaults if not present (PropDecl objects come from ast-builder parsePropsBlock)
      if (decl.isSnippet === undefined) decl.isSnippet = false;
      if (decl.snippetParamType === undefined) decl.snippetParamType = null;

      const trimType = decl.type.trim();
      // Normalize tokenized form: "snippet ( item : string )" → "snippet(item: string)"
      // The logic tokenizer inserts spaces around punctuation.
      const normalizedType = trimType.replace(/\s+/g, " ");
      const isSnippetBase = normalizedType === "snippet" || normalizedType === "snippet?";
      const snippetParenMatch = normalizedType.match(/^snippet\s*\((.+)\)$/);
      if (isSnippetBase || snippetParenMatch) {
        decl.isSnippet = true;
        if (snippetParenMatch) {
          const inner = snippetParenMatch[1].trim();
          const colonIdx = inner.indexOf(":");
          decl.snippetParamType = colonIdx !== -1 ? inner.slice(colonIdx + 1).trim() : inner.trim();
        }
        // snippet? makes the prop optional
        if (normalizedType === "snippet?") {
          decl.optional = true;
        }
      }
    }
  }

  // §15.11.1: E-COMPONENT-014 — bind prop declared with non-primitive type
  if (propsDecl) {
    const defSpan = def?.span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 };
    for (const decl of propsDecl) {
      if (decl.bindable && !BIND_PROP_PRIMITIVE_TYPES.has(decl.type)) {
        ceErrors.push(makeCEError(
          "E-COMPONENT-014",
          `E-COMPONENT-014: \`bind\` prop \`${decl.name}\` has type \`${decl.type}\` which is not a primitive type. ` +
          `\`bind\` props must be primitive types (\`string\`, \`number\`, \`boolean\`). ` +
          `To share structured data, declare \`${decl.name}: ${decl.type}\` (without \`bind\`) and use state projection (§15.11.2).`,
          defSpan,
        ));
      }
      // §15.11.4: W-COMPONENT-001 — function-typed prop (escape hatch warning).
      // Fires on the canonical arrow function-type prop (`() => void`, `(e) => T`),
      // single- or multi-line `props={...}`. block-splitter `scanAttributes` now tracks
      // bare `{` depth (block-splitter.js:1233-1241), so the `>` inside `=> ...` no longer
      // closes the opener early — the historical block that made this check vestigial is
      // closed. (Verified sPA-ss3: the diagnostic fires; the prior "will not fire" note
      // was stale.)
      if (isFunctionType(decl.type)) {
        ceErrors.push(makeCEError(
          "W-COMPONENT-001",
          `W-COMPONENT-001: Component \`${name}\` declares function-typed prop \`${decl.name}\`. ` +
          `In scrml, child-to-parent communication is typically handled by \`bind:\` (for simple state) ` +
          `or state projection (for structured data). Function props are an escape hatch — ` +
          `prefer the state-based mechanisms when possible.`,
          defSpan,
          "warning",
        ));
      }
    }
  }

  // Remove the `props` attribute from the stored primary node
  const storedPrimary = primaryNode && Array.isArray(primaryNode.attrs)
    ? { ...primaryNode, attrs: primaryNode.attrs.filter((a: AttrNode) => a && a.name !== "props") }
    : primaryNode;

  // Secondary nodes (index 1+) are stored verbatim — no props attr stripping needed
  const storedNodes: MarkupNode[] = [storedPrimary as MarkupNode, ...nodes.slice(1)];

  // §15.11.4 / §42.3.5 (S459 round 7) — an optional function prop is `fn | not` in the body;
  // a call of it must be absence-safe. Judged once per DEFINITION (used or not).
  if (propsDecl) {
    checkOptionalFnPropCalls(
      storedNodes, propsDecl, normalizedBody, span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 }, name, ceErrors,
    );
  }

  return { nodes: storedNodes, propsDecl, defChildren: defChildren || [] };
}

/**
 * S459 round 7 — §15.11.4: "An optional function-typed prop (declared with `?`) that is not
 * provided at the call site SHALL have value `not` inside the component body. The component
 * body SHALL guard against `not` before calling it; an unguarded call to a potentially-absent
 * function-typed prop SHALL be a compile error (E-TYPE-031 …)." "Guarded" is §42.3.5's
 * absence-safety, decided by THE §42 presence-narrowing reader (presence-narrowing.ts), the
 * same walker E-TYPE-046 uses for a `T | not` cell — so a prop is judged exactly as a
 * possibly-`not` cell is:
 *   (1) "Optional chaining the access itself — … `recv?.method(...)`" — `onGo?.()`;
 *   (2) "Narrowing … via any canonical presence-discrimination: the `if=` markup guard
 *       (§42.4), `given recv :> { ... }`, an `if (recv is not) return` / `is some`
 *       early-return, or a `match recv …` arm" — plus the `is some` / truthy consequent, the
 *       else of a negated test, a ternary consequent and a `&&` right operand.
 * Which identifiers ARE the prop is the expander's own one scope model: the body is
 * substituted with a unique marker per optional function prop (a local / parameter named
 * like the prop is never marked), and the narrowing walker tracks the markers.
 * Reported at each offending call (its source position, as for the body E-ATTR-001).
 */
const OPT_FN_MARK = "@__scrml_optfn__";
function checkOptionalFnPropCalls(
  nodes: MarkupNode[],
  propsDecl: PropDecl[],
  normalizedBody: string,
  defSpan: Span,
  componentName: string,
  ceErrors: CEError[],
): void {
  const optional = propsDecl.filter((d) => d.optional && !d.isSnippet && isFunctionType(d.type));
  if (optional.length === 0) return;
  const markerMap = new Map<string, ExprNode>(optional.map((d) => [
    d.name,
    { kind: "ident", name: OPT_FN_MARK + d.name, span: { file: defSpan.file ?? "", start: 0, end: 0, line: 1, col: 1 } } as unknown as ExprNode,
  ]));
  // A pure substitution pass: no prop-write / unsubstitutable bookkeeping.
  const prevCtx = _propWriteCtx;
  _propWriteCtx = null;
  let marked: ASTNode[];
  try {
    marked = nodes.map((n) => substituteProps(n as unknown as ASTNode, new Map<string, string>(), markerMap, new Set<string>()));
  } finally {
    _propWriteCtx = prevCtx;
  }
  // The body re-parse leaves attribute values as raw text (no `exprNode`, no handler
  // statement list — substitution rewrites raw text). Give the MARKED copy the trees TAB
  // would build, from the same parsers: handler values through the one handler statement
  // parser, every other expression value through the expression parser.
  // Substitution shares every unchanged subtree with the stored body, so the copy is made
  // private before anything is attached to it (the stored body must stay as re-parsed).
  try { marked = structuredClone(marked); } catch { return; }
  const parseAttrExprs = (n: unknown): void => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { for (const x of n) parseAttrExprs(x); return; }
    const r = n as Record<string, unknown>;
    if (r.kind === "markup" && Array.isArray(r.attrs)) {
      for (const a of r.attrs as AttrNode[]) {
        const v = a?.value as { kind?: string; raw?: string; exprNode?: ExprNode } | undefined;
        if (v && v.kind === "expr" && typeof v.raw === "string" && v.raw.includes(OPT_FN_MARK)) {
          // A handler value is a statement list (§5.2.3) — the type system's own check view
          // (`parseHandlerStatementsForCheck`: an arrow value yields its BODY); any other
          // value is one expression.
          // S462 round 6 (F6-3): a handler value that IS a function is recognised by the
          // expression parser (structurally) and kept as `exprNode` — the narrowing walk
          // reads it as the handler itself (its parameters structured, its body the
          // parser-delimited `bodyRaw`); only a statement-form value goes through the
          // handler statement parser.
          const isHandler = typeof a.name === "string" && isEventHandlerAttrName(a.name);
          let fnValue: ExprNode | null = null;
          if (isHandler) {
            try {
              let e = parseExprToNode(v.raw, defSpan.file ?? "", 0) as unknown as Record<string, unknown> | null;
              while (e && e.kind === "paren" && e.expr) e = e.expr as Record<string, unknown>;
              if (e && (e.kind === "lambda" || (e.kind === "escape-hatch" &&
                (e.nativeKind === "ArrowFunctionExpression" || e.nativeKind === "FunctionExpression")))) {
                fnValue = parseExprToNode(v.raw, defSpan.file ?? "", 0);
              }
            } catch { fnValue = null; }
          }
          const stmts = isHandler && !fnValue
            ? parseHandlerStatementsForCheck({ kind: "expr", raw: v.raw }, defSpan.file ?? "") : null;
          if (fnValue) v.exprNode = fnValue;
          else if (stmts) (v as unknown as Record<string, unknown>).handlerBlock = { stmts };
          else if (!v.exprNode) {
            try { const e = parseExprToNode(v.raw, defSpan.file ?? "", 0); if (e) v.exprNode = e; } catch { /* keep raw */ }
          }
        }
      }
    }
    for (const k of Object.keys(r)) { if (k !== "span" && r[k] && typeof r[k] === "object") parseAttrExprs(r[k]); }
  };
  parseAttrExprs(marked);
  const keyOf = (node: unknown): string | null => {
    const r = node as { kind?: string; name?: string } | undefined;
    return r && r.kind === "ident" && typeof r.name === "string" && r.name.startsWith(OPT_FN_MARK)
      ? r.name.slice(OPT_FN_MARK.length) : null;
  };
  // Item 2 (round 7) — each offending call is reported at its own source position. Spans
  // inside a re-parsed `${}` block are block-relative, so a call is placed through its
  // ANCHOR (the attribute value or logic block that holds it — body-relative spans): the
  // anchor's text is located in the source, then the call is the i-th call / member hop of
  // the prop inside it (i counted over every such use the walk meets in that anchor, guarded
  // or not, in walk order = source order).
  type Anchor = { start: number; end: number };
  const anchorOf = new WeakMap<object, Anchor>();
  const markAnchors = (n: unknown, anchor: Anchor | null): void => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { for (const x of n) markAnchors(x, anchor); return; }
    const r = n as Record<string, unknown>;
    let here = anchor;
    const sp = r.span as { start?: number; end?: number } | undefined;
    if (r.kind === "logic" && sp && typeof sp.start === "number" && typeof sp.end === "number") here = { start: sp.start, end: sp.end };
    if (here) anchorOf.set(r, here);
    if (r.kind === "markup" && Array.isArray(r.attrs)) {
      for (const at of r.attrs as AttrNode[]) {
        const v = at?.value as unknown as Record<string, unknown> | undefined;
        const vs = v?.span as { start?: number; end?: number } | undefined;
        markAnchors(v, v && vs && typeof vs.start === "number" && typeof vs.end === "number" ? { start: vs.start, end: vs.end } : here);
      }
    }
    for (const k of Object.keys(r)) {
      if (k === "span" || k === "attrs") continue;
      if (r[k] && typeof r[k] === "object") markAnchors(r[k], here);
    }
  };
  markAnchors(marked, null);
  let lastAnchor: Anchor | null = null;
  const usesPerAnchor = new Map<Anchor, number>();
  const offending: Array<{ prop: string; anchor: Anchor | null; index: number }> = [];
  walkBodyNarrowed(marked as unknown[], new Set<string>(), defSpan, {
    receiverKey: keyOf,
    givenKey: (v: string) => (optional.some((d) => d.name === v) ? v : null),
    onExpr: (n, present) => {
      const a = anchorOf.get(n);
      if (a) lastAnchor = a;
      // A call of the prop (`onGo()`) or a member hop through it (`onGo.call()`) that is
      // not optional-chained and not under a narrowing that proves it present.
      const recv = n.kind === "call" ? n.callee : n.kind === "member" ? n.object : null;
      const k = recv ? keyOf(recv) : null;
      if (!k) return;
      const anchor = lastAnchor;
      const index = anchor ? (usesPerAnchor.get(anchor) ?? 0) : 0;
      if (anchor) usesPerAnchor.set(anchor, index + 1);
      if (n.optional !== true && !present.has(k)) offending.push({ prop: k, anchor, index });
    },
    // A block-bodied arrow the parser kept as an escape hatch: its statements, parsed by the
    // one handler statement parser (tokenizeLogic + parseLogicBody).
    expandOpaque: (n) => blockArrowStatements(n),
    // S462 (§42.3.5) — a write to the narrowed prop ends its narrowing; here only a direct
    // assignment is read as one. A call is NOT read as ending it — not because a call
    // cannot rebind the prop (a closure can: `const z = () => { onGo = not }; z()`), but
    // because EVERY write of a prop in the body, wherever it stands, is already refused as
    // E-COMPONENT-PROP-WRITE, so no compiling program reaches such a call.
    endsAt: (n) => {
      // The marker is `@`-spelled, so a substituted `onGo = …` statement parses as the
      // reactive-assignment form (`state-decl` / `reactive-assign`); in an expression it
      // is an `assign`.
      const k = n.kind === "assign" ? keyOf(n.target)
        : n.kind === "state-decl" && typeof n.name === "string" ? keyOf({ kind: "ident", name: "@" + n.name })
        : n.kind === "reactive-assign" && typeof n.target === "string" ? keyOf({ kind: "ident", name: "@" + n.target })
        : null;
      return k ? [k] : null;
    },
  });
  const seen = new Set<string>();
  for (const o of offending) {
    const at = locatePropUse(defSpan, normalizedBody, o.anchor, o.prop, o.index);
    const key = `${o.prop}@${at.start}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const decl = optional.find((d) => d.name === o.prop);
    ceErrors.push(makeCEError(
      "E-TYPE-031",
      `E-TYPE-031: the body of \`<${componentName}>\` calls its optional function prop \`${o.prop}\` ` +
      `(\`${o.prop}?: ${decl?.type ?? "fn"}\`) without an absence check — cannot call a value of type ` +
      `\`fn | not\` (§15.11.4). Make the call absence-safe (§42.3.5): \`${o.prop}?.()\`, ` +
      `\`if (${o.prop}) { ${o.prop}() }\`, \`if (${o.prop} is not) return\`, or an \`if=${o.prop}\` guard on ` +
      `the element — or make the prop required.`,
      at,
    ));
  }
}

/** The source span of the `index`-th call / member use of `prop` inside `anchor`. */
function locatePropUse(defSpan: Span, normalizedBody: string, anchor: { start: number; end: number } | null, prop: string, index: number): Span {
  const region = anchor ? locateNormalizedInSource(defSpan, normalizedBody, anchor.start, anchor.end) : null;
  const src = _currentFileSource;
  if (!region || !src) return region ?? defStartSpan(defSpan);
  const esc = prop.replace(/[$]/g, "\\$");
  const re = new RegExp(`(?<![\\w$.@])${esc}\\s*(?:\\?\\.\\s*)?[(.]`, "g");
  const text = src.text.slice(region.start ?? 0, region.end ?? 0);
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text)) !== null) {
    if (i === index) {
      const s0 = (region.start ?? 0) + m.index;
      const { line, col } = lineColAt(src.text, s0);
      return { file: src.path, start: s0, end: s0 + prop.length, line, col };
    }
    i++;
  }
  return region;
}

/**
 * The statements of an arrow the parser kept as an escape hatch (a block-bodied arrow), by
 * the type system's own check view — an arrow yields its BODY (`parseHandlerStatementsForCheck`).
 */
function blockArrowStatements(n: Record<string, unknown>): unknown[] | null {
  // S462 round 6 (F6-3): the parser's structured params + delimited body (one expansion,
  // shared with the E-TYPE-046 walk) — no raw-text arrow scan, so several / default / rest
  // parameters are read like any other.
  return escapeHatchBodyStatements(n, "");
}


function buildComponentRegistry(
  componentDefs: ExtendedComponentDefNode[],
  filePath: string,
  ceErrors: CEError[]
): Map<string, RegistryEntry> {
  const registry = new Map<string, RegistryEntry>();

  for (const def of componentDefs) {
    if (!def || def.kind !== "component-def") continue;

    const result = parseComponentDef(def, filePath, ceErrors);
    if (!result) continue;

    // §14.9: derive snippetProps map from propsDecl
    const snippetProps = new Map<string, PropDecl>();
    if (result.propsDecl) {
      for (const decl of result.propsDecl) {
        if (decl.isSnippet) snippetProps.set(decl.name, decl);
      }
    }

    registry.set(def.name, {
      nodes: result.nodes,
      defSpan: def.span,
      propsDecl: result.propsDecl,
      defChildren: result.defChildren,
      snippetProps,
    });
  }

  return registry;
}

// ---------------------------------------------------------------------------
// Prop substitution
// ---------------------------------------------------------------------------

/**
 * Apply prop substitutions to a cloned markup node tree.
 *
 * For Phase 1, props are the caller's attribute values. They are substituted
 * into the expanded markup by replacing occurrences of `${propName}` in
 * string-literal attribute values and text node content.
 */
function applyPropSubstitutions(text: string, props: Map<string, string>): string {
  if (props.size === 0) return text;
  return text.replace(/\$\{([^}]+)\}/g, (match: string, name: string) => {
    const trimmed = name.trim();
    return props.has(trimmed) ? (props.get(trimmed) as string) : match;
  });
}

/**
 * g-each-inline-component-prop-member-unsubstituted (Approach B, step 1).
 *
 * Substitute prop references that appear as LEADING identifiers inside the
 * `${...}` interpolation segments of a string-literal markup-attr value. The
 * whole-prop-name pass (`applyPropSubstitutions`) only rewrites a bare `${load}`;
 * this handles `${load.id}` (member-access base) and `${cls(status)}` (call arg)
 * by applying the same leading-identifier discipline as `substitutePropsInRawExpr`
 * to each segment's interior text — `load`->`l`, `status`->`load.status`, leaving
 * `.id` / `.status` tails, sigil members, and longer-identifier substrings alone.
 *
 * Literal (non-`${}`) text is left untouched: a class string `"pill rounded"` is
 * not an expression and must not have a word that happens to match a prop name
 * rewritten. Only `${...}` interiors are expression context.
 */
/**
 * S458 "D1" — the props whose TEXT may be spliced whole into a quoted attribute.
 *
 * `applyPropSubstitutions` replaces a whole `${name}` segment of a QUOTED attribute by
 * the prop's text. That is correct only for a literal value (`"lit"` → `/p/lit`); a
 * reactive / expression value spliced as text becomes its SOURCE spelling (`/p/@u`,
 * `/p/r.url` — g-component-prop-in-quoted-attr-substitutes-source-text-s456), so such a
 * prop stays an interpolation and is substituted structurally inside its segment
 * (`substituteInterpSegments`). A prop is EXPRESSION-valued when the caller wrote a
 * `variable-ref` / `expr` / `call-ref` value (a `bind:` prop included); a caller string
 * literal, a declared default and an absent optional's fill are literal (byte-identical
 * to before). Built once per expansion (`expandComponentNode`) and registered against
 * that expansion's ExprNode map; `substituteProps` looks it up.
 */
interface AttrTextPropMaps { literal: Map<string, string>; }
const attrTextPropMapsByExprMap = new WeakMap<Map<string, ExprNode>, AttrTextPropMaps>();
function registerAttrTextPropMaps(
  props: Map<string, string>,
  propExprMap: Map<string, ExprNode>,
  callerAttrs: AttrNode[],
): void {
  const expressionValued = new Set<string>();
  for (const a of callerAttrs ?? []) {
    if (!a || !a.name || !a.value) continue;
    const k = a.value.kind;
    if (k === "variable-ref" || k === "expr" || k === "call-ref") {
      expressionValued.add(a.name.startsWith("bind:") ? a.name.slice(5) : a.name);
    }
  }
  const literal = new Map<string, string>();
  for (const [name, value] of props.entries()) {
    if (!expressionValued.has(name)) literal.set(name, value);
  }
  attrTextPropMapsByExprMap.set(propExprMap, { literal });
  stringPropsByExprMap.set(propExprMap, props);
}

/**
 * S458 (fourth round) — the string `props` map of the expansion an ExprNode map belongs
 * to, so the statement walker (which carries only the ExprNode map and a shadow set) can
 * hand markup it meets — a `lift <li>…</li>` target, a markup child of an `if` / `for`
 * body — to `substituteProps` with the SAME scope.
 */
const stringPropsByExprMap = new WeakMap<Map<string, ExprNode>, Map<string, string>>();

/**
 * S458 (fourth round) — the prop maps as seen inside a scope where `shadow` names are
 * bound (a loop / each binder, a local, a parameter): the shadowed props are simply ABSENT,
 * so no substitution path below — markup text, attribute values, nested logic, nested
 * `<each>` — can rewrite them. Unchanged maps are returned as-is.
 */
function scopedPropMaps(
  props: Map<string, string>,
  propExprMap: Map<string, ExprNode> | undefined,
  shadow: Iterable<string>,
): { props: Map<string, string>; propExprMap: Map<string, ExprNode> | undefined } {
  const hidden = [...shadow].filter((n) => props.has(n) || (propExprMap?.has(n) ?? false));
  if (hidden.length === 0) return { props, propExprMap };
  const drop = new Set(hidden);
  const p2 = new Map([...props].filter(([k]) => !drop.has(k)));
  if (!propExprMap) return { props: p2, propExprMap };
  const e2 = new Map([...propExprMap].filter(([k]) => !drop.has(k)));
  const literal = attrTextPropMaps(props, propExprMap).literal;
  attrTextPropMapsByExprMap.set(e2, { literal: new Map([...literal].filter(([k]) => !drop.has(k))) });
  stringPropsByExprMap.set(e2, p2);
  return { props: p2, propExprMap: e2 };
}

/** Substitute props in a markup node met by the statement walker, under its shadow set. */
function substitutePropsInMarkupFromStmt(
  node: ASTNode,
  propExprMap: Map<string, ExprNode>,
  shadowed: Set<string>,
): ASTNode {
  const props = stringPropsByExprMap.get(propExprMap) ?? new Map<string, string>();
  const scoped = scopedPropMaps(props, propExprMap, shadowed);
  // S459 round 6 (F1) — the markup gets its OWN scope, seeded from the statement's shadow
  // set: a `${}` nested inside lifted markup declares into it, and its later siblings (and
  // their handlers) see the local — the same one-scope rule as the component body.
  return substituteProps(node, scoped.props, scoped.propExprMap, new Set(shadowed));
}
function attrTextPropMaps(props: Map<string, string>, propExprMap?: Map<string, ExprNode>): AttrTextPropMaps {
  const registered = propExprMap ? attrTextPropMapsByExprMap.get(propExprMap) : undefined;
  return registered ?? { literal: props };
}

/**
 * S458 F1 — substitute the prop references inside every `${…}` segment of a QUOTED
 * attribute value (or a template literal), each segment through the ONE structural
 * substituter (`substituteExprText`). Literal text outside `${…}` is never touched.
 */
function substituteInterpSegments(
  text: string,
  propExprMap: Map<string, ExprNode> | undefined,
  shadowed: Set<string> = new Set(),
): string {
  if (!propExprMap || propExprMap.size === 0 || !text.includes("${")) return text;
  return rewriteTemplateInterpolations(text, propExprMap, shadowed);
}

/**
 * S458 F1 — THE structural prop substituter for expression TEXT (Project Rule 7:
 * don't ask the text what the tree already knows).
 *
 * The text is parsed with scrml's own expression parser; every identifier node that
 * names a prop (and is not shadowed) is replaced by the caller's expression NODE in
 * one simultaneous pass (`substitutePropsInExprNode` never re-scans a substituted
 * node, so a caller's own `label` inside `href=${"/x/" + label}` is not captured),
 * string / template-literal content is never touched, and the result is re-emitted
 * from the tree, so precedence is structural (`n * 2` with `n=${@a + 1}` →
 * `(@a + 1) * 2`). Unchanged text is returned verbatim (no re-formatting churn).
 *
 * When the expression parser leaves the WHOLE text as an escape hatch (a block-bodied
 * arrow `() => { … }`), the text is substituted on its parsed JS tree with a scope model
 * (`substitutePropsInJsSource`). Text that parses neither way — or that the expression
 * parser read only a PREFIX of (`n + 'it's'` stops at `'it'`) — is never rewritten: a
 * prop it references is refused (`noteUnsubstitutable`), the rest is returned verbatim.
 * There is no text-scanning substitution.
 */
function substituteExprText(
  text: string,
  propExprMap: Map<string, ExprNode>,
  shadowed: Set<string>,
): string {
  if (!text || propExprMap.size === 0) return text;
  let parsed: ExprNode | null = null;
  try { parsed = parseExprToNode(text, "", 0); } catch { parsed = null; }
  if (parsed && hasLostTrailingContent(parsed)) parsed = null;
  if (parsed && parsed.kind !== "escape-hatch") {
    try {
      const before = emitStringFromTree(parsed);
      const after = emitStringFromTree(substitutePropsInExprNode(parsed, propExprMap, shadowed));
      return after === before ? text : after;
    } catch { parsed = null; }
  }
  return substituteJsTextOrRefuse(text, false, propExprMap, shadowed);
}

/**
 * S458 (third round) — substitute props in JS-shaped source text on its PARSED tree
 * (`substitutePropsInJsSource`: scope model, Identifier references only, exact node
 * offsets). A text that does not parse is returned unchanged, and every prop it
 * references is recorded as UNSUBSTITUTABLE (refused at the end of the expansion).
 */
/** Every identifier NAME an ExprNode tree references (lambda parameters not excluded). */
function exprNodeIdentNames(node: unknown, out: string[] = []): string[] {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) { for (const x of node) exprNodeIdentNames(x, out); return out; }
  const r = node as Record<string, unknown>;
  if (r.kind === "ident" && typeof r.name === "string") out.push(r.name);
  for (const k of Object.keys(r)) {
    if (k === "span") continue;
    const v = r[k];
    if (v && typeof v === "object") exprNodeIdentNames(v, out);
  }
  return out;
}

function substituteJsTextOrRefuse(
  text: string,
  asProgram: boolean,
  propExprMap: Map<string, ExprNode>,
  shadowed: Set<string>,
): string {
  if (!text || propExprMap.size === 0) return text;
  const hooks = {
    replacementFor: (name: string) => {
      const node = propExprMap.get(name);
      if (!node) return null;
      const s = emitStringFromTree(node);
      // A PRIMARY expression keeps its own shape (an assignment target `@cell = …` must
      // stay one); every other value — an operator expression, a number (`5.x` would not parse),
      // the absence literal `not` (`not()` would lower as the `not` OPERATOR, S459 r7) — is
      // grouped so it keeps its own meaning and precedence where it lands.
      const primary = node.kind === "ident" || node.kind === "member" || node.kind === "call"
        || node.kind === "index" || node.kind === "array"
        || (node.kind === "lit" && !["number", "not", "null", "undefined"].includes(String((node as LitExpr).litType)));
      return primary ? s : `(${s})`;
    },
    onWrite: (name: string) => notePropWrite(name),
  };
  // A handler value may be a STATEMENT (`if (@r > 0) act()`), not an expression.
  const out = substitutePropsInJsSource(text, asProgram, shadowed, hooks)
    ?? (asProgram ? null : substitutePropsInJsSource(text, true, shadowed, hooks));
  if (out !== null) return out;
  const referenced = propNamesReferencedInUnparsedText(text, (n) => !shadowed.has(n) && propExprMap.has(n));
  for (const name of referenced) noteUnsubstitutable(name, text);
  return text;
}

/**
 * F-COMPONENT-004: Build a parallel map of prop name → ExprNode form of the prop value.
 *
 * For each caller-side attribute value:
 *  - string-literal `name="Alice"` → LitExpr { litType: "string", value: "Alice", raw: "\"Alice\"" }
 *  - variable-ref `name=@user`     → IdentExpr { name: "@user" } (parsed from the raw text)
 *  - declared default (raw text)   → parseExprToNode(default)
 *  - "null" optional default       → LitExpr { litType: "not", raw: "null" }
 *    (S90 M-7C-D-12 Track 1: canonical `litType:"not"` discriminator; `raw`
 *    preserves source-token provenance.)
 *
 * The ExprNode form is used by `substitutePropsInExprNode` to replace IdentExpr
 * references inside logic-block bodies with the typed prop value (rather than
 * raw text substitution, which would mangle string values into bare identifiers).
 */
function buildPropExprMap(
  props: Map<string, string>,
  callerAttrs: AttrNode[],
  propsDecl: PropDecl[] | null,
  filePath: string,
  fallbackSpan: Span,
): Map<string, ExprNode> {
  const out = new Map<string, ExprNode>();

  const exprSpan: ExprSpan = {
    file: filePath,
    start: fallbackSpan.start ?? 0,
    end: fallbackSpan.end ?? 0,
    line: 1,
    col: 1,
  };

  // Index attrs by name for type lookup
  const attrByName = new Map<string, AttrNode>();
  for (const a of callerAttrs ?? []) {
    if (a && a.name) attrByName.set(a.name, a);
  }

  for (const [name, value] of props.entries()) {
    const attr = attrByName.get(name);
    if (attr && attr.value) {
      if (attr.value.kind === "string-literal") {
        // Treat as a JS string literal
        out.set(name, {
          kind: "lit",
          span: exprSpan,
          raw: JSON.stringify(value),
          value: value,
          litType: "string",
        } satisfies LitExpr);
        continue;
      }
      if (attr.value.kind === "variable-ref") {
        // Use the prebuilt ExprNode if present, else synthesize an IdentExpr
        const pre = (attr.value as { exprNode?: ExprNode }).exprNode;
        if (pre) {
          out.set(name, pre);
        } else {
          out.set(name, {
            kind: "ident",
            span: exprSpan,
            name: value,
          } satisfies IdentExpr);
        }
        continue;
      }
      if (attr.value.kind === "expr") {
        const pre = (attr.value as { exprNode?: ExprNode }).exprNode;
        if (pre) {
          out.set(name, pre);
          continue;
        }
        // Fall through to parse-the-text path
      }
    }
    // Default-value path or fallback: parse the raw text as an expression.
    // §42 absence canon (S90 M-7C-D-12 Track 1): the `null` default text
    // synthesizes a canonical `litType:"not"` LitExpr with `raw:"null"`
    // to preserve source-token provenance. The deprecated `"null"` variant
    // is no longer manufactured.
    if (value === "null") {
      out.set(name, {
        kind: "lit",
        span: exprSpan,
        raw: "null",
        value: null,
        litType: "not",
      } satisfies LitExpr);
      continue;
    }
    try {
      const parsed = parseExprToNode(value, filePath, exprSpan.start);
      out.set(name, parsed);
    } catch (_e) {
      // Worst case: treat as opaque escape-hatch (the caller-side text)
      out.set(name, {
        kind: "escape-hatch",
        span: exprSpan,
        nativeKind: "PropDefaultParseFailure",
        raw: value,
      } satisfies EscapeHatchExpr);
    }
  }

  // g-each-component-body-invalid-js (STEP 2-B): EXPRESSION-valued props are not
  // collected into the string `props` map above — the props-building loop in
  // expandComponentNode only records `string-literal` + `variable-ref`. A nested
  // / re-parsed component opener carries `call-ref` (`<Badge s=fmt(n)/>`) or a
  // member chain (`<LoadStatusBadge status=load.status/>`) as the attr value, so
  // the loop above never substitutes them: the prop name leaks bare into the
  // component body (`label(s)` / `statusLabel(status)`) → E-SCOPE-001 on the
  // `<each>` path / latent runtime ReferenceError on the Tier-0 `${for…lift}`
  // path. Build the missing ExprNodes directly from the attr value here.
  for (const attr of callerAttrs ?? []) {
    if (!attr || !attr.name || attr.name === "class") continue;
    if (out.has(attr.name)) continue;                                   // already handled above
    if (propsDecl && !propsDecl.some((p) => p.name === attr.name)) continue; // declared props only
    const v = attr.value as (typeof attr.value & {
      kind?: string; name?: string; raw?: string; value?: string;
      exprNode?: ExprNode; argExprNodes?: ExprNode[];
    }) | undefined;
    if (!v) continue;
    let exprNode: ExprNode | null = null;
    if (v.kind === "call-ref" && typeof v.name === "string") {
      exprNode = {
        kind: "call",
        span: exprSpan,
        callee: { kind: "ident", span: exprSpan, name: v.name } satisfies IdentExpr,
        args: (v.argExprNodes ?? []) as (ExprNode | SpreadExpr)[],
        optional: false,
      } satisfies CallExpr;
    } else if (v.exprNode) {
      exprNode = v.exprNode;
    } else {
      const text = v.raw ?? v.value ?? v.name;
      if (typeof text === "string" && text.length > 0) {
        try { exprNode = parseExprToNode(text, filePath, exprSpan.start); } catch { exprNode = null; }
      }
    }
    if (exprNode) out.set(attr.name, exprNode);
  }
  return out;
}

/**
 * F-COMPONENT-004: Walk an ExprNode tree and substitute identifier references
 * to declared props with their typed ExprNode form. Returns a new tree.
 *
 * Shadowing rules:
 *  - LambdaExpr: parameter names shadow props inside the lambda body.
 *  - LambdaExpr block body: local declarations shadow props from that point on.
 *  - The `shadowed` set is a copy-on-grow Set tracked through scope boundaries.
 *
 * MemberExpr: only the leftmost identifier is a candidate; `name.length`
 * substitutes `name` (the object) but leaves `.length` (the property string) alone.
 *
 * EscapeHatchExpr: not walked (opaque). Templates may carry interpolations as
 * EscapeHatchExpr (TemplateLiteral) — we re-parse via parseExprToNode if it
 * appears to contain a `${...}` segment referencing a prop, but keep the original
 * tree if re-parse fails.
 */
/**
 * S458 F2 — which props a component body may WRITE during the expansion in progress.
 *
 * §15.11.1: "A bindable prop declares that the component may write back to the
 * caller's reactive variable through this channel"; §15.13.2: non-`bind` props are
 * "captured once at mount". So a body write is legal only for a prop the CALLER bound
 * with `bind:prop=@cell` — decided by the caller's attribute, never by whether the
 * substituted expression happens to be an `@ident`. Any other written prop is recorded
 * and `expandComponentNode` refuses it. Set only while `expandComponentNode`
 * substitutes (CE is single-file, non-reentrant per expansion); `null` elsewhere.
 */
let _propWriteCtx: {
  declared: Set<string>;
  bound: Set<string>;
  written: Set<string>;
  /** S458 third round — props referenced in text that could not be parsed (prop → that text). */
  unsubstitutable: Map<string, string>;
} | null = null;
function notePropWrite(name: string): void {
  if (!_propWriteCtx) return;
  if (_propWriteCtx.declared.has(name) && !_propWriteCtx.bound.has(name)) _propWriteCtx.written.add(name);
}
function noteUnsubstitutable(name: string, text: string): void {
  if (!_propWriteCtx) return;
  if (!_propWriteCtx.unsubstitutable.has(name)) _propWriteCtx.unsubstitutable.set(name, text);
}
function noteWriteTarget(target: ExprNode, propExprMap: Map<string, ExprNode>, shadowed: Set<string>): void {
  if (target && target.kind === "ident") {
    const nm = (target as IdentExpr).name;
    if (!shadowed.has(nm) && propExprMap.has(nm)) notePropWrite(nm);
  }
}

function substitutePropsInExprNode(
  node: ExprNode,
  propExprMap: Map<string, ExprNode>,
  shadowed: Set<string>,
): ExprNode {
  if (!node) return node;
  switch (node.kind) {
    case "ident": {
      const ident = node as IdentExpr;
      if (shadowed.has(ident.name)) return ident;
      const sub = propExprMap.get(ident.name);
      if (sub) return sub;
      return ident;
    }
    case "lit": {
      const lit = node as LitExpr;
      // Template literals may contain `${...}` interpolations referencing props.
      // We re-parse the raw template text with prop-name substitutions applied
      // to identifier references inside each `${...}` segment.
      if (lit.litType === "template" && typeof lit.raw === "string" && lit.raw.includes("${")) {
        const rewritten = rewriteTemplateInterpolations(lit.raw, propExprMap, shadowed);
        if (rewritten !== lit.raw) {
          return { ...lit, raw: rewritten } satisfies LitExpr;
        }
      }
      return lit;
    }
    case "sql-ref":
    case "input-state-ref":
      return node;
    case "escape-hatch": {
      const eh = node as EscapeHatchExpr;
      // Template-literal-shaped escape hatches: rewrite interpolations
      if (eh.nativeKind === "TemplateLiteral" && typeof eh.raw === "string" && eh.raw.includes("${")) {
        const rewritten = rewriteTemplateInterpolations(eh.raw, propExprMap, shadowed);
        if (rewritten !== eh.raw) {
          return { ...eh, raw: rewritten } satisfies EscapeHatchExpr;
        }
      }
      // S458 F4 (third round) — every other escape hatch (a block-bodied arrow or function
      // expression `x => { … }`, which codegen emits from `raw`; a text the parser could not
      // structure) is substituted on its PARSED JS tree with a scope model — locals,
      // parameters (destructured too), `for (let …)` binders, object keys, member names,
      // string / regex / comment content are never rewritten. A raw that does not parse is
      // left as written and a prop it references is refused.
      if (eh.nativeKind !== "TemplateLiteral" && typeof eh.raw === "string" && eh.raw.trim() !== "") {
        const rewritten = substituteJsTextOrRefuse(eh.raw, false, propExprMap, shadowed);
        if (rewritten !== eh.raw) return { ...eh, raw: rewritten } satisfies EscapeHatchExpr;
      }
      return eh;
    }
    case "array": {
      const n = node as ArrayExpr;
      const newEls = n.elements.map((el) => substitutePropsInExprNode(el as ExprNode, propExprMap, shadowed) as (ExprNode | SpreadExpr));
      return { ...n, elements: newEls } satisfies ArrayExpr;
    }
    case "object": {
      const n = node as ObjectExpr;
      const newProps = n.props.map((prop) => {
        if (prop.kind === "prop") {
          const newKey = typeof prop.key === "string"
            ? prop.key
            : substitutePropsInExprNode(prop.key as ExprNode, propExprMap, shadowed);
          const newValue = substitutePropsInExprNode(prop.value, propExprMap, shadowed);
          return { ...prop, key: newKey, value: newValue };
        }
        if (prop.kind === "shorthand") {
          // Shorthand `{ x }` is both key and value reference. If `x` is a prop,
          // expand to `{ x: <propValue> }`.
          if (!shadowed.has(prop.name) && propExprMap.has(prop.name)) {
            return {
              kind: "prop",
              key: prop.name,
              value: propExprMap.get(prop.name) as ExprNode,
              computed: false,
              span: prop.span,
            } as typeof prop & { kind: "prop" };
          }
          return prop;
        }
        if (prop.kind === "spread") {
          return { ...prop, argument: substitutePropsInExprNode(prop.argument, propExprMap, shadowed) };
        }
        return prop;
      });
      return { ...n, props: newProps } satisfies ObjectExpr;
    }
    case "spread": {
      const n = node as SpreadExpr;
      return { ...n, argument: substitutePropsInExprNode(n.argument, propExprMap, shadowed) } satisfies SpreadExpr;
    }
    case "unary": {
      const n = node as UnaryExpr;
      if (n.op === "++" || n.op === "--") noteWriteTarget(n.argument, propExprMap, shadowed);
      return { ...n, argument: substitutePropsInExprNode(n.argument, propExprMap, shadowed) } satisfies UnaryExpr;
    }
    case "binary": {
      const n = node as BinaryExpr;
      return {
        ...n,
        left: substitutePropsInExprNode(n.left, propExprMap, shadowed),
        right: substitutePropsInExprNode(n.right, propExprMap, shadowed),
      } satisfies BinaryExpr;
    }
    case "assign": {
      const n = node as AssignExpr;
      noteWriteTarget(n.target, propExprMap, shadowed);
      return {
        ...n,
        target: substitutePropsInExprNode(n.target, propExprMap, shadowed),
        value: substitutePropsInExprNode(n.value, propExprMap, shadowed),
      } satisfies AssignExpr;
    }
    case "ternary": {
      const n = node as TernaryExpr;
      return {
        ...n,
        condition: substitutePropsInExprNode(n.condition, propExprMap, shadowed),
        consequent: substitutePropsInExprNode(n.consequent, propExprMap, shadowed),
        alternate: substitutePropsInExprNode(n.alternate, propExprMap, shadowed),
      } satisfies TernaryExpr;
    }
    case "member": {
      const n = node as MemberExpr;
      // Only walk `object`; `property` is a static name string (not a binding).
      return { ...n, object: substitutePropsInExprNode(n.object, propExprMap, shadowed) } satisfies MemberExpr;
    }
    case "index": {
      const n = node as IndexExpr;
      return {
        ...n,
        object: substitutePropsInExprNode(n.object, propExprMap, shadowed),
        index: substitutePropsInExprNode(n.index, propExprMap, shadowed),
      } satisfies IndexExpr;
    }
    case "call": {
      const n = node as CallExpr;
      return {
        ...n,
        callee: substitutePropsInExprNode(n.callee, propExprMap, shadowed),
        args: n.args.map((a) => substitutePropsInExprNode(a as ExprNode, propExprMap, shadowed) as (ExprNode | SpreadExpr)),
      } satisfies CallExpr;
    }
    case "new": {
      const n = node as NewExpr;
      return {
        ...n,
        callee: substitutePropsInExprNode(n.callee, propExprMap, shadowed),
        args: n.args.map((a) => substitutePropsInExprNode(a as ExprNode, propExprMap, shadowed) as (ExprNode | SpreadExpr)),
      } satisfies NewExpr;
    }
    case "lambda": {
      const n = node as LambdaExpr;
      // Parameter shadowing: extend shadowed set with all param names for the lambda body.
      // Default values evaluate in the OUTER scope (not shadowed by params).
      const newParams = n.params.map((p) => {
        if (p.defaultValue) {
          return { ...p, defaultValue: substitutePropsInExprNode(p.defaultValue, propExprMap, shadowed) };
        }
        return p;
      });
      const innerShadowed = new Set(shadowed);
      // Every name every parameter binds, destructured ones included (binding-names.ts).
      declareIn(innerShadowed, n.params);
      let newBody: LambdaExpr["body"];
      if (n.body.kind === "expr") {
        newBody = { kind: "expr", value: substitutePropsInExprNode(n.body.value, propExprMap, innerShadowed) };
      } else {
        newBody = { kind: "block", stmts: substitutePropsInLogicStmts(n.body.stmts, propExprMap, innerShadowed) };
      }
      return { ...n, params: newParams, body: newBody } satisfies LambdaExpr;
    }
    case "cast": {
      const n = node as CastExpr;
      return { ...n, expression: substitutePropsInExprNode(n.expression, propExprMap, shadowed) } satisfies CastExpr;
    }
    case "match-expr": {
      const n = node as MatchExpr;
      // Walk subject. Arms are raw strings (Phase 1) — cannot structurally substitute.
      return { ...n, subject: substitutePropsInExprNode(n.subject, propExprMap, shadowed) } satisfies MatchExpr;
    }
    case "reset-expr": {
      const n = node as ResetExpr;
      // §6.8.2 — substitute prop-name references inside the reset target.
      // Diagnostic field is preserved verbatim (parse-time annotation).
      return { ...n, target: substitutePropsInExprNode(n.target, propExprMap, shadowed) } satisfies ResetExpr;
    }
    default: {
      // TypeScript exhaustiveness check.
      return node;
    }
  }
}

/**
 * F-COMPONENT-004: Rewrite the contents of `${...}` interpolations inside a
 * raw template-literal (or quoted-attribute) source text.
 *
 * The scan below only SEGMENTS the text: it finds each top-level `${…}` (respecting
 * nested braces, quotes and escapes) and leaves the literal spans verbatim. Each
 * segment's expression is substituted by the structural substituter
 * (`substituteExprText`, S458) — never by matching prop names in the text.
 */
function rewriteTemplateInterpolations(
  raw: string,
  propExprMap: Map<string, ExprNode>,
  shadowed: Set<string>,
): string {
  if (propExprMap.size === 0) return raw;
  // Walk the string, finding `${...}` segments at the top brace level.
  // For each, rewrite identifier references that match props (and are not shadowed,
  // not preceded by `.`).
  const out: string[] = [];
  let i = 0;
  const n = raw.length;
  while (i < n) {
    const ch = raw.charCodeAt(i);
    if (ch === 92 /* \ */) {
      // Escaped char in template — copy 2 chars.
      out.push(raw.slice(i, Math.min(i + 2, n)));
      i += 2;
      continue;
    }
    if (ch === 36 /* $ */ && i + 1 < n && raw.charCodeAt(i + 1) === 123 /* { */) {
      // Find matching `}` respecting nested braces and strings.
      const start = i + 2;
      let depth = 1;
      let j = start;
      while (j < n && depth > 0) {
        const c = raw.charCodeAt(j);
        if (c === 92) { j += 2; continue; }
        if (c === 123) { depth++; j++; continue; }
        if (c === 125) { depth--; j++; continue; }
        if (c === 39 || c === 34) {
          const quote = c;
          j++;
          while (j < n) {
            const sc = raw.charCodeAt(j);
            if (sc === 92) { j += 2; continue; }
            if (sc === quote) { j++; break; }
            j++;
          }
          continue;
        }
        j++;
      }
      const exprText = raw.slice(start, Math.max(start, j - 1));
      // S458 F1 — each segment through the structural substituter (text fallback
      // only when the segment does not parse).
      const rewritten = substituteExprText(exprText, propExprMap, shadowed);
      out.push("${" + rewritten + "}");
      i = j;
      continue;
    }
    out.push(raw[i]);
    i++;
  }
  return out.join("");
}

/**
 * S458 (fourth round) — a destructuring pattern's DEFAULT values are expressions read in
 * the enclosing scope (binding-names.ts rule 4). Codegen emits a pattern default from its
 * `default` source text (emit-destructure-pattern.ts), so the text is substituted (on its
 * parse — `substituteExprText`), and `defaultExpr` is kept in step for the type system.
 */
function substitutePropsInDestructurePattern(
  pat: unknown,
  propExprMap: Map<string, ExprNode>,
  shadowed: Set<string>,
): unknown {
  if (!pat || typeof pat !== "object") return pat;
  const r = pat as Record<string, unknown>;
  const withDefault = (el: Record<string, unknown>): Record<string, unknown> => {
    let out = el;
    if (typeof el.default === "string" && el.default.trim() !== "") {
      const d = substituteExprText(el.default, propExprMap, shadowed);
      if (d !== el.default) out = { ...out, default: d };
    }
    if (el.defaultExpr && typeof el.defaultExpr === "object") {
      out = { ...out, defaultExpr: substitutePropsInExprNode(el.defaultExpr as ExprNode, propExprMap, shadowed) };
    }
    if (el.kind === "nested" && el.pattern) {
      out = { ...out, pattern: substitutePropsInDestructurePattern(el.pattern, propExprMap, shadowed) };
    }
    return out;
  };
  if (r.kind === "destructure-array" && Array.isArray(r.elements)) {
    return { ...r, elements: (r.elements as Record<string, unknown>[]).map((e) => (e && typeof e === "object" ? withDefault(e) : e)) };
  }
  if (r.kind === "destructure-object" && Array.isArray(r.properties)) {
    return { ...r, properties: (r.properties as Record<string, unknown>[]).map((e) => (e && typeof e === "object" ? withDefault(e) : e)) };
  }
  return pat;
}

/**
 * S458 (fourth round) — one function-declaration parameter entry: its default (`n = k`,
 * read in the parameter scope) and any destructuring defaults are substituted; the names
 * it binds are never rewritten.
 */
function substitutePropsInParamEntry(
  p: unknown,
  propExprMap: Map<string, ExprNode>,
  paramScope: Set<string>,
): unknown {
  if (!p || typeof p !== "object") return p;
  const e = p as Record<string, unknown>;
  let out = e;
  if (typeof e.defaultValue === "string" && e.defaultValue.trim() !== "") {
    const d = substituteExprText(e.defaultValue, propExprMap, paramScope);
    if (d !== e.defaultValue) out = { ...out, defaultValue: d };
  }
  if (e.name && typeof e.name === "object") {
    out = { ...out, name: substitutePropsInDestructurePattern(e.name, propExprMap, paramScope) };
  }
  return out;
}

/**
 * F-COMPONENT-004: Walk a list of LogicStatements and substitute prop refs.
 * Tracks local declarations as shadowing entries from the point of declaration onward.
 */
function substitutePropsInLogicStmts(
  stmts: LogicStatement[],
  propExprMap: Map<string, ExprNode>,
  shadowed: Set<string>,
): LogicStatement[] {
  // Use a local mutable copy of `shadowed` so declarations persist for subsequent stmts.
  const localShadowed = new Set(shadowed);
  const out: LogicStatement[] = [];
  for (const stmt of stmts) {
    out.push(substitutePropsInLogicStmt(stmt, propExprMap, localShadowed));
  }
  return out;
}

/**
 * `when …` handler kinds whose CODEGEN emits the handler body from the RAW
 * `bodyRaw` string (not `bodyExpr`) AND whose body runs in the SAME component /
 * parent scope as the props (so a prop ref there is a real, substitutable use):
 *   - "when-effect"          → emit-logic `when-effect`          (rewriteBlockBody bodyRaw)
 *   - "when-worker-message"  → emit-logic `when-worker-message`  (bodyRaw)
 *   - "when-worker-error"    → emit-logic `when-worker-error`    (bodyRaw)
 * For these, substituting only `bodyExpr` (which codegen ignores here) left a
 * component prop referenced in the body leaking as a bare, unbound identifier
 * (g-component-prop-substitution-skips-when-worker-handler-bodies + its
 * when-effect sibling). The two "when-worker-*" kinds are additionally absent
 * from the LogicStatement discriminated union, so they never matched a typed
 * `case`. Handling all three uniformly before the switch keeps one code path.
 *
 * DELIBERATELY EXCLUDED: "when-message" — the worker SELF-handler (`when
 * message(d) { … }` inside a `<program name=w>`). Its body is emitted into a
 * SEPARATE worker bundle / thread scope (emit-worker generateWorkerJs), NOT the
 * component scope. Substituting a component prop there is unsafe in the general
 * case: a non-literal prop (`<Box label=@parentState/>`) would emit
 * `send(@parentState)` into the worker — parent reactive state the worker cannot
 * resolve → runtime throw — and a worker-LOCAL declaration colliding with a prop
 * name would be clobbered (it is not in `shadowed`). Pre-fix this merely leaked
 * the bare name, so excluding it is NOT a regression. Correct worker-scope
 * substitution (literal-only guard + worker-local-decl shadowing) is its own
 * arc — filed as g-component-prop-worker-self-handler-substitution-needs-worker-
 * scope-awareness.
 */
const BODY_RAW_WHEN_HANDLER_KINDS = new Set([
  "when-effect",
  "when-worker-message",
  "when-worker-error",
]);

/**
 * The DEFAULT binding name codegen falls back to when a bodyRaw when-handler
 * omits its explicit binding, kept in lock-step with emit-logic.ts:
 *   - "when-worker-message" → `node.binding ?? "data"` (emit-logic.ts, case "when-worker-message")
 *   - "when-worker-error"   → `node.binding ?? "e"`    (emit-logic.ts, case "when-worker-error")
 *   - "when-effect"         → no binding.
 * VERIFIED (rd5): the ast-builder ALREADY defaults an omitted worker-handler
 * binding to "data" (never null on the node), so `n.binding` alone already
 * shadows the implicit parameter and no clobber of a prop named `data` occurs
 * today — this map is DEFENSIVE symmetry with codegen's identical `?? default`
 * fallback (guarding a future builder that could leave `binding` unset), not a
 * fix for an observed leak.
 */
const WHEN_HANDLER_DEFAULT_BINDING: Record<string, string | undefined> = {
  "when-worker-message": "data",
  "when-worker-error": "e",
  "when-effect": undefined,
};

/**
 * Substitute component prop refs into a bodyRaw-emitting `when …` handler node.
 * Rewrites `bodyRaw` (the string codegen actually emits) on its PARSED tree
 * (`substituteJsTextOrRefuse`, S458: scope model, Identifier references only; a body
 * that does not parse is left as written and a prop it references is refused). The
 * handler binding shadows a
 * same-named prop — the EXPLICIT binding when present, else the default name
 * codegen will synthesize (WHEN_HANDLER_DEFAULT_BINDING), so a prop named
 * `data` / `e` under an omitted binding does not clobber the handler parameter.
 * `bodyExpr` is kept substituted too for shape parity, in case any path still
 * reads it.
 */
function substitutePropsInWhenHandler(
  stmt: LogicStatement,
  propExprMap: Map<string, ExprNode>,
  shadowed: Set<string>,
): LogicStatement {
  const n = stmt as unknown as { kind: string; bodyRaw?: string; bodyExpr?: ExprNode; binding?: string };
  const inner = new Set(shadowed);
  // Shadow the ACTUAL parameter name codegen will bind (explicit or defaulted).
  const boundName = n.binding ?? WHEN_HANDLER_DEFAULT_BINDING[n.kind];
  if (boundName) inner.add(boundName);
  const nextRaw = typeof n.bodyRaw === "string"
    ? substituteJsTextOrRefuse(n.bodyRaw, true, propExprMap, inner)
    : n.bodyRaw;
  const nextExpr = n.bodyExpr ? substitutePropsInExprNode(n.bodyExpr, propExprMap, inner) : n.bodyExpr;
  return { ...(stmt as object), bodyRaw: nextRaw, bodyExpr: nextExpr } as unknown as LogicStatement;
}

/**
 * F-COMPONENT-004: Substitute prop refs inside a single LogicStatement. Mutates
 * `shadowed` to add any names declared by this statement (so subsequent stmts
 * in the same scope see the shadowing).
 */
function substitutePropsInLogicStmt(
  stmt: LogicStatement,
  propExprMap: Map<string, ExprNode>,
  shadowed: Set<string>,
): LogicStatement {
  if (!stmt || typeof stmt !== "object") return stmt;
  const subInExpr = (e: ExprNode | undefined) =>
    e ? substitutePropsInExprNode(e, propExprMap, shadowed) : e;
  const subInStmts = (ss: LogicStatement[] | undefined | null) =>
    ss ? substitutePropsInLogicStmts(ss, propExprMap, shadowed) : ss;
  // Converged treatment for the same-scope `when …` handler kinds whose codegen
  // emits from the raw `bodyRaw` string (when-effect / when-worker-message /
  // when-worker-error). Handled uniformly BEFORE the typed switch — the two
  // "when-worker-*" kinds are absent from the LogicStatement discriminant union
  // (hence the `as string` cast). The worker SELF-handler "when-message" is
  // DELIBERATELY not here (separate worker scope) — see BODY_RAW_WHEN_HANDLER_KINDS
  // / substitutePropsInWhenHandler.
  if (BODY_RAW_WHEN_HANDLER_KINDS.has(stmt.kind as string)) {
    return substitutePropsInWhenHandler(stmt, propExprMap, shadowed);
  }
  switch (stmt.kind) {
    case "let-decl":
    case "const-decl":
    case "tilde-decl":
    case "lin-decl":
    case "state-decl": {
      // Phase A1a Step 11.5 — `reactive-derived-decl` folded into state-decl.
      // S79 — `reactive-debounced-decl` retired (§6.13 reactivity attribute).
      const n = stmt as LetDeclNode | ConstDeclNode | TildeDeclNode | LinDeclNode | ReactiveDeclNode;
      const newInit = subInExpr(n.initExpr);
      const newNode = { ...n, initExpr: newInit } as typeof n;
      // A destructuring pattern's DEFAULTS are expressions read in the enclosing scope
      // (binding-names.ts rule 4) — substituted before the pattern's names shadow.
      if (n.name && typeof n.name === "object") {
        (newNode as { name: unknown }).name = substitutePropsInDestructurePattern(n.name, propExprMap, shadowed);
      }
      // After this declaration, every name it binds — a plain name or every name of a
      // destructuring pattern, nested / renamed / rest included (binding-names.ts, the
      // SAME answer the JS-text substituter uses) — shadows a same-named prop for the
      // statements that follow (§15.10.1). A reactive `@count` shadows `@count`.
      if (n.name) {
        if (n.kind === "state-decl" && typeof n.name === "string") shadowed.add("@" + n.name);
        else declareIn(shadowed, n.name);
      }
      return newNode;
    }
    case "reactive-nested-assign": {
      const n = stmt as ReactiveNestedAssignNode;
      // cycles-prereq (S168): substitute props into any bracket-index COMPUTED
      // path segment ({ index: ExprNode }) too; STRING segments pass through.
      const newPath = n.path.map((seg) =>
        (seg !== null && typeof seg === "object")
          ? { ...seg, index: subInExpr(seg.index) }
          : seg,
      );
      return { ...n, path: newPath, valueExpr: subInExpr(n.valueExpr) } as ReactiveNestedAssignNode;
    }
    case "function-decl": {
      const n = stmt as FunctionDeclNode;
      // The function's own name shadows from its header on, its body included
      // (binding-names.ts rule 1).
      if (n.name) shadowed.add(n.name);
      // Every name every parameter binds — a parameter entry is a name, a `{ name:
      // DestructurePattern }` entry, or source text (binding-names.ts) — shadows the prop
      // in the body and in the parameter defaults (rule 2).
      const innerShadowed = new Set(shadowed);
      declareIn(innerShadowed, n.params ?? []);
      const newParams = (n.params ?? []).map((p) => substitutePropsInParamEntry(p, propExprMap, innerShadowed));
      const newBody = substitutePropsInLogicStmts(n.body, propExprMap, innerShadowed);
      return { ...n, params: newParams as typeof n.params, body: newBody } satisfies FunctionDeclNode;
    }
    case "if-stmt":
    case "if-expr": {
      const n = stmt as IfStmtNode | IfExprNode;
      return {
        ...n,
        condExpr: subInExpr(n.condExpr),
        consequent: subInStmts(n.consequent) as LogicStatement[],
        alternate: n.alternate ? (subInStmts(n.alternate) as LogicStatement[]) : null,
      } as typeof n;
    }
    case "for-expr":
    case "for-stmt": {
      const n = stmt as ForExprNode | ForStmtNode;
      // Loop variable shadows props inside the body.
      const innerShadowed = new Set(shadowed);
      // A plain or destructured loop variable (binding-names.ts rule 3).
      const loopVar = (n as ForStmtNode).variable;
      if (loopVar) declareIn(innerShadowed, loopVar);
      // S458 N2 — a C-style header's own binder (`for (let n = 0; n < 3; n++)`) shadows
      // the prop in the header and the body; read from the parsed header.
      const header = (n as ForStmtNode & { iterable?: string }).iterable;
      if (typeof header === "string") for (const b of bindingNamesOfForHeader(header)) innerShadowed.add(b);
      const cStyle = (n as ForStmtNode).cStyleParts;
      const newCStyle = cStyle ? {
        initExpr: cStyle.initExpr && substitutePropsInExprNode(cStyle.initExpr, propExprMap, innerShadowed),
        condExpr: cStyle.condExpr && substitutePropsInExprNode(cStyle.condExpr, propExprMap, innerShadowed),
        updateExpr: cStyle.updateExpr && substitutePropsInExprNode(cStyle.updateExpr, propExprMap, innerShadowed),
      } : undefined;
      const result: any = {
        ...n,
        iterExpr: (n as ForStmtNode).iterExpr ? substitutePropsInExprNode((n as ForStmtNode).iterExpr as ExprNode, propExprMap, shadowed) : (n as ForStmtNode).iterExpr,
        body: substitutePropsInLogicStmts(n.body, propExprMap, innerShadowed),
      };
      if (newCStyle) result.cStyleParts = newCStyle;
      return result;
    }
    case "while-stmt": {
      const n = stmt as WhileStmtNode;
      return {
        ...n,
        condExpr: subInExpr(n.condExpr),
        body: substitutePropsInLogicStmts(n.body, propExprMap, shadowed),
      } satisfies WhileStmtNode;
    }
    case "return-stmt": {
      const n = stmt as ReturnStmtNode;
      // GITI-038 — a returned function expression (`return function name(){…}`)
      // lives on `fnExprNode` (a `function-decl`). The `...n` spread would carry it
      // UNSUBSTITUTED — route it through `substitutePropsInLogicStmt` so a component
      // prop referenced inside the returned closure is substituted (same as a nested
      // function-decl statement).
      const rfn = n.fnExprNode;
      return {
        ...n,
        exprNode: subInExpr(n.exprNode),
        ...(rfn ? { fnExprNode: substitutePropsInLogicStmt(rfn, propExprMap, shadowed) as FunctionDeclNode } : {}),
      } satisfies ReturnStmtNode;
    }
    case "throw-stmt": {
      const n = stmt as ThrowStmtNode;
      return { ...n, exprNode: subInExpr(n.exprNode) } satisfies ThrowStmtNode;
    }
    case "switch-stmt": {
      const n = stmt as SwitchStmtNode;
      return {
        ...n,
        headerExpr: subInExpr(n.headerExpr),
        body: substitutePropsInLogicStmts(n.body, propExprMap, shadowed),
      } satisfies SwitchStmtNode;
    }
    case "try-stmt": {
      const n = stmt as TryStmtNode;
      return {
        ...n,
        body: substitutePropsInLogicStmts(n.body, propExprMap, shadowed),
        catchNode: n.catchNode ? {
          ...n.catchNode,
          body: substitutePropsInLogicStmts(n.catchNode.body, propExprMap, shadowed),
        } : undefined,
        finallyNode: n.finallyNode ? {
          ...n.finallyNode,
          body: substitutePropsInLogicStmts(n.finallyNode.body, propExprMap, shadowed),
        } : undefined,
      } satisfies TryStmtNode;
    }
    case "match-stmt": {
      const n = stmt as MatchStmtNode;
      return {
        ...n,
        headerExpr: subInExpr(n.headerExpr),
        body: substitutePropsInLogicStmts(n.body, propExprMap, shadowed),
      } satisfies MatchStmtNode;
    }
    case "match-arm-inline": {
      const n = stmt as MatchArmInlineNode;
      // Extend shadowed with the arm's binding (if any) for the result expression.
      const armShadowed = n.binding ? new Set([...shadowed, n.binding]) : shadowed;
      return {
        ...n,
        resultExpr: n.resultExpr ? substitutePropsInExprNode(n.resultExpr, propExprMap, armShadowed) : n.resultExpr,
      } satisfies MatchArmInlineNode;
    }
    case "bare-expr": {
      const n = stmt as BareExprNode;
      const newExprNode = subInExpr(n.exprNode);
      // S465 (s462-md-phase2 round 2) — a bare-expr built by the LEGACY BS+TAB path (a
      // component body re-parsed through `sourceNeedsLiveFallback`: an `<md>` text slot, a
      // template literal, an `<each>`/`<match>`) carries its source text in `expr` beside
      // `exprNode`, and the `<each>` row emitters read a non-empty `expr` first
      // (emit-each.ts, "LEGACY path stays byte-identical"). Substituting only the tree left
      // the prop's NAME in that text — `textContent = String(t)`, a ReferenceError in every
      // row. The text is re-derived from the substituted tree, so the two never disagree.
      const legacyText = (n as { expr?: unknown }).expr;
      if (newExprNode !== n.exprNode && newExprNode && typeof legacyText === "string" && legacyText.trim() !== "") {
        let text: string | null = null;
        try { text = emitStringFromTree(newExprNode as ExprNode); } catch { text = null; }
        return { ...n, exprNode: newExprNode, expr: text ?? "" } as BareExprNode;
      }
      return { ...n, exprNode: newExprNode } satisfies BareExprNode;
    }
    case "lift-expr": {
      const n = stmt as LiftExprNode;
      // S458 (fourth round, F9) — a lift TARGET is substituted HERE, in the statement's
      // scope (a `for` binder / local named like a prop shadows it in the lifted markup).
      // LiftTarget = `{ kind: "markup", node }` | `{ kind: "expr", expr, exprNode? }`.
      const tgt = (n as any).expr;
      if (tgt && typeof tgt === "object" && tgt.kind === "markup" && tgt.node && typeof tgt.node === "object") {
        return { ...n, expr: { ...tgt, node: substitutePropsInMarkupFromStmt(tgt.node as ASTNode, propExprMap, shadowed) } } as LiftExprNode;
      }
      if (tgt && typeof tgt === "object" && tgt.kind === "expr") {
        const next: Record<string, unknown> = { ...tgt };
        if (tgt.exprNode) next.exprNode = substitutePropsInExprNode(tgt.exprNode as ExprNode, propExprMap, shadowed);
        if (typeof tgt.expr === "string" && tgt.expr.trim() !== "") next.expr = substituteExprText(tgt.expr, propExprMap, shadowed);
        return { ...n, expr: next } as unknown as LiftExprNode;
      }
      if (tgt && typeof tgt === "object" && tgt.kind && (tgt.kind === "ident" || tgt.kind === "lit" || tgt.kind === "binary" || tgt.kind === "call" || tgt.kind === "member" || tgt.kind === "lambda" || tgt.kind === "ternary")) {
        return { ...n, expr: substitutePropsInExprNode(tgt as ExprNode, propExprMap, shadowed) } as LiftExprNode;
      }
      return n;
    }
    case "propagate-expr": {
      const n = stmt as PropagateExprNode;
      // Binding (if present) shadows props in subsequent statements.
      if (n.binding) shadowed.add(n.binding);
      return { ...n, exprNode: subInExpr(n.exprNode) } satisfies PropagateExprNode;
    }
    case "guarded-expr": {
      const n = stmt as GuardedExprNode;
      // The `!{}` ARMS are substituted too (S440 N2): each arm body carries a raw
      // `handler` string (what the arm emitter lowers) and a parsed `handlerExpr`
      // (what the type system checks). An arm's payload binding shadows a
      // same-named prop inside that arm only.
      const arms = Array.isArray(n.arms)
        ? n.arms.map((arm) => {
            if (!arm || typeof arm !== "object") return arm;
            const a = arm as unknown as { binding?: string; handler?: string; handlerExpr?: ExprNode };
            const armShadowed = new Set(shadowed);
            if (typeof a.binding === "string" && a.binding) {
              for (const b of a.binding.split(",")) if (b.trim()) armShadowed.add(b.trim());
            }
            return {
              ...(arm as object),
              ...(typeof a.handler === "string" ? { handler: substituteJsTextOrRefuse(a.handler, true, propExprMap, armShadowed) } : {}),
              ...(a.handlerExpr ? { handlerExpr: substitutePropsInExprNode(a.handlerExpr, propExprMap, armShadowed) } : {}),
            } as typeof arm;
          })
        : n.arms;
      return {
        ...n,
        guardedNode: substitutePropsInLogicStmt(n.guardedNode, propExprMap, shadowed),
        arms,
      } satisfies GuardedExprNode;
    }
    // "when-effect" and the "when-worker-*" kinds emit from `bodyRaw` and are
    // handled uniformly by the BODY_RAW_WHEN_HANDLER_KINDS pre-switch block above.
    case "when-message": {
      // The worker SELF-handler (`when message(d)` inside a `<program name=w>`).
      // Its bodyRaw is emitted into a SEPARATE worker bundle/thread scope, so it
      // is INTENTIONALLY NOT prop-substituted here (see BODY_RAW_WHEN_HANDLER_KINDS
      // exclusion note). We still substitute `bodyExpr` — unused by worker codegen
      // but kept for shape parity, matching the long-standing behavior — with the
      // binding shadowing a same-named prop.
      const n = stmt as WhenMessageNode;
      if (n.bodyExpr) {
        const inner = new Set(shadowed);
        if (n.binding) inner.add(n.binding);
        return { ...n, bodyExpr: substitutePropsInExprNode(n.bodyExpr, propExprMap, inner) } satisfies WhenMessageNode;
      }
      return n;
    }
    case "cleanup-registration": {
      const n = stmt as CleanupRegistrationNode;
      return { ...n, callbackExpr: subInExpr(n.callbackExpr) } satisfies CleanupRegistrationNode;
    }
    // S81 OQ-2 (2026-05-11): `case "debounce-call"` + `case "throttle-call"`
    // RETIRED. Imperative form lowered to regular CallExpr via stdlib import;
    // ExprNode substitution already handles regular CallExprs at the
    // generic recursion path.
    case "upload-call": {
      const n = stmt as UploadCallNode;
      return {
        ...n,
        fileExpr: subInExpr(n.fileExpr),
        urlExpr: subInExpr(n.urlExpr),
      } satisfies UploadCallNode;
    }
    case "transaction-block": {
      const n = stmt as TransactionBlockNode;
      return {
        ...n,
        body: substitutePropsInLogicStmts(n.body, propExprMap, shadowed),
      } satisfies TransactionBlockNode;
    }
    case "markup":
    case "state":
      // A markup node that is a logic-body child (at any depth — an `if` / `for` body
      // included) is substituted in the statement's scope (S458 fourth round).
      return substitutePropsInMarkupFromStmt(stmt as unknown as ASTNode, propExprMap, shadowed) as unknown as LogicStatement;
    case "meta": {
      const n = stmt as MetaNode;
      return {
        ...n,
        body: substitutePropsInLogicStmts(n.body, propExprMap, shadowed),
      } satisfies MetaNode;
    }
    default:
      // import-decl, export-decl, type-decl, fail-expr, html-fragment, sql, css-inline,
      // error-effect, reactive-array-mutation, reactive-explicit-set, component-def,
      // use-decl — none of these contain ExprNode subtrees that need prop substitution
      // (or carry only raw strings that we leave unchanged).
      return stmt;
  }
}

/**
 * Substitute props recursively through a cloned AST node tree.
 *
 * F-COMPONENT-004: extended to accept an optional `propExprMap` (typed prop
 * values keyed by name) used by `substitutePropsInExprNode` to substitute
 * IdentExpr references inside logic-block bodies.
 */
function substituteProps(
  node: ASTNode,
  props: Map<string, string>,
  propExprMap: Map<string, ExprNode> | undefined,
  // REQUIRED (S459 round 6): every entry passes the scope it substitutes in, so no
  // caller can silently start a fresh empty scope.
  bodyScope: Set<string>,
): ASTNode {
  if (!node || typeof node !== "object") return node;
  // S459 H1 — ONE component scope. `bodyScope` holds every name declared so far, in
  // source order, at component-body scope (the top level of any `${}` block in the
  // body). §15.10.1: "From the point of declaration onward in the same scope, the
  // local binding shadows the prop", and markup after a component logic block is
  // the SAME scope (§15.10.1's Greeter example reads `greeting` in later markup).
  // So a shadowed prop is ABSENT from the maps for this node and everything under it
  // — later `${}` blocks, text interpolation, attribute values, handler expressions,
  // lifted markup — and §15.11.1 "A local declaration, parameter or loop binder named
  // like the prop is not the prop … and is writable" holds by construction (a write
  // to it is never recorded as a prop write, never lowered onto the caller's cell).
  if (bodyScope.size > 0) {
    const scoped = scopedPropMaps(props, propExprMap, bodyScope);
    props = scoped.props;
    propExprMap = scoped.propExprMap;
  }
  // g-each-component-body-invalid-js (STEP 2-B): also proceed when only the
  // ExprNode map is populated. Expression-valued props (call-ref / member chain)
  // never enter the string `props` map, so a component whose ONLY prop is
  // expression-valued has `props.size === 0` but a non-empty `propExprMap` — the
  // body + attr substitution must still run off `propExprMap`.
  if (props.size === 0 && (!propExprMap || propExprMap.size === 0)) return node;

  // Clone the node shallowly
  const cloned = { ...node } as Record<string, unknown>;

  // Text nodes: substitute in value
  if (cloned.kind === "text") {
    // A whole `${name}` segment is spliced as TEXT only for a LITERAL prop value (S458): a
    // reactive / expression value spliced as text would be its source spelling.
    const newVal = applyPropSubstitutions((cloned.value as string) ?? "", attrTextPropMaps(props, propExprMap).literal);
    if (newVal !== cloned.value) {
      cloned.value = newVal;
    }
    return cloned as unknown as ASTNode;
  }

  // Markup nodes: substitute in attrs and recurse into children
  if (cloned.kind === "markup") {
    if (Array.isArray(cloned.attrs)) {
      const outerProps = props;
      const outerPropExprMap = propExprMap;
      cloned.attrs = (cloned.attrs as AttrNode[]).map((attr: AttrNode) => {
        if (!attr || !attr.value) return attr;
        // s457 3a — a handler the compiler wraps does NOT bind `event` (§5.2 /
        // §5.2.3; the listener parameter is `_scrml_event`), so a prop named
        // `event` is an ordinary prop inside a handler value too and is
        // substituted in every lowering path. (S440 N4 had shadowed it, reading
        // `event` as the DOM event.) A `${(event) => …}` handler binds its own
        // parameter, which the substitution respects.
        const props = outerProps;
        const propExprMap = outerPropExprMap;
        const literalProps = attrTextPropMaps(outerProps, outerPropExprMap).literal;
        if (attr.value.kind === "string-literal") {
          // First the whole-prop-name `${name}` substitution — LITERAL values only
          // (S458 "D1": a reactive / expression value is rewritten inside its `${…}`
          // segment below and stays an interpolation, never spliced as source text).
          let newVal = applyPropSubstitutions(attr.value.value, literalProps);
          // g-each-inline-component-prop-member-unsubstituted (Approach B, step 1):
          // a string-literal markup attr may carry `${expr}` interpolations whose
          // expr references a prop as a member-access BASE (`href="/x/${load.id}"`)
          // or a call-arg (root `class="pill ${cls(status)}"`). The whole-name pass
          // above only rewrites a bare `${load}`. Substitute prop refs as LEADING
          // identifiers INSIDE each `${...}` segment (leaving `.field` tails, sigil
          // members, and longer-identifier substrings alone). S458 F1: each segment
          // goes through the STRUCTURAL substituter (parsed, one simultaneous pass,
          // string-literal content untouched, precedence kept). The for-arg cascade
          // (`load`->`l`, then the transitive Badge's `status`->`load.status`->`l.status`)
          // flows through the OUTER-FIRST walkAndExpand order. The raw `${}` still ships
          // literal out of CE; the loop markup emitters (emit-lift / emit-each) lower it.
          newVal = substituteInterpSegments(newVal, propExprMap);
          if (newVal !== attr.value.value) {
            return { ...attr, value: { ...attr.value, value: newVal } };
          }
        }
        // S97 — Bug 4 fix: substitute prop refs inside structured attribute
        // values (call-ref / variable-ref / expr). Without this, refs like
        // `dropOn(name)` in a template's `<li ondrop=dropOn(name)>` leave the
        // `name` IdentExpr pointing at a non-existent local. With the
        // normalizeTokenizedRaw fix (Step 6) the tokenizer now correctly
        // produces ATTR_CALL with the inner `name` arg; without prop
        // substitution here, the emitted handler is
        // `function(event){ _scrml_dropOn(name); }` where `name` is unbound.
        // Same shape applies to any prop-typed ident passed as an event-
        // handler arg, conditional, or bind target.
        if (propExprMap && attr.value.kind === "call-ref") {
          const callVal = attr.value as { name: string; args: string[]; argExprNodes?: ExprNode[]; span: ExprSpan };
          // S459 M2 — the CALLEE of the bare event-attribute call form is a prop reference
          // too: `<button onclick=onDismiss()>` with `props={ onDismiss: () => void }`
          // (§15.11.4's own example) calls the CALLER's value. It goes through the same
          // structural map as every other prop read — no text fallback, no second reader:
          // a plain-name value stays a call-ref to that name (lowered exactly as if the
          // body had written `onclick=handleDismiss()`); any other value becomes an `expr`
          // whose tree is the call with the substituted callee.
          const calleeProp = typeof callVal.name === "string" ? propExprMap.get(callVal.name) : undefined;
          if (calleeProp) {
            const argNodes0 = Array.isArray(callVal.argExprNodes) ? callVal.argExprNodes : [];
            const newArgNodes0 = argNodes0.map((a) => substitutePropsInExprNode(a, propExprMap, new Set()));
            const newArgs0 = newArgNodes0.length === (callVal.args ?? []).length
              ? newArgNodes0.map((a) => emitStringFromTree(a as ExprNode))
              : callVal.args;
            if (calleeProp.kind === "ident" && /^[A-Za-z_$][\w$]*$/.test((calleeProp as IdentExpr).name)) {
              return { ...attr, value: { ...callVal, name: (calleeProp as IdentExpr).name, args: newArgs0, argExprNodes: newArgNodes0 } };
            }
            const span0 = callVal.span ?? (calleeProp as { span?: ExprSpan }).span;
            const callNode = { kind: "call", span: span0, callee: calleeProp, args: newArgNodes0, optional: false } as unknown as ExprNode;
            return { ...attr, value: { kind: "expr", raw: emitStringFromTree(callNode), refs: [], exprNode: callNode, span: callVal.span } };
          }
          const argNodes = callVal.argExprNodes;
          if (Array.isArray(argNodes) && argNodes.length > 0) {
            let changed = false;
            const newArgNodes = argNodes.map((node) => {
              const replaced = substitutePropsInExprNode(node, propExprMap, new Set());
              if (replaced !== node) changed = true;
              return replaced;
            });
            if (changed) {
              // Re-serialize args from substituted nodes so the raw `args`
              // strings (consumed by emit-event-wiring + HTML emit paths
              // that don't read argExprNodes) reflect the substitution.
              const newArgs = newArgNodes.map((n) => {
                try {
                  return emitStringFromTree(n as ExprNode);
                } catch (_e) {
                  return ""; // defensive — should not fire for sub'd nodes
                }
              });
              return { ...attr, value: { ...callVal, args: newArgs, argExprNodes: newArgNodes } };
            }
          }
        }
        if (propExprMap && attr.value.kind === "variable-ref") {
          const varVal = attr.value as { name: string; exprNode?: ExprNode; span: ExprSpan };
          // The variable-ref's `name` is the raw text (e.g. "name", "@cell").
          // Check if the bare name (stripped of leading `@`) is a prop.
          const bareName = varVal.name.startsWith("@") ? varVal.name.slice(1) : varVal.name;
          if (propExprMap.has(bareName)) {
            const propExpr = propExprMap.get(bareName)!;
            // §15.11.1 (S458): a body `bind:value=value` forwarding a bindable prop
            // whose caller BOUND it (`bind:value=@text`) stays a `bind:` to that CELL
            // (a variable-ref `@text`), so the element's two-way binding writes the
            // caller's cell — not an expression, which `bind:` rejects (E-ATTR-010).
            // F2: decided by the CALLER's attribute — a `bind:` on a by-value prop is a
            // body WRITE to it, recorded and refused (`expandComponentNode`).
            if (typeof attr.name === "string" && attr.name.startsWith("bind:")) {
              notePropWrite(bareName);
              if (
                _propWriteCtx && _propWriteCtx.bound.has(bareName)
                && propExpr.kind === "ident" && typeof (propExpr as IdentExpr).name === "string"
                && (propExpr as IdentExpr).name.startsWith("@")
              ) {
                return { ...attr, value: { ...varVal, name: (propExpr as IdentExpr).name, exprNode: propExpr } };
              }
            }
            let raw = "";
            try {
              raw = emitStringFromTree(propExpr);
            } catch (_e) {
              raw = varVal.name;
            }
            return {
              ...attr,
              value: {
                kind: "expr",
                raw,
                refs: [],
                exprNode: propExpr,
                span: varVal.span,
              },
            };
          }
          // Also substitute inside a pre-parsed exprNode if the name itself
          // wasn't a direct prop match but the exprNode contains prop refs.
          if (varVal.exprNode) {
            const replaced = substitutePropsInExprNode(varVal.exprNode, propExprMap, new Set());
            if (replaced !== varVal.exprNode) {
              let raw = varVal.name;
              try {
                raw = emitStringFromTree(replaced);
              } catch (_e) { /* keep original */ }
              return { ...attr, value: { ...varVal, name: raw, exprNode: replaced } };
            }
          }
          // g-each-inline-component-prop-member-unsubstituted (Approach B, step 1):
          // a nested-component member-arg `<Badge status=load.status/>` round-trips
          // as a variable-ref whose `name` is the member-access `load.status` with
          // NO exprNode. The direct-prop lookup above misses (`load.status` is not a
          // prop key; `load` is) and there is no exprNode to walk. Parse the member
          // chain into an ExprNode and run the STRUCTURED substitution: the propExprMap
          // resolves the leading identifier to the prop's typed value (var prop `load`
          // -> IdentExpr `l` => `l.status`; string prop `row="x"` -> LitExpr "x" =>
          // `"x".name`). Only commit when the substitution actually changed the leading
          // identifier — a plain free identifier (no matching prop) is left untouched.
          // S458 F1: detection and rewrite are both structural (`substituteExprText`).
          {
            const subbed = substituteExprText(varVal.name, propExprMap, new Set());
            if (subbed !== varVal.name) {
              let parsed: ExprNode | null = null;
              try { parsed = parseExprToNode(varVal.name, filePath ?? "", varVal.span?.start ?? 0); } catch { parsed = null; }
              if (parsed && parsed.kind !== "escape-hatch") {
                const replaced = substitutePropsInExprNode(parsed, propExprMap, new Set());
                return { ...attr, value: { kind: "expr", raw: subbed, refs: [], exprNode: replaced, span: varVal.span } };
              }
              return { ...attr, value: { ...varVal, name: subbed } };
            }
          }
        }
        if (propExprMap && attr.value.kind === "expr") {
          const exprVal = attr.value as { raw: string; refs: string[]; exprNode?: ExprNode; span: ExprSpan; handlerBlock?: { stmts: LogicStatement[] } };
          // §5.2.3 statement list (`handlerBlock`, attached at the body re-parse):
          // it is what codegen emits and what the type system checks, so the
          // props are substituted INTO it — every statement, not just the first
          // (the `exprNode` below only ever held statement 1). A prop named
          // `event` is substituted like any other (s457 3a — no handler binds it).
          if (exprVal.handlerBlock && Array.isArray(exprVal.handlerBlock.stmts)) {
            const stmts = substitutePropsInLogicStmts(exprVal.handlerBlock.stmts, propExprMap, new Set());
            const first = exprVal.exprNode ? substitutePropsInExprNode(exprVal.exprNode, propExprMap, new Set()) : exprVal.exprNode;
            return { ...attr, value: { ...exprVal, exprNode: first, handlerBlock: { stmts } } };
          }
          if (exprVal.exprNode) {
            const replaced = substitutePropsInExprNode(exprVal.exprNode, propExprMap, new Set());
            if (replaced !== exprVal.exprNode) {
              let raw = exprVal.raw;
              try {
                raw = emitStringFromTree(replaced);
              } catch (_e) { /* keep original */ }
              return { ...attr, value: { ...exprVal, raw, exprNode: replaced } };
            }
          }
          // g-each-inline-component-prop-member-unsubstituted (Approach B, step 1):
          // an `expr` markup attr with NO exprNode (`if=(load.weight_lbs is some)`)
          // is consumed downstream by the loop emitters as RAW text. The raw may
          // carry §42 predicate keywords (`is some`/`is not`) that are NOT plain JS,
          // so a structured re-parse is unreliable here — use the leading-identifier
          // raw rewrite (`load`->`l`, `.field` tails untouched). String-literal props
          // would substitute a bare name (`row`->`x`); that is the same value the
          // string-form `props` map carries everywhere and the predicate lowering
          // downstream consumes it as the member-access base. When an exprNode is
          // present the structured path above already handled it.
          if (!exprVal.exprNode && typeof exprVal.raw === "string") {
            // S458 F1 — ONE structural substituter (`substituteExprText`): parsed with
            // scrml's §42-aware parser, identifier nodes replaced in one simultaneous
            // pass, string-literal content untouched, precedence structural; a raw that
            // does not parse is left as written and a prop it references is refused.
            //
            // g-string-prop-in-is-some-lowers-to-bare-identifier-kills-boot (S378-peter):
            // when a STRING-LITERAL prop is referenced, the substituted exprNode is
            // attached so the if=/show= emitter lowers from the node (a §42 predicate
            // lowering is a text transform keyed on an identifier LHS, so the quoted
            // literal must not reach it as text). Every other case updates `raw` only,
            // which the loop emitters consume as before.
            const subbed = substituteExprText(exprVal.raw, propExprMap, new Set());
            if (subbed !== exprVal.raw) {
              // Does the raw REFERENCE a string-literal prop? Answered from the parsed
              // tree's identifier nodes, not from the text.
              let parsed: ExprNode | null = null;
              try { parsed = parseExprToNode(exprVal.raw, exprVal.span?.file ?? "", exprVal.span?.start ?? 0); } catch { parsed = null; }
              if (parsed && parsed.kind !== "escape-hatch" && !hasLostTrailingContent(parsed)) {
                const refsStringProp = exprNodeIdentNames(parsed).some((name) => {
                  const v = propExprMap.get(name);
                  return !!v && v.kind === "lit" && (v as LitExpr).litType === "string";
                });
                if (refsStringProp) {
                  const replaced = substitutePropsInExprNode(parsed, propExprMap, new Set());
                  return { ...attr, value: { ...exprVal, raw: subbed, exprNode: replaced } };
                }
              }
              return { ...attr, value: { ...exprVal, raw: subbed } };
            }
          }
        }
        return attr;
      });
    }
    if (Array.isArray(cloned.children)) {
      // Children in SOURCE ORDER through the one component scope (S459 H1): a child
      // logic block's top-level declarations shadow for every later sibling and its
      // subtree. A plain element creates no scope (outside a component, too, a `${}`
      // declaration inside a nested element is read by later markup at file scope).
      cloned.children = (cloned.children as ASTNode[]).map((child: ASTNode) => substituteProps(child, props, propExprMap, bodyScope));
    }
    return cloned as unknown as ASTNode;
  }

  // F-COMPONENT-004: Logic blocks — walk body statements and substitute prop refs
  // inside ExprNode subtrees. Without this, identifier references to props inside
  // logic-block bodies would error at TS as undeclared.
  if (cloned.kind === "logic" && propExprMap && Array.isArray(cloned.body)) {
    // The block's top level IS component-body scope (S459 H1): the names its statements
    // declare (let / const / tilde / lin / `@` / function, any pattern — binding-names.ts)
    // are carried out into `bodyScope` for everything after the block. Nested scopes
    // (function bodies, `if` / `for` bodies, lambdas) stay inside the statement walker.
    const blockScope = new Set<string>(bodyScope);
    const newBody = (cloned.body as LogicStatement[]).map((stmt) =>
      substitutePropsInLogicStmt(stmt, propExprMap!, blockScope));
    for (const name of blockScope) bodyScope.add(name);
    // Markup body items and `lift` targets are substituted by the statement walker, in
    // their statement's scope (S458 fourth round).
    cloned.body = newBody;
    return cloned as unknown as ASTNode;
  }

  // F-COMPONENT-004: Meta blocks share the LogicStatement[] body shape.
  if (isMetaKind(cloned.kind) && propExprMap && Array.isArray(cloned.body)) {
    cloned.body = substitutePropsInLogicStmts(
      cloned.body as LogicStatement[],
      propExprMap,
      new Set<string>(),
    );
    return cloned as unknown as ASTNode;
  }

  // each-in-enclosing-scope (S153) — each-block / match-block structural nodes.
  //   The generic "Other node kinds" fallthrough below recurses into ARRAY
  //   fields (templateChildren / bodyChildren / arms) but does NOT substitute
  //   props in the structural STRING fields (each: inExprRaw / ofExprRaw /
  //   keyExprRaw / asName; match: onExprRaw). Without this, a component-body
  //   `<each in=items key=@.id>` keeps `inExprRaw="items"` (the bare PROP name)
  //   after expansion → codegen emits `const _items = items;` (items undefined
  //   at module scope). Substitute the prop into those string fields here, then
  //   fall through to the generic array-recursion for the child node lists.
  if (cloned.kind === "each-block" || cloned.kind === "match-block") {
    // S458 (fourth round, F7) — `<each … as x>`: `x` is a DECLARATION (the item binder).
    // It is never substituted, and inside the each body (and its `key=`, read per item)
    // it shadows a same-named prop (binding-names.ts rule 3). `in=` / `of=` are read in
    // the enclosing scope.
    const binder = cloned.kind === "each-block" && typeof cloned.asName === "string" ? boundNamesOf(cloned.asName) : [];
    const inner = scopedPropMaps(props, propExprMap, binder);
    for (const field of ["inExprRaw", "ofExprRaw", "keyExprRaw", "onExprRaw"]) {
      const cur = cloned[field];
      if (typeof cur === "string" && cur.length > 0) {
        // S458 F1: the expression fields go through the structural substituter
        // (an expression-valued caller `items=${@list}` is in `propExprMap` only).
        const map = field === "keyExprRaw" ? inner.propExprMap : propExprMap;
        const sub = map && map.size > 0 ? substituteExprText(cur, map, new Set()) : cur;
        if (sub !== cur) cloned[field] = sub;
      }
    }
    // Recurse into the structural child node lists + the optional <empty> child. An
    // each body / each match arm is its OWN scope (S459 H1): it sees the component scope
    // so far, and a declaration inside it does not escape to later siblings — a copy of
    // the set per body (and per arm), never the set itself.
    for (const key of ["templateChildren", "bodyChildren", "arms"]) {
      if (Array.isArray(cloned[key])) {
        const listScope = new Set<string>(bodyScope);
        cloned[key] = (cloned[key] as unknown[]).map((item: unknown) =>
          item && typeof item === "object" && (item as Record<string, unknown>).kind
            ? substituteProps(item as ASTNode, inner.props, inner.propExprMap, key === "arms" ? new Set(bodyScope) : listScope)
            : item,
        );
      }
    }
    if (cloned.emptyChild && typeof cloned.emptyChild === "object" && (cloned.emptyChild as Record<string, unknown>).kind) {
      cloned.emptyChild = substituteProps(cloned.emptyChild as ASTNode, props, propExprMap, new Set(bodyScope));
    }
    return cloned as unknown as ASTNode;
  }

  // Other node kinds: recurse into any array fields that look like node lists
  for (const key of Object.keys(cloned)) {
    if (key === "span" || key === "id") continue;
    if (Array.isArray(cloned[key])) {
      cloned[key] = (cloned[key] as unknown[]).map((item: unknown) => {
        if (item && typeof item === "object" && (item as Record<string, unknown>).kind) {
          return substituteProps(item as ASTNode, props, propExprMap, bodyScope);
        }
        return item;
      });
    }
  }

  return cloned as unknown as ASTNode;
}


// ---------------------------------------------------------------------------
// Class attribute merging
// ---------------------------------------------------------------------------

/**
 * Merge class attribute values.
 *
 * Rule: base (from component definition) + caller (space-separated), deduplicating
 * extra spaces. The base class from the component definition appears first.
 */
function mergeClasses(baseClass: string | null, callerClass: string | null): string | null {
  const base = (baseClass ?? "").trim();
  const caller = (callerClass ?? "").trim();
  if (!base && !caller) return null;
  if (!base) return caller;
  if (!caller) return base;
  return `${base} ${caller}`;
}

// ---------------------------------------------------------------------------
// Component expansion
// ---------------------------------------------------------------------------

/**
 * Expand a single component reference node.
 *
 * Replaces `node` (a markup node resolved as user-component) with the component's
 * root elements, merging attributes and substituting props.
 *
 * For multi-root components:
 *   - The primary (first) root node receives the full treatment: attrs/class
 *     merging, children injection, prop substitution, bind: wiring.
 *   - Secondary root nodes (index 1+) receive prop substitution only; they
 *     are emitted as siblings after the primary expanded node.
 *
 * Returns an array of expanded nodes (original node wrapped in a single-element
 * array if expansion fails, with error added to ceErrors).
 */
function expandComponentNode(
  node: MarkupNode,
  registry: Map<string, RegistryEntry>,
  filePath: string,
  counter: NodeCounter,
  ceErrors: CEError[]
): MarkupNode[] {
  const componentName = node.tag;
  const def = registry.get(componentName);

  if (!def) {
    // §51.0.D / §15.13.5 / §51.0.K — an unresolved uppercase tag that names a
    // same-file engine is an attempt to MOUNT the engine inside a component
    // body. Same-file engines have NO mount tag (declaration IS mount), and a
    // component body SHALL NOT host an engine — so the tag is doubly-illegal.
    // Divert from the misleading "component not defined" (E-COMPONENT-020) to
    // the precise E-COMPONENT-ENGINE-SCOPE, and DROP the node so the post-CE
    // invariant (VP-2) does not also fire a misleading E-COMPONENT-035 on it.
    // The `!def` gate guarantees this fires only on genuinely-unresolved tags,
    // so a legitimate (same-file or cross-file) component reference is never
    // diverted even if it happens to share a name with an engine.
    if (_currentFileEngineMountNames.has(componentName)) {
      ceErrors.push(makeCEError(
        "E-COMPONENT-ENGINE-SCOPE",
        `E-COMPONENT-ENGINE-SCOPE: \`<${componentName}/>\` mounts the same-file engine ` +
        `\`${componentName}\` inside a component body. Same-file engines have no mount tag — ` +
        `an engine renders at its declaration position (§51.0.D) — and a component body SHALL ` +
        `NOT host an engine (engines are singletons; a component is multi-instance). Render the ` +
        `\`<engine for=${componentName} ...>\` outside the component body, or read the engine's ` +
        `state via \`@cell\` inside the component (§15.13.4). (SPEC §51.0.D + §51.0.K + §34.)`,
        node.span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 },
      ));
      return [];
    }
    // E-COMPONENT-020: unresolved component reference
    ceErrors.push(makeCEError(
      "E-COMPONENT-020",
      `E-COMPONENT-020: Component \`${componentName}\` is not defined in this file. ` +
      `Define it with \`const ${componentName} = <element .../>\` before using it, ` +
      `or check the spelling.`,
      node.span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 },
    ));
    // Leave the node as-is to allow downstream error recovery
    return [node];
  }

  // §17.1 (S469 round 4) — a case-variant gate name on a component USE-SITE is refused
  // (E-GATE-ATTR-CASE) UNLESS it is a prop this component declares (`props={ Show: boolean }`
  // then `<Card Show=@t/>`): a declared prop is the component's own attribute, not a gate.
  {
    const declared = new Set((def.propsDecl ?? []).map((d) => d.name));
    for (const a of (node.attrs ?? []) as Array<{ name?: unknown; span?: Span }>) {
      const lower = a && gateAttrCaseVariant(a.name);
      if (!lower || declared.has(String(a.name))) continue;
      ceErrors.push(makeCEError(GATE_ATTR_CASE_CODE, gateAttrCaseMessage(String(a.name), lower),
        a.span ?? node.span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 }));
    }
  }

  // ---------------------------------------------------------------------------
  // S299 — PER-EXPANSION NODE-ID FRESHNESS.
  //
  // `def.nodes` is the registry's parsed component body, SHARED by every
  // instantiation, and its ids come from `parseComponentBody` →
  // `reparseSynthesizedFile`, which numbers from a counter of its own starting at
  // zero. Two consequences, both reproduced (green compile, 0 warnings):
  //
  //   - the SAME component instantiated twice reused one set of ids, and
  //   - two DIFFERENT components each got their own from-scratch parse, so both
  //     started at the same low numbers and collided with each other.
  //
  // Anything downstream keyed on `node.id` therefore collided. Measured on
  // `<each>`: two list components emitted ONE fence id, so
  // `_scrml_each_renderers[key]` was second-write-wins and every
  // `_scrml_find_each_anchor` resolved to the first fence — executed result was
  // panel 0 rendering panel 1's data and panel 1 rendering empty.
  //
  // Cloning here fixes both `def.nodes` cases at once, because every expansion
  // draws from the FILE-level `counter` (seeded past `maxExistingId`), so ids are
  // unique across instantiations AND across components. Spans are preserved by the
  // cloner, so diagnostics still point at the definition site.
  //
  // SCOPE — what this does NOT cover (adversarial review, S299; do not read the
  // paragraph above as "all duplicate ids are gone"):
  //   - `def.defChildren` (just below) is `.map()`ped but non-CSS entries are
  //     returned BY REFERENCE and CSS entries get a shallow spread that keeps the
  //     id, so the same objects are spliced into every instantiation. Measured
  //     post-CE duplicate-id sweep over 877 corpus files: 28 files → 16 (12 fully
  //     closed, 4 reduced, 0 newly broken). Residual families are defChildren-CSS,
  //     `${children}`/slot-fill, channel-inline, and for/match. The duplicated
  //     kinds are only `text`/`li`/`p`/`logic` — **zero `each-block`** — so nothing
  //     id-DERIVED collides there today. Tracked, not fixed here.
  //   - Native markup-value ids live in a deliberate high band
  //     (`translate-expr.js` `{ next: 900_000_000 }`, so they "can never collide
  //     with a sibling FileAST node id"). Cloning a body RENUMBERS them down into
  //     the per-file range. Harmless — one monotone counter seeded above
  //     `maxExistingId`, and that same comment states the embedded id is not
  //     load-bearing for codegen — but the invariant moved, so it is stated here
  //     rather than discovered later.
  //
  // The cross-FILE half of id collision was already closed independently by
  // `chunk-namespace.ts` (S280/S282), which prefixes every id-derived token with a
  // hash of the source path (`scrml-each:00png1dk_36`). This fix closes the
  // within-file half; the two compose.
  //
  // NB the duplicate-prop diagnostic below deliberately keeps reading
  // `def.nodes[0].attrs` (not the clone): it is a statement about the DEFINITION,
  // not about this instance, it touches no ids, and reading the original is now
  // strictly MORE correct — it is immune to prop substitution.
  // ---------------------------------------------------------------------------
  const freshDefNodes = _deepCloneAst(def.nodes, counter) as MarkupNode[];

  // Primary root node (attrs/class/children merging applies to this one)
  const defNode = freshDefNodes[0];
  // Secondary root nodes (prop substitution only, emitted as siblings)
  const extraDefNodes = freshDefNodes.slice(1);

  // Build a props map from the caller's attribute values
  // Each caller attr (non-class) becomes a named prop: attr.name → string value
  const props = new Map<string, string>();
  const callerAttrs: AttrNode[] = node.attrs ?? [];
  let callerClassValue: string | null = null;

  for (const attr of callerAttrs) {
    if (!attr || !attr.name) continue;
    if (attr.name === "class") {
      // Collect class separately for merging
      if (attr.value && attr.value.kind === "string-literal") {
        callerClassValue = attr.value.value;
      }
      continue;
    }
    // §15.11.1 `bind:propName=@var` (S458): the bindable prop IS the caller's cell
    // inside the body — every read AND write of `propName` is substituted with `@var`,
    // so `visible = false` in a body handler writes `@showModal` and reads stay
    // reactive. (Keyed by the PROP name; a plain `bind:` value is E-ATTR-010.)
    if (attr.name.startsWith("bind:")) {
      if (attr.value && attr.value.kind === "variable-ref" && attr.value.name.startsWith("@")) {
        props.set(attr.name.slice(5), attr.value.name);
      } else if (attr.value && attr.value.kind !== "absent") {
        // S458 (fourth round, N1) — a bind target that is not a cell is refused ONCE, below
        // (E-ATTR-010). For recovery the prop reads as absent (`not`) in the body, so the
        // refusal is not followed by cascading "undeclared `n`" diagnostics.
        props.set(attr.name.slice(5), "null");
      }
      continue;
    }
    // For other attributes: extract string value for prop substitution
    if (attr.value && attr.value.kind === "string-literal") {
      props.set(attr.name, attr.value.value);
    } else if (attr.value && attr.value.kind === "variable-ref") {
      props.set(attr.name, attr.value.name);
    }
  }

  // §14.9 Phase 1.5: Slot detection — group caller children by slot="name"
  const slottedGroups = new Map<string, ASTNode[]>();
  const unslottedChildren: ASTNode[] = [];
  const callerChildrenRaw: ASTNode[] = node.children ?? [];

  for (const child of callerChildrenRaw) {
    if (!child) continue;
    // Check for slot= attribute on markup nodes
    const slotAttr = child.kind === "markup" && (child as MarkupNode).attrs
      ? ((child as MarkupNode).attrs ?? []).find((a: AttrNode) => a.name === "slot")
      : null;
    if (slotAttr && slotAttr.value && slotAttr.value.kind === "string-literal") {
      const slotName = slotAttr.value.value;
      // Validate: slot name must be a declared snippet prop
      if (def.snippetProps.size > 0 && !def.snippetProps.has(slotName)) {
        ceErrors.push(makeCEError(
          "E-COMPONENT-033",
          `E-COMPONENT-033: \`slot="${slotName}"\` does not target a snippet-typed prop on \`${componentName}\`. ` +
          `Declared snippet props: ${[...def.snippetProps.keys()].join(", ") || "(none)"}.`,
          child.span ?? node.span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 },
        ));
      }
      // Validate: slot= on parametric snippet → error
      const snippetDecl = def.snippetProps.get(slotName);
      if (snippetDecl && snippetDecl.snippetParamType !== null) {
        ceErrors.push(makeCEError(
          "E-COMPONENT-034",
          `E-COMPONENT-034: \`slot="${slotName}"\` cannot be used on parametric snippet prop \`${slotName}\`. ` +
          `Parametric snippets require a lambda: \`${slotName}={ (param) => <markup/> }\`.`,
          child.span ?? node.span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 },
        ));
      }
      // Strip slot= from the child's attrs (compile-time only)
      const strippedChild = {
        ...(child as MarkupNode),
        attrs: ((child as MarkupNode).attrs ?? []).filter((a: AttrNode) => a.name !== "slot"),
      } as ASTNode;
      if (!slottedGroups.has(slotName)) slottedGroups.set(slotName, []);
      slottedGroups.get(slotName)!.push(strippedChild);
    } else {
      unslottedChildren.push(child);
    }
  }

  // §16.6 Phase 1.6 (S375-peter) — capture a lambda fill on ANY snippet prop,
  // ARITY-TOLERANT (`g-render-snippet-slot-renders-empty` + its non-parametric
  // sibling + the arity-mismatch crash class).
  //
  // The render SITE for a snippet is fixed by the DECL, not the lambda's arity:
  // a parametric `foo: snippet(v)` is rendered `${render foo(arg)}` (→
  // parametricSnippets, renderParamMatch); a non-parametric `head: snippet` is
  // rendered `${render head()}` (→ slottedGroups, renderMatch). So route the
  // fill by the DECLARED parametric-ness, and admit BOTH `(param) =>` and
  // zero-arg `() =>` lambdas:
  //   • parametric prop + `(v) =>`  → substitute v→arg (the canonical form);
  //   • parametric prop + `() =>`   → body as-is (a zero-arg lambda ignoring arg);
  //   • non-parametric prop + `() =>` → body into slottedGroups;
  //   • non-parametric prop + `(v) =>` → body into slottedGroups (v is unbound —
  //       an author arity mismatch, rendered best-effort, NOT a compiler error).
  // ⚑ Capturing EVERY lambda fill is load-bearing for correctness, not just
  // completeness: the #713 `render`-body live-fallback guard rewrites
  // `render NAME(...)` → `__scrml_render_NAME__(...)`. If a fill is left
  // uncaptured, the render-slot detection never consumes that call and it
  // survives into the client as an UNDEFINED-FUNCTION ReferenceError that kills
  // the whole page at boot. Registering the fill (even an empty body → empty
  // group) guarantees the call is consumed. (Whether a genuine arity mismatch
  // should additionally be a compile diagnostic is a §16.6 semantics question,
  // deferred; the codegen contract here is render-sensibly-and-never-crash.)
  const parametricSnippets = new Map<string, { paramName: string; body: string; span?: Span }>();
  const lambdaRe = /^\s*\(\s*([A-Za-z_$][A-Za-z0-9_$]*)?\s*\)\s*=>\s*([\s\S]+)$/;
  if (def.snippetProps.size > 0) {
    for (const attr of callerAttrs) {
      if (!attr || !attr.name) continue;
      const snippetDecl = def.snippetProps.get(attr.name);
      if (!snippetDecl) continue;
      if (slottedGroups.has(attr.name)) continue; // a slot= fill already won
      if (!attr.value || (attr.value as Record<string, unknown>).kind !== "expr") continue;
      const raw = (attr.value as Record<string, unknown>).raw as string;
      const match = raw.match(lambdaRe);
      if (!match) continue;
      const paramName = match[1] ?? ""; // "" for a zero-arg lambda
      const body = match[2].trim();
      // §4.17 (S462) — markup held in an ATTRIBUTE: the lambda body is raw text
      // until a render site re-parses it, and a fill that is never rendered is
      // never parsed. Parse it here, once, whether or not it renders.
      refuseSnippetLambdaBody(body, filePath, ceErrors, attr.span ?? node.span);
      if (snippetDecl.snippetParamType !== null) {
        // Parametric snippet — rendered `render foo(arg)` via renderParamMatch.
        // Both `(v) =>` (substitute v→arg) and zero-arg `() =>` (body as-is,
        // ignoring the arg — the "" paramName makes the substitution a no-op)
        // are arity-compatible.
        parametricSnippets.set(attr.name, { paramName, body, span: attr.span ?? node.span });
      } else {
        // Non-parametric snippet — rendered `render head()` via renderMatch (no
        // arg). A ZERO-ARG lambda's body renders. A `(param) =>` lambda is an
        // arity MISMATCH — the render site passes no arg, so the param is
        // unbound and a body that references it would `ReferenceError` at boot.
        // Register an EMPTY group: the render call is still consumed (so the
        // #713 live-fallback rewrite's `__scrml_render_NAME__(...)` never
        // survives as an undefined-fn crash), and the mismatched body — which may
        // read the unbound param — is NOT emitted, so it cannot crash either.
        // (Whether an arity mismatch should be a compile diagnostic is a §16.6
        // semantics question, deferred to bryan.)
        const nodes = paramName
          ? []
          : parseSnippetBodyNodes(
              body, filePath, counter, ceErrors,
              node.span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 },
              false,
            );
        slottedGroups.set(attr.name, nodes);
      }
    }
  }

  // Phase 2: typed props validation (§15.10)
  {
    const propsDecl = def.propsDecl;

    if (propsDecl && propsDecl.length > 0) {
      const declaredNames = new Set(propsDecl.map((p: PropDecl) => p.name));
      const callerPropNames = new Set(
        callerAttrs.filter((a: AttrNode) => a && a.name && a.name !== "class")
          // §15.11.1: strip bind: prefix so bind:propName matches prop named propName
          .map((a: AttrNode) => a.name.startsWith("bind:") ? a.name.slice(5) : a.name)
      );

      // E-COMPONENT-010: Missing required props (§14.9: snippet props fulfilled by slot= children or lambda)
      for (const decl of propsDecl) {
        if (!decl.optional && decl.default === null && !callerPropNames.has(decl.name)
            && !(decl.isSnippet && slottedGroups.has(decl.name))
            && !(decl.isSnippet && parametricSnippets.has(decl.name))) {
          ceErrors.push(makeCEError(
            "E-COMPONENT-010",
            `E-COMPONENT-010: Required prop \`${decl.name}\` (type: ${decl.type}) is missing ` +
            `at \`<${componentName}/>\` call site. ` +
            // S459 round 6 (L4) — a `bind` prop is supplied by binding a cell, not a value.
            (decl.bindable
              ? `Bind it at the call site: \`<${componentName} bind:${decl.name}=@cell/>\`.`
              : `Declare it as \`${decl.name}="value"\` on the call site.`),
            node.span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 },
          ));
        }
      }

      // S459 round 6 (F4) — §15.11.4: "The compiler SHALL verify at the call site that the
      // value provided for a function-typed prop is assignable to the declared function
      // signature. A type mismatch SHALL be E-TYPE-031." A LITERAL (string / number /
      // boolean / array / object) is never a function; a name or other expression is
      // judged downstream (its type is not known here).
      for (const attr of callerAttrs) {
        if (!attr || !attr.name || !attr.value) continue;
        const decl = propsDecl.find((p: PropDecl) => p.name === attr.name);
        if (!decl || decl.isSnippet || !isFunctionType(decl.type)) continue;
        const v = attr.value as { kind: string; value?: string; exprNode?: ExprNode; raw?: string };
        let litShown: string | null = null;
        // S459 round 7 — `not` inhabits an OPTIONAL function prop's type (`fn | not`,
        // §15.11.4: an omitted optional prop "SHALL have value `not`"), so passing it is
        // admitted there; a required function prop does not admit it.
        const isNotValue = (v.kind === "expr" && v.exprNode && v.exprNode.kind === "lit"
            && ["not", "null", "undefined"].includes(String((v.exprNode as LitExpr).litType)))
          || (v.kind === "variable-ref" && (v as { name?: string }).name === "not");
        if (isNotValue && decl.optional) continue;
        if (isNotValue) litShown = "not";
        else if (v.kind === "string-literal") litShown = `"${v.value ?? ""}"`;
        else if (v.kind === "expr" && v.exprNode
          && (v.exprNode.kind === "lit" || v.exprNode.kind === "array" || v.exprNode.kind === "object")) {
          litShown = String(v.raw ?? emitStringFromTree(v.exprNode));
        }
        if (litShown !== null) {
          ceErrors.push(makeCEError(
            "E-TYPE-031",
            `E-TYPE-031: \`${attr.name}=${litShown}\` passes a non-function value to the ` +
            `function-typed prop \`${attr.name}: ${decl.type}\` of \`<${componentName}>\` (§15.11.4). ` +
            `Pass a function: \`${attr.name}=handlerName\` or \`${attr.name}=\${(…) => …}\`.`,
            attr.span ?? node.span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 },
          ));
        }
      }

      // E-COMPONENT-011: Extra undeclared props
      // Note: bind:propName attrs use the base prop name for lookup (strip "bind:" prefix)
      for (const attr of callerAttrs) {
        if (!attr || !attr.name || attr.name === "class") continue;
        const effectiveName = attr.name.startsWith("bind:") ? attr.name.slice(5) : attr.name;
        if (!declaredNames.has(effectiveName)) {
          ceErrors.push(makeCEError(
            "E-COMPONENT-011",
            `E-COMPONENT-011: Prop \`${effectiveName}\` is not declared in \`${componentName}\`'s ` +
            `props block. Declared props: ${propsDecl.map((p: PropDecl) => p.name).join(", ")}.`,
            attr.span ?? node.span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 },
          ));
        }
      }

      // E-COMPONENT-012: Duplicate prop name in props block and BARE (valueless, §15.1
      // `prop1`) attribute on def root. A VALUED root attribute with a declared prop's
      // name (`href=${href}`, `href=href`, `href="/p/${href}"`) is the body WRITING its
      // root attribute, not a second declaration (§15.10, S458 "D1").
      const defNodeAttrs = (def.nodes[0].attrs ?? []).filter(
        (a: AttrNode) => a && a.name !== "class" && (!a.value || a.value.kind === "absent"),
      );
      for (const defAttr of defNodeAttrs) {
        if (declaredNames.has(defAttr.name)) {
          ceErrors.push(makeCEError(
            "E-COMPONENT-012",
            `E-COMPONENT-012: Prop \`${defAttr.name}\` is declared in both the \`props\` block ` +
            `and as a bare attribute on \`${componentName}\`'s root element. ` +
            `Remove the duplicate — use the \`props\` block or the bare attribute, not both.`,
            defAttr.span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 },
          ));
        }
      }

      // §15.11.1: bind: call-site validation
      // For each bind:propName=@var attr, validate the prop is declared as bindable
      // and that the RHS is an @-prefixed reactive variable.
      for (const attr of callerAttrs) {
        if (!attr || !attr.name || !attr.name.startsWith("bind:")) continue;
        const propName = attr.name.slice(5); // "bind:visible" → "visible"
        const declaredProp = propsDecl.find((p: PropDecl) => p.name === propName);
        const attrSpan = attr.span ?? node.span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 };

        if (declaredProp && !declaredProp.bindable) {
          // E-COMPONENT-013: prop exists but is not declared as bindable
          ceErrors.push(makeCEError(
            "E-COMPONENT-013",
            `E-COMPONENT-013: Prop \`${propName}\` on component \`${componentName}\` is not declared as bindable. ` +
            `Change the \`props\` block to \`bind ${propName}: type\` to allow two-way binding, ` +
            `or remove the \`bind:\` prefix and pass a value directly.`,
            attrSpan,
          ));
        }

        // E-ATTR-010 (component form): RHS must be @-prefixed reactive variable
        if (attr.value) {
          if (attr.value.kind === "variable-ref" && !attr.value.name.startsWith("@")) {
            ceErrors.push(makeCEError(
              "E-ATTR-010",
              `E-ATTR-010: \`${attr.name}\` requires a reactive \`@\` variable (§15.11.1: ` +
              `\`bind:${propName}=@cell\`). \`${attr.value.name}\` is not a cell. ` +
              `Bind a cell (\`@${attr.value.name}\` if that is the cell you mean), or pass the value without \`bind:\`.`,
              attrSpan,
            ));
          } else if (attr.value.kind === "variable-ref" && !/^@[A-Za-z_$][\w$]*$/.test(attr.value.name)) {
            // §15.11.1 grammar: `component-bind-attr ::= 'bind:' identifier '=' '@' identifier`
            // — a whole cell, not a member / index path (`bind:n=@v.k`).
            ceErrors.push(makeCEError(
              "E-ATTR-010",
              `E-ATTR-010: \`${attr.name}\` requires a reactive \`@\` variable (§15.11.1: ` +
              `\`bind:${propName}=@cell\`). \`${attr.value.name}\` is a path into a cell, not a cell. ` +
              `Bind a whole cell, or pass the value without \`bind:\`.`,
              attrSpan,
            ));
          } else if (attr.value.kind === "variable-ref" && _currentFileDerivedCellNames.has(attr.value.name.slice(1))) {
            // S458 F3 — a `bind:` channel WRITES the caller's cell (§15.11.1); a
            // `const <name>` derived cell is not writable (§6.6.8). Refused at the bind
            // site, with the code a direct write gets.
            ceErrors.push(makeCEError(
              "E-DERIVED-WRITE",
              `E-DERIVED-WRITE: \`${attr.name}=${attr.value.name}\` binds a derived reactive value. ` +
              `A \`bind:\` prop writes back to the caller's cell (§15.11.1), and \`const <name>\` ` +
              `bindings are immutable (SPEC §6.6.8 + §34). Bind a writable cell, or pass ` +
              `\`${propName}=${attr.value.name}\` by value.`,
              attrSpan,
            ));
          } else if (attr.value.kind === "expr" || attr.value.kind === "call-ref") {
            // S458 — `bind:n=${@w + 1}` / `bind:n=f()`: an expression has no cell to write.
            const shown = attr.value.kind === "expr" ? String(attr.value.raw ?? "") : `${attr.value.name}(…)`;
            // S459 L4 — `bind:n=${@v}`: the value IS a whole cell, only wrapped in an
            // interpolation; the grammar (§15.11.1 `'bind:' identifier '=' '@' identifier`)
            // takes the bare cell. Say so, rather than calling the cell an expression.
            const ev = attr.value.kind === "expr" ? (attr.value as { exprNode?: ExprNode }).exprNode : undefined;
            const wrappedCell = ev && ev.kind === "ident" && /^@[A-Za-z_$][\w$]*$/.test((ev as IdentExpr).name)
              ? (ev as IdentExpr).name
              : (/^\s*@[A-Za-z_$][\w$]*\s*$/.test(shown) ? shown.trim() : "");
            ceErrors.push(makeCEError(
              "E-ATTR-010",
              wrappedCell
                ? `E-ATTR-010: \`${attr.name}\` takes the bare cell (§15.11.1: \`bind:${propName}=@cell\`), ` +
                  `not an interpolation. Write \`bind:${propName}=${wrappedCell}\`.`
                : `E-ATTR-010: \`${attr.name}\` requires a reactive \`@\` variable (§15.11.1: ` +
                  `\`bind:${propName}=@cell\`). \`${shown}\` is an expression, not a cell — a \`bind:\` ` +
                  `prop is written back, and an expression cannot be. Bind a cell, or pass the value ` +
                  `without \`bind:\`.`,
              attrSpan,
            ));
          } else if (attr.value.kind === "string-literal") {
            ceErrors.push(makeCEError(
              "E-ATTR-010",
              `E-ATTR-010: \`${attr.name}\` requires a reactive \`@\` variable. ` +
              `Got a string literal \`"${attr.value.value}"\` instead. ` +
              `Use an \`@\`-prefixed reactive variable, e.g. \`${attr.name}=@myVar\`.`,
              attrSpan,
            ));
          }
        }
      }

      // Apply defaults and null-fill for optional props not provided at call site
      for (const decl of propsDecl) {
        if (callerPropNames.has(decl.name)) continue; // caller provided it
        if (decl.default !== null) {
          props.set(decl.name, decl.default); // use declared default
        } else if (decl.optional) {
          // An optional SNIPPET prop that was actually FILLED (via `slot=` →
          // slottedGroups, or a lambda → parametricSnippets) is PRESENT: its
          // `<prop> is some` guard must be true. The generic null-fill makes the
          // guard `null !== null` (always false) and silently drops the FILLED
          // slot's guarded region — g-snippet-prop-in-is-some-guard-substitutes-null
          // (breaks the flagship examples/12). Fill a truthy sentinel for a present
          // snippet (the render path uses slottedGroups directly, not this value);
          // keep `null` only for a genuinely absent optional.
          const snippetPresent = decl.isSnippet
            && (slottedGroups.has(decl.name) || parametricSnippets.has(decl.name));
          props.set(decl.name, snippetPresent ? "true" : "null");
        }
      }
    }
  }

  // F-COMPONENT-004: Build the typed-ExprNode form of each prop value for
  // logic-block substitution. The string-form `props` map is still used for
  // markup-text and string-literal-attr substitution.
  const propExprMap = buildPropExprMap(props, callerAttrs, def.propsDecl, filePath ?? (node.span?.file ?? ""), node.span ?? { file: filePath ?? "", start: 0, end: 0, line: 1, col: 1 });
  registerAttrTextPropMaps(props, propExprMap, callerAttrs);

  // S458 F2 — record every body WRITE to a declared prop while substituting; only a
  // prop the caller bound with `bind:prop=@cell` may be written (§15.11.1, §15.13.2).
  const prevWriteCtx = _propWriteCtx;
  const writeCtx = {
    declared: new Set(((def.propsDecl ?? []) as PropDecl[]).map((p: PropDecl) => p.name)),
    bound: new Set(
      callerAttrs
        .filter((a: AttrNode) => a && typeof a.name === "string" && a.name.startsWith("bind:"))
        .map((a: AttrNode) => a.name.slice(5)),
    ),
    written: new Set<string>(),
    unsubstitutable: new Map<string, string>(),
  };
  _propWriteCtx = writeCtx;

  // Clone and substitute props into the definition's primary root node
  // S459 H1 — ONE component scope, shared by the primary root and every secondary root
  // in source order (see `substituteProps`).
  const componentScope = new Set<string>();
  let expanded = substituteProps(defNode, props, propExprMap, componentScope) as MarkupNode;

  // Merge class attribute:
  // Find the base class on the definition root element.
  // g-each-inline-component-prop-member-unsubstituted (Approach B, step 3):
  // read the base class from the POST-substitution `expanded` node, not the raw
  // `defNode`. The def root class may carry a `${...}` interp that references a
  // prop (`class="pill ${cls(status)}"`); `substituteProps`/`substituteInterpSegments`
  // already rewrote that prop on `expanded.attrs` (`status`->`l.status`). Sourcing
  // from `defNode` here would discard the substitution and ship the raw prop-name
  // (the `g-inlined-component-root-class-interp-raw` case-c symptom).
  const defAttrs: AttrNode[] = expanded.attrs ?? defNode.attrs ?? [];
  const baseClassAttr = defAttrs.find((a: AttrNode) => a && a.name === "class");
  const baseClassValue = baseClassAttr && baseClassAttr.value && baseClassAttr.value.kind === "string-literal"
    ? baseClassAttr.value.value
    : null;

  const mergedClass = mergeClasses(baseClassValue, callerClassValue);

  // Merge caller attrs onto the expanded node:
  // - class: already handled via mergeClasses
  // - a DECLARED prop (§15.10 `props` block; `bind:name` counts as `name`) is the
  //   component's INPUT, never an attribute of the expanded root (§15.10, S458 "D1";
  //   §66.14 rule 4 — use-site attributes are construction). It is consumed by prop
  //   substitution above and leaves the root's `attrs` here, at the ONE merge every
  //   expansion path goes through, so no emitter can write it. A body that wants the
  //   value on its root writes it there (`href=${href}`), and that def attr survives
  //   the merge. The caller's attr nodes are kept on `_callSiteProps` for the checks
  //   that judge what the caller wrote (scope, handler-reference diagnostics).
  // - all other caller attrs override def attrs (caller wins for non-class conflicts)
  const rootDeclaredPropNames = new Set(
    (def.propsDecl ?? []).map((p: PropDecl) => p.name),
  );
  const isCallSiteDeclaredProp = (a: AttrNode): boolean =>
    rootDeclaredPropNames.has(a.name.startsWith("bind:") ? a.name.slice(5) : a.name);
  // A `bind:` whose target is not an `@` cell was already refused (E-ATTR-010, one
  // message — S458 N1); it is not handed on to be judged again as an expression.
  const isRefusedBindTarget = (a: AttrNode): boolean =>
    a.name.startsWith("bind:") && !!a.value && a.value.kind !== "absent"
    && !(a.value.kind === "variable-ref" && (a.value as { name: string }).name.startsWith("@"));
  const callSiteProps = callerAttrs.filter(
    (a: AttrNode) => a && a.name && a.name !== "class" && isCallSiteDeclaredProp(a) && !isRefusedBindTarget(a),
  );
  const callerNonClassAttrs = callerAttrs.filter(
    (a: AttrNode) => a && a.name !== "class" && !isCallSiteDeclaredProp(a),
  );
  const defNonClassAttrs = (expanded.attrs ?? []).filter((a: AttrNode) => a && a.name !== "class");

  // Build merged attrs: start with def attrs (non-class), then override with caller attrs
  const callerAttrNames = new Set(callerNonClassAttrs.map((a: AttrNode) => a.name));
  const mergedNonClassAttrs = [
    ...defNonClassAttrs.filter((a: AttrNode) => !callerAttrNames.has(a.name)),
    ...callerNonClassAttrs,
  ];

  // Reconstruct attrs with merged class first (if present)
  const newAttrs: AttrNode[] = [];
  if (mergedClass !== null) {
    newAttrs.push({
      name: "class",
      value: { kind: "string-literal", value: mergedClass, span: baseClassAttr?.span ?? node.span } as AttrValue,
      span: baseClassAttr?.span ?? node.span,
    });
  }
  newAttrs.push(...mergedNonClassAttrs);

  // Handle children: merge definition children + caller children
  // Use callerChildrenRaw (all caller children) for the overall injection,
  // plus slottedGroups/unslottedChildren from slot detection (Phase 1.5)
  const callerChildren: ASTNode[] = callerChildrenRaw;
  let finalChildren: ASTNode[] = expanded.children ?? [];

  // CE Phase 2: inject definition-body children (#{}, markup, logic siblings)
  const defChildren: ASTNode[] = (def.defChildren || []).map((dc: ASTNode) => {
    // Tag CSS blocks with component scope for @scope wrapping
    if (dc.kind === "css-inline" || dc.kind === "css") {
      return { ...dc, _componentScope: (node as MarkupNode).tag } as ASTNode;
    }
    return dc;
  });
  if (defChildren.length > 0) {
    finalChildren = [...defChildren, ...finalChildren];
  }

  if (callerChildren.length > 0 || slottedGroups.size > 0 || parametricSnippets.size > 0) {
    finalChildren = injectChildren(
      finalChildren, callerChildren,
      slottedGroups, unslottedChildren,
      ceErrors, componentName, filePath,
      node.span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 },
      parametricSnippets, counter,
    );
  }

  // §15.11.1 (S458): NO `_bindProps` sync metadata. A `bind:propName=@var` prop is
  // substituted with `@var` throughout the body (the props-map build above), so the
  // body reads and writes the caller's cell directly — the two-way channel IS the
  // cell. The former codegen sync mirrored the caller's cell into a GLOBAL cell
  // named after the prop (`visible`), which every instance shared: two instances
  // bound to different cells cross-wrote each other through it, and the body's
  // `visible = false` never reached it (an undeclared JS global).

  // Resolve `if=` conditions that reference optional snippet props at compile time.
  // When an element has `if=(not (propName is not))` and the optional snippet prop
  // was not provided by the caller, remove the element. When provided, strip the if=.
  const _propsDecl = def.propsDecl ?? [];
  const optionalSnippetNames = new Set(
    (_propsDecl as PropDecl[]).filter((d: PropDecl) => d.isSnippet && d.optional).map((d: PropDecl) => d.name)
  );
  if (optionalSnippetNames.size > 0) {
    resolveSnippetIfConditions(finalChildren, optionalSnippetNames, slottedGroups, parametricSnippets);
  }

  // §14.8.8 (S175 — typed-SQL-row Tranche 2, T2b) — cross-file typed-prop
  // contract metadata. For each prop declared with a developer-authored
  // `:struct`-NAMED type (e.g. `props={ load: LoadCardRow }`) where the caller
  // passed a value expression, record a CHECK descriptor carrying the contract
  // TYPE NAME + the caller's value ExprNode + the call-site span. CE has the
  // contract type STRING and the value ExprNode, but NOT resolved types; the TS
  // stage (which resolves the value's type + the imported `:struct`) reads this
  // sidecar in the `markup` case and runs the BOUNDED width-subtyping check
  // (firing E-SQL-ROW-CONTRACT-MISMATCH when a SQL-projection-row value fails to
  // width-subtype into the contract). Codegen ignores `__propContractChecks`.
  //
  // Bounded recording: only props whose declared type is a single bare
  // identifier (a candidate named `:struct` — `LoadCardRow`) are recorded.
  // Primitive / snippet / function / `asIs` / optional-`?` prop types are NOT
  // contract checks (a primitive prop is value-passed, not a row contract). The
  // TS side further gates on the value actually being a SQL-projection row, so a
  // recorded non-row value simply no-ops.
  const __propContractChecks: Array<{ propName: string; contractType: string; valueExprNode: ExprNode; span: Span }> = [];
  for (const decl of (def.propsDecl ?? []) as PropDecl[]) {
    if (!decl || !decl.name) continue;
    if (decl.isSnippet) continue;                       // §14.9 snippet prop — not a row contract.
    if (decl.bindable) continue;                        // bind: prop — primitive, §15.11.1.
    const typeStr = typeof decl.type === "string" ? decl.type.trim() : "";
    // A candidate `:struct` contract is a single bare PascalCase-ish identifier.
    // Primitives (string/number/boolean), `asIs`, function types (`=>`),
    // unions, arrays, and inline object types are NOT named-struct contracts.
    if (!/^[A-Z][A-Za-z0-9_]*$/.test(typeStr)) continue;
    if (typeStr === "Snippet") continue;
    const valueExpr = propExprMap.get(decl.name);
    if (!valueExpr) continue;
    __propContractChecks.push({
      propName: decl.name,
      contractType: typeStr,
      valueExprNode: valueExpr,
      span: node.span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 },
    });
  }

  // Assign a new ID to the primary expanded node
  const expandedNode = {
    ...expanded,
    id: ++counter.next,
    attrs: newAttrs,
    children: finalChildren,
    // Mark as expanded — no longer a component reference
    isComponent: false,
    _expandedFrom: componentName,
    // §5.2 executable-sink rule (S456) — the call site, so VP-3 can anchor a refusal of an
    // attribute whose EXPANDED value (the caller's prop text substituted in) is a sink.
    _expansionSiteSpan: node.span,
    // i81 (S239 finding 7) — the DECLARED prop names of the component this root
    // came from. After expansion the root's `attrs` are a MERGE of the
    // definition's own attributes and the call site's props, and downstream
    // codegen cannot tell them apart: the tag is the definition's root element
    // (`div`), not `List`. emit-html's reactive value-attr emitter needs exactly
    // this distinction — a call-site PROP is a compiler construct and must never
    // be lowered to a DOM attribute (a §14.9 parametric-snippet prop is a lambda
    // returning MARKUP, which lowered to markup spliced into JS), whereas the
    // component's OWN `class=(…)`/`style=(…)` on its root is an ordinary
    // reactive attribute that SHOULD lower. Keying off `_expandedFrom` alone
    // conflated the two and left #81 unfixed for every component root.
    // Name-based, not identity-based, because `substituteProps` rebuilds the
    // attr nodes.
    ...(def.propsDecl && def.propsDecl.length > 0
      ? { _componentPropNames: def.propsDecl.map((p: PropDecl) => p.name) }
      : {}),
    // S458 "D1" — the caller's declared-prop attr nodes, OFF `attrs` (see the merge
    // above). Read by the type system only; no emitter reads this field.
    ...(callSiteProps.length > 0 ? { _callSiteProps: callSiteProps } : {}),
    ...(__propContractChecks.length > 0 ? { __propContractChecks } : {}),
  } as MarkupNode;

  // Expand secondary root nodes: prop substitution only, no attr/class/children merging
  const secondaryNodes: MarkupNode[] = extraDefNodes.map((extraNode: MarkupNode) => ({
    ...(substituteProps(extraNode, props, propExprMap, componentScope) as MarkupNode),
    id: ++counter.next,
    isComponent: false,
    _expandedFrom: componentName,
    _expansionSiteSpan: node.span,
  }));

  // S458 F2 — refuse every body write to a prop the caller did not bind with `bind:`
  // (by-value, or an unbound bindable prop): E-COMPONENT-PROP-WRITE (§15.11.1, §34 —
  // ruling user-voice S458 "your recs on both D1 codes"). A write is never lowered onto
  // the caller's cell.
  _propWriteCtx = prevWriteCtx;
  for (const name of writeCtx.written) {
    const decl = ((def.propsDecl ?? []) as PropDecl[]).find((p: PropDecl) => p.name === name);
    // S459 L4 — the message names what THIS call site did (passed by value, or omitted)
    // and the one fix that applies (a `bind` prop only needs binding at the call site).
    const passed = callerAttrs.some((a: AttrNode) => a && a.name === name);
    const how = passed ? "which this call site passes by value" : "which this call site does not bind (it omits the prop)";
    const why = decl && decl.bindable
      ? `\`${name}\` is declared \`bind ${name}\`, but without \`bind:${name}=@cell\` at the call ` +
        `site there is no cell to write: impl#1 has no per-instance cell for an unbound bindable ` +
        `prop (§66.15.1 carried divergence). Bind it at the call site ` +
        `(\`<${componentName} bind:${name}=@cell/>\`), or copy the prop into a cell the component owns.`
      : `\`${name}\` is a by-value prop — captured once at mount (§15.13.2) — and only a ` +
        `\`bind\` prop the caller binds may be written (§15.11.1). Declare \`bind ${name}: T\` and ` +
        `bind it at the call site (\`<${componentName} bind:${name}=@cell/>\`), or copy the prop ` +
        `into a cell the component owns.`;
    ceErrors.push(makeCEError(
      "E-COMPONENT-PROP-WRITE",
      `E-COMPONENT-PROP-WRITE: the body of \`<${componentName}>\` writes its prop \`${name}\`, ` +
      `${how}. ${why}`,
      node.span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 },
    ));
  }

  // S458 (third round) — a prop referenced in text the compiler cannot parse is NOT
  // text-substituted; the identifier would reach the page unbound, so it is refused:
  // E-SCOPE-001, whose §34 row names this case (ruling user-voice S458 "your recs on
  // both D1 codes").
  for (const [name, text] of writeCtx.unsubstitutable) {
    const shown = text.length > 80 ? text.slice(0, 77) + "..." : text;
    ceErrors.push(makeCEError(
      "E-SCOPE-001",
      `E-SCOPE-001: the body of \`<${componentName}>\` uses its prop \`${name}\` inside an ` +
      `expression the compiler could not parse (\`${shown}\`), so the prop cannot be ` +
      `substituted there and \`${name}\` would be unbound at runtime. Rewrite the expression ` +
      `(check its quotes and operators), or move it into a function in the component body.`,
      node.span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 },
    ));
  }

  return [expandedNode, ...secondaryNodes];
}


/**
 * Inject caller children into the expanded component markup tree.
 *
 * A `${children}` slot is represented as a logic node with a bare-expr "children".
 * When found, it is replaced by the caller's children nodes.
 *
 * §14.9: `${...}` spread → unslotted children; `${render name()}` → slotted group.
 *
 * If no explicit slot is found, caller children are appended to the end of
 * the component's root element children.
 */
/**
 * §4.17 (S462) — refuse a `<script>` / `<style>` element in a snippet-lambda
 * attribute body (`row={ (item) => <script>…</script> }`), decided on the body
 * parsed exactly as a render site parses it (a plain-markup wrapper): the block
 * splitter's refusal marker becomes an element node and the builder's structural
 * check reports it. Reported once, at the call-site attribute.
 */
function refuseSnippetLambdaBody(body: string, filePath: string, ceErrors: CEError[], span: Span | undefined): void {
  if (!body.trim()) return;
  // The block splitter refuses an element at its own opener (and the builder then
  // does not report that marker again); every other position is the builder's.
  let errors: Array<{ code: string }> = [];
  try {
    const bs = splitBlocks(filePath, `<div>\n${body}\n</div>\n`);
    const tab = buildAST(bs) as { errors: TABErrorInfo[] };
    errors = [...((bs as { errors?: Array<{ code: string }> }).errors ?? []), ...(tab.errors ?? [])];
  } catch {
    return;
  }
  const at = span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 };
  const seen = new Set<string>();
  for (const e of errors) {
    if (e.code !== "E-SCRIPT-001" && e.code !== "E-STYLE-001") continue;
    if (seen.has(e.code)) continue;
    seen.add(e.code);
    const tag = e.code === "E-STYLE-001" ? "style" : "script";
    ceErrors.push(makeCEError(e.code, `${e.code}: ${refusedElementMessage(e.code, tag, "in a snippet lambda attribute value")}`, at));
  }
}

/**
 * g-render-snippet-slot-renders-empty (default-pipeline parametric limb, S375-peter).
 *
 * A parametric snippet fill `foot={ (v) => <span>F${v}</span> }` rendered via
 * `${render foot(arg)}` used to be substituted by pushing a
 * `{ kind:"logic", body:[{ kind:"bare-expr", expr: <substituted-string> }] }`
 * node. But codegen was migrated to read `exprNode` (Phase 4d Step 8 — the
 * legacy `bare-expr.expr` string is no longer consumed), so that node emitted
 * NOTHING: the render site rendered empty at exit 0, zero diagnostics.
 *
 * Fix: reparse the (param-substituted) lambda body into REAL AST nodes — markup
 * bodies inject as markup at the render site (mirroring the `slot=` group path),
 * plain-expression bodies inject as a `${expr}` interpolation — and `_deepCloneAst`
 * them with the file-level `counter` so their ids don't collide with the host
 * file's nodes (#273). Errors from the reparse fold into `ceErrors`.
 */
function parseSnippetBodyNodes(
  body: string,
  filePath: string,
  counter: NodeCounter,
  ceErrors?: CEError[],
  span?: Span,
  // §4.17 (S462) — false for a snippet LAMBDA body: its `<script>` / `<style>`
  // was already refused at the call-site attribute (refuseSnippetLambdaBody).
  reportRefusedElements: boolean = true,
  // S491 — where the author wrote the body (the call-site attribute): `span` may be the
  // `${render …}` inside the component body, whose position is relative to that body.
  bodySpan: Span | undefined = span,
): ASTNode[] {
  const trimmed = body.trim();
  if (!trimmed) return [];
  // Distinguish a body that must INTERPOLATE (a string literal, a call, a
  // member/binary expression — these render their VALUE) from one that renders
  // AS-IS (markup, or bare text). A bare IDENTIFIER is deliberately treated as
  // text, NOT interpolated: `foot={ (v) => Active }` wrapped as `${Active}`
  // would `ReferenceError` on an undefined name and kill the whole page at boot
  // (S375 review #1). Rendering it as literal text is the safe default — a body
  // that genuinely means a variable read is written `${var}` or returns markup.
  // (Span note: buildAST numbers the reparsed nodes against the synthetic
  // wrapper; any diagnostic on malformed snippet content folds into
  // ceErrors with the render-site `child.span` — an accurate author position.)
  const asExpr = parseExprToNode(trimmed, filePath, span?.start ?? 0);
  const interpolate = asExpr && asExpr.kind !== "escape-hatch" && asExpr.kind !== "ident";
  // The body is RENDERED content, so it is reparsed inside a plain-markup
  // wrapper whose body is free text (§4.18.1). ⛑ S441: this used to be a
  // synthetic `<program>` wrapper, which is now a code-default body (§40.8
  // S441 bullet) — a bare-word body there would be read as code.
  const wrapped = interpolate
    ? `<div>\n\${${trimmed}}\n</div>\n`
    : `<div>\n${trimmed}\n</div>\n`;
  const bsOut = splitBlocks(filePath, wrapped);
  const tabOut = buildAST(bsOut) as { ast: FileAST; errors: TABErrorInfo[] };
  if (ceErrors) {
    // S491 — a body the splitter cannot close renders nothing (`<span><b>x</span>`): report it
    // where the body was written (one report: the cause).
    for (const e of unreadBodyErrors(bsOut, wrapped, filePath, "snippet body").slice(0, 1)) {
      ceErrors.push(makeCEError(e.code, (e as { baseMessage?: string }).baseMessage ?? e.message, bodySpan ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 }));
    }
    for (const e of tabOut.errors ?? []) {
      if (!reportRefusedElements && (e.code === "E-SCRIPT-001" || e.code === "E-STYLE-001")) continue;
      if ((e.severity ?? "error") === "error") {
        ceErrors.push(makeCEError(e.code, e.message, e.tabSpan ?? span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 }));
      }
    }
  }
  const prog = (tabOut.ast?.nodes ?? []).find(
    (n: unknown) => (n as MarkupNode)?.kind === "markup" && (n as MarkupNode)?.tag === "div",
  ) as MarkupNode | undefined;
  const kids = prog?.children ?? [];
  return _deepCloneAst(kids, counter) as ASTNode[];
}

function injectChildren(
  expandedChildren: ASTNode[],
  callerChildren: ASTNode[],
  slottedGroups?: Map<string, ASTNode[]>,
  unslottedChildren?: ASTNode[],
  ceErrors?: CEError[],
  componentName?: string,
  filePath?: string,
  nodeSpan?: Span,
  parametricSnippets?: Map<string, { paramName: string; body: string; span?: Span }>,
  counter?: NodeCounter,
): ASTNode[] {
  // Shared state across recursive calls — slots found in nested markup still count
  const state = { slotFound: false, spreadFound: false };
  return _injectChildrenWalk(expandedChildren, callerChildren, slottedGroups, unslottedChildren, ceErrors, componentName, filePath, nodeSpan, parametricSnippets, state, counter);
}

function _injectChildrenWalk(
  expandedChildren: ASTNode[],
  callerChildren: ASTNode[],
  slottedGroups?: Map<string, ASTNode[]>,
  unslottedChildren?: ASTNode[],
  ceErrors?: CEError[],
  componentName?: string,
  filePath?: string,
  nodeSpan?: Span,
  parametricSnippets?: Map<string, { paramName: string; body: string; span?: Span }>,
  state: { slotFound: boolean; spreadFound: boolean } = { slotFound: false, spreadFound: false },
  counter?: NodeCounter,
): ASTNode[] {
  const result: ASTNode[] = [];

  // Phase 4d Step 8: render name() / render name(expr) detection moved to ExprNode-only structural match (see __scrml_render_NAME__ unwrapping below).

  for (const child of expandedChildren) {
    if (!child) continue;
    // Detect a ${children} or ${...} or ${render name()} slot
    if (child.kind === "logic") {
      const logicChild = child as LogicNode;

      // Check each body node for special bare-expr patterns
      // Phase 4d Step 8: ExprNode-only ident matching (bare-expr.expr deleted)
      const isChildrenSlot = Array.isArray(logicChild.body) && logicChild.body.some(
        (n: unknown) => {
          const node = n as Record<string, unknown>;
          if (!node || node.kind !== "bare-expr") return false;
          // ExprNode path: skip escape-hatch (cannot represent identifier match)
          if (node.exprNode && (node.exprNode as any).kind !== "escape-hatch") return exprNodeMatchesIdent(node.exprNode as ExprNode, "children");
          return false;
        }
      );

      // §14.9: ${...} spread — substitute with unslotted children
      // The `...` token is not valid JS; ast-builder emits it as an escape-hatch
      // ExprNode with raw === "...".
      const isSpreadSlot = Array.isArray(logicChild.body) && logicChild.body.some(
        (n: unknown) => {
          const node = n as Record<string, unknown>;
          if (!node || node.kind !== "bare-expr") return false;
          const en = node.exprNode as Record<string, unknown> | undefined;
          if (!en) return false;
          if (en.kind === "escape-hatch" && typeof en.raw === "string" && (en.raw as string).trim() === "...") return true;
          if (en.kind !== "escape-hatch") return exprNodeMatchesIdent(en as ExprNode, "...");
          return false;
        }
      );

      // §14.9: ${render name()} — substitute with slotted group
      // §16.6: ${render name(expr)} — parametric snippet substitution
      // Phase 4d Step 8: ExprNode-only structural matching (bare-expr.expr deleted).
      // The expression preprocessor (S39 1e304c8) rewrites `render name(...)` to
      // `__scrml_render_name__(...)` so the ExprNode parser can represent it as a
      // call node. We unwrap that here to detect render-slot patterns.
      let renderMatch: string | null = null;
      let renderParamMatch: { name: string; argExpr: string } | null = null;
      if (Array.isArray(logicChild.body)) {
        for (const n of logicChild.body) {
          if (renderMatch || renderParamMatch) break;
          const node = n as Record<string, unknown>;
          if (!node || node.kind !== "bare-expr") continue;
          if (!node.exprNode) continue;
          const en = node.exprNode as ExprNode;
          if (en.kind !== "call") continue;
          const callee = (en as any).callee;
          if (!callee || callee.kind !== "ident") continue;
          const calleeName = callee.name as string;
          // Only the parser's unforgeable placeholder (placeholder-nonce.ts) —
          // an author-typed `__scrml_render_x__` is an ordinary identifier.
          const renderName = placeholderParam(calleeName, "render");
          const nameM = renderName !== null && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(renderName) ? [calleeName, renderName] : null;
          if (!nameM) continue;
          const args = ((en as any).args ?? []) as ExprNode[];
          if (args.length === 0) {
            renderMatch = nameM[1];
          } else {
            const argExpr = emitStringFromTree(args[0]).trim();
            renderParamMatch = { name: nameM[1], argExpr };
          }
        }
      }

      if (isChildrenSlot) {
        // Replace the slot with the caller's children (backward compat)
        if (state.spreadFound) {
          // E-COMPONENT-030: multiple spreads
          if (ceErrors) {
            ceErrors.push(makeCEError(
              "E-COMPONENT-030",
              `E-COMPONENT-030: Component \`${componentName}\` has multiple \`\${children}\`/\`\${...}\` spreads. ` +
              `Only one spread is allowed per component body.`,
              nodeSpan ?? { file: filePath ?? "", start: 0, end: 0, line: 1, col: 1 },
            ));
          }
        }
        const childrenToInject = unslottedChildren && unslottedChildren.length > 0
          ? unslottedChildren : callerChildren;
        result.push(...childrenToInject);
        state.slotFound = true;
        state.spreadFound = true;
        continue;
      }

      if (isSpreadSlot) {
        // §14.9: ${...} spread → unslotted children
        if (state.spreadFound) {
          if (ceErrors) {
            ceErrors.push(makeCEError(
              "E-COMPONENT-030",
              `E-COMPONENT-030: Component \`${componentName}\` has multiple \`\${children}\`/\`\${...}\` spreads. ` +
              `Only one spread is allowed per component body.`,
              nodeSpan ?? { file: filePath ?? "", start: 0, end: 0, line: 1, col: 1 },
            ));
          }
        }
        const childrenToInject = unslottedChildren && unslottedChildren.length > 0
          ? unslottedChildren : callerChildren;
        result.push(...childrenToInject);
        state.slotFound = true;
        state.spreadFound = true;
        continue;
      }

      if (renderMatch && slottedGroups) {
        // §14.9: ${render name()} → substitute slotted group
        const slotNodes = slottedGroups.get(renderMatch);
        if (slotNodes && slotNodes.length > 0) {
          result.push(...slotNodes);
        }
        state.slotFound = true;
        continue;
      }

      if (renderParamMatch && parametricSnippets) {
        // §16.6: ${render name(expr)} → render the parametric snippet lambda body
        // with its param bound to the render arg.
        const snippet = parametricSnippets.get(renderParamMatch.name);
        if (snippet) {
          // Never silently drop the render node if `counter` is somehow absent
          // (S375 review #2): a high-seeded local counter keeps the reparsed ids
          // from colliding with the host file's, rather than emitting nothing.
          const idCounter = counter ?? { next: 900_000_000 };
          const trimmedBody = snippet.body.trim();
          if (snippet.paramName && trimmedBody === snippet.paramName) {
            // The body IS exactly the param → a param REFERENCE; render the arg
            // VALUE. parseSnippetBodyNodes classifies a bare identifier as TEXT (so
            // a non-param name like `Active` renders literally instead of throwing
            // a ReferenceError), so the bare-param body must be replaced wholesale
            // with the arg here — the AST identifier substitution below never sees
            // a text node.
            result.push(...parseSnippetBodyNodes(renderParamMatch.argExpr, filePath ?? "", idCounter, ceErrors, child.span));
          } else {
            // g-parametric-snippet-param-substitution-is-textual-not-ast: substitute
            // the param at the AST level (identifier positions only), NOT via a
            // textual `\b<param>\b` replace over the raw body — which corrupted the
            // param name where it appears as author TEXT (`the v value`) and never
            // matched a `$`-prefixed name (`\b$x\b` treats `$` as an anchor). Parse
            // the body into REAL AST nodes (fresh ids so codegen renders them —
            // g-render-snippet-slot-renders-empty S375), then rename the param
            // IDENTIFIER to the arg expression through the same node-level
            // substitution component-prop expansion uses; markup / text literals are
            // left untouched. A zero-arg lambda on a parametric prop has an empty
            // paramName — no substitution (the body renders as-is, ignoring the arg).
            let nodes = parseSnippetBodyNodes(snippet.body, filePath ?? "", idCounter, ceErrors, child.span, false, snippet.span);
            if (snippet.paramName) {
              let argNode: ExprNode | null = null;
              try { argNode = parseExprToNode(renderParamMatch.argExpr, filePath ?? "", child.span?.start ?? 0); } catch { argNode = null; }
              if (argNode) {
                const paramMap = new Map<string, ExprNode>([[snippet.paramName, argNode]]);
                // S459 H1 — one scope across the snippet body, in source order (a body
                // declaration named like the param shadows it for what follows).
                const snippetScope = new Set<string>();
                nodes = nodes.map((n) => substituteProps(n, new Map<string, string>(), paramMap, snippetScope));
              }
            }
            result.push(...nodes);
          }
        }
        state.slotFound = true;
        continue;
      }
    }
    // Recurse into markup children to find nested render slots
    // (e.g. <div class="card__header">${render header()}</>)
    if (child.kind === "markup" && Array.isArray((child as MarkupNode).children) && (child as MarkupNode).children!.length > 0) {
      const recursed = _injectChildrenWalk(
        (child as MarkupNode).children!, callerChildren,
        slottedGroups, unslottedChildren,
        ceErrors, componentName, filePath, nodeSpan,
        parametricSnippets, state, counter,
      );
      result.push({ ...child, children: recursed } as ASTNode);
    } else {
      result.push(child);
    }
  }

  if (!state.slotFound && callerChildren.length > 0) {
    // No explicit slot found — append caller children at the end
    result.push(...callerChildren);
  }

  // §14.9: E-COMPONENT-031 — unslotted children but no spread slot.
  // Whitespace-only text nodes (value matches /^\s*$/) are source-format
  // niceties — newlines / indent between slotted children — and do not count
  // as adopter-authored unslotted content for this check. A node like
  // "  hello  " (whitespace surrounding real text) STILL counts.
  // (S94 BSBv3 — fix surfaced by BS-batch v2 sibling-friction note.)
  const hasNonWhitespaceUnslottedChild = unslottedChildren && unslottedChildren.some((c) => {
    if (!c) return false;
    if (c.kind === "text") return !/^\s*$/.test(((c as TextNode).value) ?? "");
    return true;
  });
  if (hasNonWhitespaceUnslottedChild && !state.spreadFound && slottedGroups && slottedGroups.size > 0) {
    if (ceErrors) {
      ceErrors.push(makeCEError(
        "E-COMPONENT-031",
        `E-COMPONENT-031: Component \`${componentName}\` received unslotted children but has no ` +
        `\`\${...}\` or \`\${children}\` spread in its body. Add a spread or assign children to slots.`,
        nodeSpan ?? { file: filePath ?? "", start: 0, end: 0, line: 1, col: 1 },
      ));
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// AST walk and expansion
// ---------------------------------------------------------------------------

/**
 * Recursively walk an array of AST nodes and expand component references.
 *
 * Returns a new array with component nodes replaced by their expansions.
 * Multi-root components produce multiple sibling nodes spread into the result.
 * Mutates nothing — the result is a new array (though subtrees that don't
 * need expansion are reused by reference for efficiency).
 */
function walkAndExpand(
  nodes: ASTNode[],
  registry: Map<string, RegistryEntry>,
  filePath: string,
  counter: NodeCounter,
  ceErrors: CEError[]
): ASTNode[] {
  const result: ASTNode[] = [];

  for (const node of nodes) {
    if (!node || typeof node !== "object") {
      result.push(node);
      continue;
    }

    // Skip component-def nodes — they are consumed here
    if (node.kind === "component-def") {
      continue;
    }

    // Expand component reference nodes
    // P3-FOLLOW: route via isUserComponentMarkup() — NR-authoritative when
    // resolvedKind is set, falls back to legacy isComponent when NR was bypassed.
    if (isUserComponentMarkup(node)) {
      const expandedNodes = expandComponentNode(node as MarkupNode, registry, filePath, counter, ceErrors);
      // For each expanded node: if expansion succeeded the synthesized HTML is no
      // longer a user-component reference. The post-CE invariant (VP-2) catches
      // any residual user-component nodes.
      for (const expanded of expandedNodes) {
        if (expanded && expanded !== node && !isUserComponentMarkup(expanded)) {
          const expandedChildren = walkAndExpand(
            expanded.children ?? [],
            registry, filePath, counter, ceErrors
          );
          result.push({ ...expanded, children: expandedChildren });
        } else {
          result.push(expanded);
        }
      }
      continue;
    }

    // For markup nodes (non-component): recurse into children
    if (node.kind === "markup" || node.kind === "state") {
      const n = node as MarkupNode;
      const newChildren = walkAndExpand(n.children ?? [], registry, filePath, counter, ceErrors);
      // Only create a new object if children changed
      const changed = newChildren.length !== (n.children ?? []).length ||
        newChildren.some((c, i) => c !== (n.children ?? [])[i]);
      if (changed) {
        result.push({ ...node, children: newChildren } as ASTNode);
      } else {
        result.push(node);
      }
      continue;
    }

    // For logic blocks: recurse into body (may contain lift expressions with markup)
    if (node.kind === "logic") {
      const logicNode = node as LogicNode;
      const newBody = walkLogicBody(logicNode.body ?? [], registry, filePath, counter, ceErrors);
      const changed = newBody.length !== (logicNode.body ?? []).length ||
        newBody.some((c, i) => c !== (logicNode.body ?? [])[i]);
      if (changed) {
        result.push({ ...node, body: newBody } as ASTNode);
      } else {
        result.push(node);
      }
      continue;
    }

    // §17.1.1 if-chain (TAB-collapsed): {kind:"if-chain", branches:[{condition, element}], elseBranch}
    // Component refs inside branches must be expanded — same shape as Bug 6 silent-drop:
    // pre-fix, the walker fell through to the "pass through unchanged" tail and left
    // `<MyComponent if=...>` as a literal user-component markup node, which downstream
    // emit-html rendered as `<MyComponent />` text. Bug 2a / S87 Trio B fix.
    if (node.kind === "if-chain") {
      const ifChainNode = node as unknown as {
        kind: "if-chain";
        branches?: Array<{ condition: unknown; element: ASTNode }>;
        elseBranch?: ASTNode | null;
        [k: string]: unknown;
      };
      let chainChanged = false;
      const newBranches = (ifChainNode.branches ?? []).map((branch) => {
        const expandedElement = walkAndExpandSingleMarkup(
          branch.element, registry, filePath, counter, ceErrors
        );
        if (expandedElement !== branch.element) {
          chainChanged = true;
          return { ...branch, element: expandedElement };
        }
        return branch;
      });
      let newElseBranch = ifChainNode.elseBranch ?? null;
      if (newElseBranch) {
        const expandedElse = walkAndExpandSingleMarkup(
          newElseBranch, registry, filePath, counter, ceErrors
        );
        if (expandedElse !== newElseBranch) {
          chainChanged = true;
          newElseBranch = expandedElse;
        }
      }
      if (chainChanged) {
        result.push({ ...ifChainNode, branches: newBranches, elseBranch: newElseBranch } as unknown as ASTNode);
      } else {
        result.push(node);
      }
      continue;
    }

    // g-each-component-and-fn-markup-not-mounted (A) — an `each-block`'s per-item
    // template (`templateChildren`) is NOT `.children`, so the markup/state arm
    // above never descends into it; a `<Row/>` user-component USE-SITE inside
    // `<each>...<Row name=it.name/>...</each>` therefore survived CE unexpanded
    // and leaked into the per-item factory as `document.createElement("Row")`
    // (an unknown `<row>` element — silent non-render, no VP-2 fire because the
    // residual node is buried in templateChildren the invariant does not walk).
    //
    // Expand components inside the per-item template here. CE substitutes the
    // caller-side prop-arg EXPRESSION for the prop reference (`${name}` → the arg
    // `${it.name}`), so the inlined template body carries the each iter-var read;
    // emit-each then lowers `it.name` against the per-item factory closure where
    // `it` is bound (parity with the non-each expansion, which substitutes
    // `${@who}` → a reactive binding). The `<empty>` body is a fallback rendered
    // outside iteration — expand it too. IN-PLACE mutation: a top-level each-block
    // is found via `ast.nodes`, but a match-arm-body / nested each-block is
    // attached BY REFERENCE at codegen (collectEachBlocks re-walks the same node
    // refs), so cloning would orphan the expansion — mutate the arrays in place
    // and push the SAME node ref (mirrors the engine/match bodyChildren discipline).
    if (node.kind === "each-block") {
      const eachNode = node as MarkupNode & {
        templateChildren?: ASTNode[];
        bodyChildren?: ASTNode[];
        emptyChild?: ASTNode;
      };
      const expandInPlace = (arr: ASTNode[] | undefined): void => {
        if (!Array.isArray(arr)) return;
        const nc = walkAndExpand(arr, registry, filePath, counter, ceErrors);
        if (nc.length !== arr.length || nc.some((c, i) => c !== arr[i])) {
          arr.length = 0;
          arr.push(...nc);
        }
      };
      expandInPlace(eachNode.templateChildren);
      // bodyChildren shares node refs with templateChildren (seen-guarded on the
      // codegen side); descend anyway so any node reachable only here expands.
      expandInPlace(eachNode.bodyChildren);
      if (eachNode.emptyChild && typeof eachNode.emptyChild === "object") {
        const ec = walkAndExpandSingleMarkup(eachNode.emptyChild, registry, filePath, counter, ceErrors);
        if (ec !== eachNode.emptyChild) eachNode.emptyChild = ec;
      }
      result.push(node);
      continue;
    }

    // g-formfor-in-match-arm (S177) — engine state-children (`engine-decl`)
    // host their renderable arm bodies under `bodyChildren` (a walkable AST
    // mirror, ast-builder Phase A10). A user-component USE-SITE inside an
    // engine state-child (`<Draft><Badge label="hi"/></>`) lives in that
    // subtree, which the `.children`-only recursion above never reaches — so
    // the `<Badge>` leaked RAW into the engine arm render fn (silent
    // non-render). Recurse into `bodyChildren` here so the component is
    // expanded, exactly as the type-system formFor walker does (r27-c6).
    //
    // (Match block-form `<match>` arm bodies are NOT walkable at this stage —
    // they are raw text in `armsRaw`, re-parsed at codegen. ast-builder now
    // pre-populates `match-block.bodyChildren` with the walkable arm-body AST
    // [g-formfor-in-match-arm], so this same recursion expands a component in a
    // match arm too. The `.arms` field carries no walkable body and is left
    // alone.)
    // `bodyChildren` entries for an engine are the STATE-CHILD wrappers
    // (`<Draft>` / `<Submitted>` / …) — PascalCase markup whose tag is a STATE
    // name, NOT a component. Running the full component-ref walk on the wrapper
    // would mis-fire `isUserComponentMarkup` (E-COMPONENT-020 "`Draft` is not
    // defined"). So descend into each wrapper's OWN `.children` (where the real
    // use-site lives) and into the wrapper's `bodyChildren` (nested engines),
    // leaving the wrapper node itself intact.
    //
    // **IN-PLACE mutation (object identity is load-bearing).** ast-builder
    // stamps a `fileAST.machineDecls` snapshot holding references to the
    // ORIGINAL engine-decl nodes (S163 F1 two-instance-identity precedent);
    // codegen's `collectC12EngineDecls` prefers that snapshot over `ast.nodes`.
    // Match-block arm-body each-blocks are likewise attached BY REFERENCE at
    // codegen. Cloning the engine/match node (`{ ...node, bodyChildren }`)
    // would orphan the expansion from those consumers — so we MUTATE the
    // node's bodyChildren array contents in place (the wrapper's `.children`
    // array is replaced in place too) and push the SAME node ref. The
    // type-system formFor walker uses the same in-place-splice discipline.
    // Expand component use-sites inside the STATE-CHILD / ARM-BODY wrapper
    // arrays. `bodyChildren` = engine state-children (`engine-decl`).
    // `armBodyChildren` = match-block arm bodies (g-formfor-in-match-arm S177;
    // built by ast-builder from `armsRaw`). Both are arrays of markup WRAPPERS
    // whose tag is a state/variant NAME (NOT a component) and whose `.children`
    // host the real use-site. Mutate each wrapper's `.children` in place.
    const expandWrapperArray = (wrappers: ASTNode[]): void => {
      for (const bc of wrappers) {
        if (!bc || typeof bc !== "object") continue;
        const bcNode = bc as MarkupNode & { bodyChildren?: ASTNode[] };
        if (Array.isArray(bcNode.children)) {
          const nc = walkAndExpand(bcNode.children, registry, filePath, counter, ceErrors);
          if (nc.length !== bcNode.children.length || nc.some((c, i) => c !== bcNode.children![i])) {
            // Replace the wrapper's children array contents in place.
            bcNode.children.length = 0;
            bcNode.children.push(...nc);
          }
        }
        // Nested engine/match inside this wrapper — recurse so deeper
        // wrapper arrays (and their use-sites) expand too. walkAndExpand
        // mutates the nested node's arrays in place via this same arm.
        if (Array.isArray(bcNode.bodyChildren) || Array.isArray((bcNode as { armBodyChildren?: ASTNode[] }).armBodyChildren)) {
          walkAndExpand([bcNode as ASTNode], registry, filePath, counter, ceErrors);
        }
      }
    };
    const nodeBodyChildren = (node as { bodyChildren?: ASTNode[] }).bodyChildren;
    if (Array.isArray(nodeBodyChildren)) expandWrapperArray(nodeBodyChildren);
    const nodeArmBodyChildren = (node as { armBodyChildren?: ASTNode[] }).armBodyChildren;
    if (Array.isArray(nodeArmBodyChildren)) expandWrapperArray(nodeArmBodyChildren);
    // node ref unchanged — wrapper arrays mutated in place. Fall through to
    // the pass-through tail so the SAME node ref is pushed.

    // All other node kinds: pass through unchanged
    result.push(node);
  }

  return result;
}

/**
 * Expand a single markup node in a slot that requires single-node output
 * (e.g. an if-chain branch's `element`). When the node is a user-component
 * reference, expand it via `expandComponentNode` and take the first root
 * (multi-root expansion in this slot is an edge case — first-root-only
 * mirrors the lift-expr branch in walkLogicBody, see line ~2199).
 * When the node is a regular markup wrapper, recurse into its children
 * via walkAndExpand.
 */
function walkAndExpandSingleMarkup(
  node: ASTNode,
  registry: Map<string, RegistryEntry>,
  filePath: string,
  counter: NodeCounter,
  ceErrors: CEError[]
): ASTNode {
  if (!node || typeof node !== "object") return node;

  if (isUserComponentMarkup(node)) {
    const expandedNodes = expandComponentNode(node as MarkupNode, registry, filePath, counter, ceErrors);
    const expanded = expandedNodes[0];
    if (!expanded || expanded === node) return node;
    if (!isUserComponentMarkup(expanded)) {
      // Recurse into the expanded body so any nested component refs get expanded too.
      const expandedChildren = walkAndExpand(
        (expanded as MarkupNode).children ?? [],
        registry, filePath, counter, ceErrors
      );
      return { ...(expanded as MarkupNode), children: expandedChildren } as ASTNode;
    }
    return expanded;
  }

  if (node.kind === "markup" || node.kind === "state") {
    const m = node as MarkupNode;
    const newChildren = walkAndExpand(m.children ?? [], registry, filePath, counter, ceErrors);
    const changed = newChildren.length !== (m.children ?? []).length ||
      newChildren.some((c, i) => c !== (m.children ?? [])[i]);
    if (changed) return { ...m, children: newChildren } as ASTNode;
    return node;
  }

  // Other shapes (nested if-chain, etc.): defer to walkAndExpand by wrapping
  // in a single-element array. Returns the first (and only) result.
  const wrapped = walkAndExpand([node], registry, filePath, counter, ceErrors);
  return wrapped[0] ?? node;
}

/**
 * Walk a LogicNode[] body and expand any component references found in
 * lift expressions or nested markup nodes.
 */
/**
 * Resolve `if=` conditions on component body elements that reference snippet props.
 *
 * When a snippet prop was NOT provided by the caller, the `if=` condition is statically
 * false — remove the element entirely. When provided, strip the `if=` attribute
 * (the condition is statically true).
 *
 * Mutates the children array in place by splicing out elements with unmet conditions.
 */
function resolveSnippetIfConditions(
  children: MarkupNode[],
  snippetPropNames: Set<string>,
  slottedGroups: Map<string, MarkupNode[]>,
  parametricSnippets: Map<string, unknown>,
): void {
  for (let i = children.length - 1; i >= 0; i--) {
    const child = children[i];
    if (!child || child.kind !== "markup") continue;

    const attrs = child.attributes ?? child.attrs ?? [];
    const ifAttrIdx = attrs.findIndex((a: any) => a && a.name === "if");
    if (ifAttrIdx >= 0) {
      const ifAttr = attrs[ifAttrIdx];
      const ifVal = ifAttr.value;
      // Check if the `if=` value references a snippet prop name
      const raw = typeof ifVal === "string" ? ifVal
        : ifVal?.raw ?? ifVal?.value ?? "";
      // Match patterns like `not (actions is not)`, `actions is some`, or just `actions`
      for (const propName of snippetPropNames) {
        // Use word boundary check to avoid false matches on substrings
        const propRegex = new RegExp(`\\b${propName}\\b`);
        if (propRegex.test(raw)) {
          const isProvided = slottedGroups.has(propName) || parametricSnippets.has(propName);
          // Determine if the condition tests for presence or absence
          const isPresenceCheck = raw.includes("is some") || raw.includes("is given")
            || raw.includes("not") // `not (x is not)` = presence check
            || (!raw.includes("is not") && raw.trim() === propName); // bare propName
          const conditionMet = isPresenceCheck ? isProvided : !isProvided;
          if (conditionMet) {
            // Strip the if= attribute — condition is statically true
            attrs.splice(ifAttrIdx, 1);
          } else {
            // Remove the element — condition is statically false
            children.splice(i, 1);
          }
          break;
        }
      }
    }

    // Recurse into child markup
    if (child.children) {
      resolveSnippetIfConditions(child.children, snippetPropNames, slottedGroups, parametricSnippets);
    }
  }
}

function walkLogicBody(
  bodyNodes: unknown[],
  registry: Map<string, RegistryEntry>,
  filePath: string,
  counter: NodeCounter,
  ceErrors: CEError[]
): unknown[] {
  const result: unknown[] = [];
  let changed = false;

  for (const node of bodyNodes) {
    if (!node || typeof node !== "object") {
      result.push(node);
      continue;
    }

    const n = node as Record<string, unknown>;

    // Skip component-def nodes — they are consumed by CE
    if (n.kind === "component-def") {
      changed = true;
      continue;
    }

    if (n.kind === "lift-expr" && n.expr && typeof n.expr === "object") {
      const expr = n.expr as Record<string, unknown>;
      if (expr.kind === "markup") {
        const liftMarkup = expr.node as MarkupNode;
        // P3-FOLLOW: route via isUserComponentMarkup().
        if (liftMarkup && liftMarkup.kind === "markup" && isUserComponentMarkup(liftMarkup)) {
          const expandedNodes = expandComponentNode(liftMarkup, registry, filePath, counter, ceErrors);
          // For lift-expr: take the first expanded node (Phase 2 for full multi-root lift)
          const expanded = expandedNodes[0];
          if (expanded && expanded !== liftMarkup) {
            // S95 Bug 5a: recurse into the expanded body's children so any
            // nested user-component references (e.g. Column's body contains
            // `lift <TaskCard .../>`) get expanded too. Pre-fix, the
            // expansion was wrapped into the new lift node without descending
            // into its body — the inner TaskCard ref survived to codegen as
            // `document.createElement("TaskCard")` (phantom DOM). Mirrors the
            // walkAndExpand non-lift path at line ~2150 and the wrapper-element
            // path at line ~2389 below.
            //
            // parseComponentBody (used to materialise the component's stored
            // body) re-parses via BS+TAB only — no NR pass — so nested refs
            // inside the parsed body have isComponent:true but no
            // resolvedKind. isUserComponentMarkup's legacy fallback at
            // line 212 (resolvedKind==null && isComponent===true) is what
            // makes the nested expansion succeed.
            let finalExpanded: MarkupNode = expanded;
            if (!isUserComponentMarkup(expanded)) {
              const expandedChildren = walkAndExpand(
                (expanded as MarkupNode).children ?? [],
                registry, filePath, counter, ceErrors,
              );
              finalExpanded = { ...(expanded as MarkupNode), children: expandedChildren } as MarkupNode;
            }
            const newNode = { ...n, expr: { kind: "markup", node: finalExpanded } };
            result.push(newNode);
            changed = true;
            continue;
          }
        } else if (liftMarkup && liftMarkup.kind === "markup") {
          // F1 (W2): the lift target is a wrapper element (e.g. <li>) — walk
          // its subtree so any nested component references inside the wrapper
          // get expanded. Pre-W2 the wrapper case fell through with the
          // residual user-component child intact, then surfaced as
          // VP-2 E-COMPONENT-035 post-W1 (silent phantom DOM pre-W1).
          const newChildren = walkAndExpand(
            liftMarkup.children ?? [],
            registry, filePath, counter, ceErrors
          );
          const childrenChanged = newChildren.length !== (liftMarkup.children ?? []).length ||
            newChildren.some((c, i) => c !== (liftMarkup.children ?? [])[i]);
          if (childrenChanged) {
            const newLiftMarkup = { ...liftMarkup, children: newChildren };
            const newNode = { ...n, expr: { kind: "markup", node: newLiftMarkup } };
            result.push(newNode);
            changed = true;
            continue;
          }
        }
      }
      // When lift target is a raw string expression (tags inside logic blocks are
      // not block-separated), check if it starts with a component tag name and
      // re-parse through BS+TAB to get a structured markup node for expansion.
      if (expr.kind === "expr" && typeof expr.expr === "string") {
        const rawExpr = (expr.expr as string).trim();
        const tagMatch = rawExpr.match(/^<\s*([A-Z][A-Za-z0-9_]*)/);
        if (tagMatch && registry.has(tagMatch[1])) {
          // Check if this is a bare component reference (just `< Name >` with no children).
          // For bare refs, construct a minimal markup node directly without re-parsing.
          const isBareRef = /^<\s*[A-Z][A-Za-z0-9_]*\s*>?\s*$/.test(rawExpr);
          if (isBareRef) {
            // P3-FOLLOW: stamp NR-authoritative routing fields alongside the
            // legacy isComponent boolean (kept for AST shape backcompat).
            const bareMarkup = {
              kind: "markup" as const,
              tag: tagMatch[1],
              isComponent: true,
              resolvedKind: "user-component" as const,
              resolvedCategory: "user-component" as const,
              attributes: [],
              children: [],
              id: ++counter.next,
            } as unknown as MarkupNode;
            const expandedNodes = expandComponentNode(bareMarkup, registry, filePath, counter, ceErrors);
            const expanded = expandedNodes[0];
            if (expanded && expanded !== bareMarkup) {
              // S95 Bug 5a: recurse into expanded body so nested refs expand.
              let finalExpanded: MarkupNode = expanded;
              if (!isUserComponentMarkup(expanded)) {
                const expandedChildren = walkAndExpand(
                  (expanded as MarkupNode).children ?? [],
                  registry, filePath, counter, ceErrors,
                );
                finalExpanded = { ...(expanded as MarkupNode), children: expandedChildren } as MarkupNode;
              }
              const newNode = { ...n, expr: { kind: "markup", node: finalExpanded } };
              result.push(newNode);
              changed = true;
              continue;
            }
          }
          try {
            // Normalize tokenizer-spaced markup back to compact form for re-parse.
            // The tokenizer inserts spaces around < > / = which prevents the BS
            // from recognizing tags.
            const normalized = rawExpr
              .replace(/< \/ >/g, "</>")
              .replace(/< \/\s*([A-Za-z][A-Za-z0-9]*)\s*>/g, "</$1>")
              .replace(/<\s+([A-Za-z][A-Za-z0-9_]*)/g, "<$1")
              .replace(/\s*=\s*"/g, '="')
              .replace(/"\s*>/g, '">')
              .replace(/\s*\/\s*>/g, "/>")
              .replace(/([^"=])\s*>/g, "$1>");
            const tabResult = reparseSynthesizedFile(filePath, normalized);
            const reparsedNodes = tabResult?.ast?.nodes ?? [];
            // Find the first markup node that is a component reference.
            // P3-FOLLOW note: this re-parse path runs on a freshly-constructed
            // mini-AST (BS+TAB only — no NR), so resolvedKind is not yet stamped.
            // The legacy isComponent boolean is BS's syntactic uppercase-first-char
            // predicate, which is exactly what we need on a raw-string re-parse.
            // isUserComponentMarkup() falls back to isComponent in this case, so
            // it's safe to use here too — but the direct read is clearer about
            // intent (this is a syntactic check, not a routing decision).
            const markupNode = reparsedNodes.find(
              (rn: MarkupNode) => rn && rn.kind === "markup" && rn.isComponent === true
            ) as MarkupNode | undefined;
            if (markupNode) {
              const expandedNodes = expandComponentNode(markupNode, registry, filePath, counter, ceErrors);
              const expanded = expandedNodes[0];
              if (expanded && expanded !== markupNode) {
                // S95 Bug 5a: recurse into expanded body so nested refs expand.
                let finalExpanded: MarkupNode = expanded;
                if (!isUserComponentMarkup(expanded)) {
                  const expandedChildren = walkAndExpand(
                    (expanded as MarkupNode).children ?? [],
                    registry, filePath, counter, ceErrors,
                  );
                  finalExpanded = { ...(expanded as MarkupNode), children: expandedChildren } as MarkupNode;
                }
                const newNode = { ...n, expr: { kind: "markup", node: finalExpanded } };
                result.push(newNode);
                changed = true;
                continue;
              }
            }
          } catch {
            // Re-parse failed — fall through to unmodified node
          }
        }
      }
    }

    // Recurse into nested bodies (for-stmt, if-stmt, etc.)
    let nodeChanged = false;
    const newNode = { ...n };
    for (const key of ["body", "consequent", "alternate"]) {
      if (Array.isArray(n[key])) {
        const newBody = walkLogicBody(n[key] as unknown[], registry, filePath, counter, ceErrors);
        if (newBody !== n[key]) {
          newNode[key] = newBody;
          nodeChanged = true;
        }
      }
    }
    result.push(nodeChanged ? newNode : node);
    if (nodeChanged) changed = true;
  }

  return changed ? result : bodyNodes;
}

// ---------------------------------------------------------------------------
// Component reference scanner
// ---------------------------------------------------------------------------

/**
 * Check whether any node in an AST node array is a user-component reference (NR-authoritative).
 * Used to skip CE processing on files with no component references.
 */
function hasAnyComponentRefs(nodes: ASTNode[]): boolean {
  for (const node of nodes) {
    if (!node || typeof node !== "object") continue;
    // P3-FOLLOW: route via isUserComponentMarkup().
    if (isUserComponentMarkup(node)) return true;
    if ((node.kind === "markup" || node.kind === "state") && Array.isArray((node as MarkupNode).children)) {
      if (hasAnyComponentRefs((node as MarkupNode).children ?? [])) return true;
    }
    if (node.kind === "logic" && Array.isArray((node as LogicNode).body)) {
      if (hasAnyComponentRefsInLogic((node as LogicNode).body ?? [])) return true;
    }
    // §17.1.1 if-chain: descend into branches[].element + elseBranch (Bug 2a fix).
    if (node.kind === "if-chain") {
      const ifc = node as unknown as {
        branches?: Array<{ element?: ASTNode }>;
        elseBranch?: ASTNode | null;
      };
      for (const b of ifc.branches ?? []) {
        if (b && b.element && hasAnyComponentRefs([b.element])) return true;
      }
      if (ifc.elseBranch && hasAnyComponentRefs([ifc.elseBranch])) return true;
    }
  }
  return false;
}

/**
 * Recursively walk a markup-shaped node tree, returning true when any
 * descendant is a user-component (`resolvedKind === "user-component"`). Used by hasAnyComponentRefsInLogic to
 * descend into the lift target subtree (W2 F1 fix).
 */
function markupTreeHasComponentRef(markupNode: unknown): boolean {
  if (!markupNode || typeof markupNode !== "object") return false;
  const m = markupNode as Record<string, unknown>;
  // P3-FOLLOW: route via isUserComponentMarkup().
  if (isUserComponentMarkup(m)) return true;
  // §17.1.1 if-chain: descend into branches[].element + elseBranch (Bug 2a fix).
  if (m.kind === "if-chain") {
    const branches = m.branches as Array<{ element?: unknown }> | undefined;
    for (const b of branches ?? []) {
      if (b && b.element && markupTreeHasComponentRef(b.element)) return true;
    }
    if (m.elseBranch && markupTreeHasComponentRef(m.elseBranch)) return true;
    return false;
  }
  if (Array.isArray(m.children)) {
    for (const child of m.children as unknown[]) {
      if (!child || typeof child !== "object") continue;
      const c = child as Record<string, unknown>;
      if (c.kind === "markup" || c.kind === "state") {
        if (markupTreeHasComponentRef(child)) return true;
      } else if (c.kind === "if-chain") {
        if (markupTreeHasComponentRef(child)) return true;
      } else if (c.kind === "logic" && Array.isArray(c.body)) {
        if (hasAnyComponentRefsInLogic(c.body as unknown[])) return true;
      }
    }
  }
  return false;
}

/**
 * Check whether any logic body node tree contains a component reference.
 *
 * F1 fix (W2): the lift-expr branch must recurse into the entire markup
 * subtree of the lift target — not just check the immediate liftMarkup.
 * Otherwise wrapped patterns (e.g. `lift <li><Comp/></li>`) silently skip
 * CE because the lift target is `<li>` (not a component) but the nested
 * `<Comp/>` IS a component reference. Pre-W2 this surfaced as silent
 * phantom DOM emission (`document.createElement("Comp")`); post-W1 it
 * surfaces as E-COMPONENT-035 from VP-2; post-W2 the gate fires and CE
 * expands the cross-file component correctly.
 */
function hasAnyComponentRefsInLogic(bodyNodes: unknown[]): boolean {
  for (const node of bodyNodes) {
    if (!node || typeof node !== "object") continue;
    const n = node as Record<string, unknown>;
    if (n.kind === "lift-expr" && n.expr && typeof n.expr === "object") {
      const expr = n.expr as Record<string, unknown>;
      if (expr.kind === "markup") {
        // F1: walk the entire markup subtree, not just the root node
        if (markupTreeHasComponentRef(expr.node)) return true;
      }
    }
    // component-def bodies live inside logic blocks; walk their nodes
    if (n.kind === "component-def" && Array.isArray(n.nodes)) {
      // Component DEFINITIONS are consumed by CE — they aren't refs themselves.
      // We do NOT need to recurse here because the registry build pass
      // independently picks them up. Left as a no-op for clarity.
    }
    for (const key of ["body", "consequent", "alternate"]) {
      if (Array.isArray(n[key])) {
        if (hasAnyComponentRefsInLogic(n[key] as unknown[])) return true;
      }
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Public entry point — per-file
// ---------------------------------------------------------------------------

/**
 * Resolve `imp.source` to its canonical lookup key.
 *
 * When `importGraph` is provided (production path post-W2), the lookup uses
 * `entry.absSource` — the absolute filesystem path produced by
 * `module-resolver.buildImportGraph`. This is the same key used by
 * `fileASTMap` and `exportRegistry` in production.
 *
 * When `importGraph` is NOT provided (unit tests that synthesize their own
 * fixtures with arbitrary string keys), the function falls back to the raw
 * `imp.source` so legacy fixtures continue to work. See SPEC §15.14.4
 * for the production-keying invariant.
 */
function lookupKey(
  filePath: string,
  imp: ImportDeclNode,
  importGraph?: ImportGraph
): string {
  if (importGraph) {
    const node = importGraph.get(filePath);
    if (node && Array.isArray(node.imports)) {
      const entry = node.imports.find(
        (e) => e.source === imp.source
      );
      if (entry && entry.absSource) return entry.absSource;
    }
  }
  // Fallback: raw source string (legacy / synthetic-fixture path)
  return imp.source as string;
}

/**
 * Run CE on a single TAB output record.
 *
 * `importGraph` (W2): when present, cross-file lookups resolve `imp.source`
 * to its absolute path via `module-resolver.buildImportGraph` output; the
 * same key is then used to index `exportRegistry` and `fileASTMap`. This
 * matches the canonical-key contract from SPEC §15.14.4 + §21.7 and mirrors
 * the TS-pass pattern at `api.js:626-660`.
 */
export function runCEFile(
  tabOutput: CEFileInput,
  exportRegistry?: ExportRegistry,
  fileASTMap?: FileASTMap,
  importGraph?: ImportGraph
): CEFileOutput {
  const { filePath, ast, errors: _tabErrors } = tabOutput;

  // §51.0.D / §15.13.5 — record this file's engine mount names so the expander
  // can divert an uppercase mount tag that names a same-file engine (`<Phase/>`)
  // away from the misleading E-COMPONENT-020 to E-COMPONENT-ENGINE-SCOPE.
  _currentFileEngineMountNames = ast ? collectFileEngineMountNames(ast) : new Set();
  _currentFileDerivedCellNames = ast ? collectFileDerivedCellNames(ast) : new Set();
  _currentFileSource = typeof tabOutput._sourceText === "string" ? { path: filePath, text: tabOutput._sourceText } : null;

  const ceErrors: CEError[] = [];

  // If AST is absent, pass through unchanged
  if (!ast) {
    return { filePath, ast, errors: ceErrors };
  }

  // §17.6.10 / §10.1 — the IMPLIED `lift` of a single-markup-expression
  // control-flow arm (`g-if-arm-bare-markup-branch-silently-dropped`). Runs
  // BEFORE component expansion so a desugared `<Foo/>` arm is expanded like any
  // other component reference, and before the CE short-circuit below so a file
  // with no components still gets it. Raises no diagnostics and leaves the tree
  // untouched when it cannot recover the arm's markup exactly. See
  // implied-lift-desugar.ts for why this seam and not the TAB.
  desugarImpliedLiftMarkupArms(ast, tabOutput._sourceText ?? "", filePath);

  // Build the component registry from ast.components (same-file)
  const componentDefs = (ast.components ?? []) as ExtendedComponentDefNode[];

  // Phase 2: also check for imported component references
  const hasComponentDefs = componentDefs.length > 0;
  const hasComponentRefs = hasAnyComponentRefs(ast.nodes ?? []);
  const hasImportedComponents = exportRegistry && fileASTMap &&
    (ast.imports ?? []).some((imp: ImportDeclNode) => {
      const importExt = imp as ImportWithSpecifiers;
      const key = lookupKey(filePath, imp, importGraph);
      const targetExports = exportRegistry.get(key);
      if (!targetExports) return false;
      // Normalize: AST imports use imp.names (string[]), but some paths may use
      // imp.specifiers ({imported, local}[]). Handle both shapes.
      const names = importExt.specifiers ? importExt.specifiers.map((s) => s.imported) : (imp.names ?? []);
      return names.some((name: string) => {
        const info = targetExports.get(name);
        // P3-FOLLOW: prefer info.category (NR-authoritative); fall back to
        // info.isComponent for backwards compatibility with older registry
        // entries that haven't been re-stamped with category.
        if (info && info.category === "user-component") return true;
        if (info && info.category == null && info.isComponent === true) return true;
        return false;
      });
    });

  // P3.A: also short-circuit-skip if there are no channel imports.
  const hasImportedChannels = exportRegistry && fileASTMap &&
    (ast.imports ?? []).some((imp: ImportDeclNode) => {
      const importExt = imp as ImportWithSpecifiers;
      const key = lookupKey(filePath, imp, importGraph);
      const targetExports = exportRegistry.get(key);
      if (!targetExports) return false;
      const names = importExt.specifiers ? importExt.specifiers.map((s) => s.imported) : (imp.names ?? []);
      return names.some((name: string) => {
        const info = targetExports.get(name);
        return !!(info && info.category === "channel");
      });
    });

  if (!hasComponentDefs && !hasComponentRefs && !hasImportedComponents && !hasImportedChannels) {
    return { filePath, ast, errors: ceErrors };
  }

  const registry = buildComponentRegistry(componentDefs, filePath, ceErrors);

  // Phase 2: add imported components to the registry from cross-file sources
  //
  // The exporting file's component-def can live in one of two shapes (W2):
  //   (a) Same-file form — `${ const Name = <markup/> }` — TAB classifies as
  //       `component-def` and stores in `ast.components`.
  //   (b) Cross-file export form — `${ export const Name = <markup/> }` — TAB
  //       classifies as `export-decl` only; the markup body lives inside the
  //       export-decl `raw` string (e.g. `"export const Name = < markup / >"`).
  //       `ast.components` is EMPTY for this file because the component-def
  //       classifier in collectComponents (ast-builder) doesn't peer into
  //       export-decls.
  //
  // Pre-W2, CE only checked (a). The unit-test fixtures in
  // `tests/unit/cross-file-components.test.js` synthesized `ast.components`
  // entries directly, masking this gap (the M17 meta-pattern). Production
  // exports landed in (b), CE found nothing in `ast.components`, and the
  // lookup silently failed — surfaced post-W1 as VP-2 E-COMPONENT-035.
  //
  // W2 fix: scan BOTH `ast.components` (path a) AND `ast.exports` (path b).
  // For path-b matches, synthesize an ExtendedComponentDefNode by stripping
  // the `export const NAME =` prefix from the export-decl raw to recover the
  // markup body.
  //
  // A6 fix (F4-residual from W2 commit 6536f7a): TRANSITIVE enrichment. When
  // a consumer imports component X from file F, X's body may reference
  // component Y imported by F. After W2 landed F-COMPONENT-001 internal-
  // PascalCase parsing (commit 2c687b5), X's body now expands correctly — but
  // the inner `<Y/>` markup then misses the consumer's CE registry, firing
  // E-COMPONENT-020. Fix: walk the import closure eagerly via a worklist,
  // seeded with the consumer's direct component imports, expanding to include
  // each imported file's own user-component imports. Each (sourceKey, name)
  // is visited at most once; over-inclusion is harmless (registry lookups
  // are by-name).
  if (exportRegistry && fileASTMap) {
    type WorkItem = { sourceKey: string; importedName: string; localName: string; rawSource: string };
    const seen = new Set<string>();
    const work: WorkItem[] = [];
    // STEP 2-A bookkeeping (g-each-component-body-invalid-js): modules the
    // consumer imports DIRECTLY (transitive helper-import synthesis skips them —
    // STEP 1's seed-loop augmentation already covers direct imports) + the set of
    // modules we've already synthesized a transitive helper import for. The
    // relImportSource helper derives a consumer-relative `.scrml` specifier from
    // the transitive module's absolute path (sourceKey === absSource per lookupKey).
    const directImportKeys = new Set<string>();
    const syntheticHelperImportKeys = new Set<string>();
    const relImportSource = (fromFile: string, toAbs: string): string => {
      const fromDir = fromFile.split("/").slice(0, -1);
      const to = toAbs.split("/");
      let i = 0;
      while (i < fromDir.length && i < to.length - 1 && fromDir[i] === to[i]) i++;
      const rel = [...fromDir.slice(i).map(() => ".."), ...to.slice(i)].join("/");
      return rel.startsWith(".") ? rel : "./" + rel;
    };

    // Pre-gather every name the consumer already imports (across all import
    // nodes) so the helper-import augmentation below never adds a colliding
    // binding (g-each-component-body-invalid-js).
    const alreadyImported = new Set<string>();
    for (const imp of (ast.imports ?? [])) {
      const importExt = imp as ImportWithSpecifiers;
      if (importExt.specifiers) for (const s of importExt.specifiers) alreadyImported.add(s.local || s.imported);
      else for (const n of (imp.names ?? [])) alreadyImported.add(n);
    }

    // Seed worklist from the consumer file's direct imports.
    for (const imp of (ast.imports ?? [])) {
      const importExt = imp as ImportWithSpecifiers;
      const key = lookupKey(filePath, imp, importGraph);
      directImportKeys.add(key);
      const targetExports = exportRegistry.get(key);
      if (!targetExports) continue;
      const pairs = importExt.specifiers
        ? importExt.specifiers.map((s) => ({ imported: s.imported, local: s.local || s.imported }))
        : (imp.names ?? []).map((n: string) => ({ imported: n, local: n }));
      let importHasComponent = false;
      for (const { imported, local } of pairs) {
        const info = targetExports.get(imported);
        if (!info) continue;
        const isUserComponent = exportIsUserComponent(info);
        if (!isUserComponent) continue;
        importHasComponent = true;
        work.push({ sourceKey: key, importedName: imported, localName: local, rawSource: imp.source as string });
      }
      // g-each-component-body-invalid-js — when the consumer imports a component
      // from module M, CE inlines the component's body, whose helper calls (e.g.
      // formatRate) resolve to M's NON-component exports. The consumer bound only
      // the component name, so those helper refs are unbound: a hard E-SCOPE-001
      // at TS on the `<each>` per-item path, and a silently-swallowed runtime
      // ReferenceError on the Tier-0 `${for…lift}` path (the inlined helper call
      // survives into the client bundle unbound). Fix: add M's non-component
      // exports to this import so the inlined body resolves in BOTH the TS symbol
      // table AND the codegen `_scrml_modules[key]` destructure. Over-inclusion
      // is harmless (an unused `const { fmt }` binding is free / tree-shaken);
      // collisions are guarded by `alreadyImported`.
      if (importHasComponent) {
        for (const [expName, expInfo] of targetExports) {
          if (exportIsUserComponent(expInfo)) continue;   // components inline; add only helpers
          if (alreadyImported.has(expName)) continue;
          alreadyImported.add(expName);
          if (importExt.specifiers) importExt.specifiers.push({ imported: expName, local: expName });
          else (imp.names ??= []).push(expName);
        }
      }
    }

    // STEP 2-A helper-import synthesis, factored so it can run for BOTH the
    // transitively-reached component's OWN module AND the third-party modules that
    // module imports its helpers from (g-each-inline: a component `UserBadge`
    // imported from `components.scrml` calls `badgeColor` which `components.scrml`
    // imports from `types.scrml` — a TWO-HOP helper the consumer must bind so the
    // inlined `${badgeColor(role)}` resolves at runtime). Over-inclusion is harmless
    // (unused `const { x } = _scrml_modules[...]` is free); collisions are guarded by
    // `alreadyImported`. Returns true when an import was synthesized.
    const synthHelperImport = (modKey: string): boolean => {
      if (syntheticHelperImportKeys.has(modKey)) return false;
      const modExports = exportRegistry.get(modKey);
      if (!modExports) return false;
      // The module's NON-component (helper) exports the consumer has NOT yet bound.
      // Components inline; only helpers need a binding. `alreadyImported` (seeded
      // from every existing import + each prior synth) guards against collisions.
      const helperNames = [...modExports.entries()]
        .filter(([, info]) => !exportIsUserComponent(info))
        .map(([n]) => n)
        .filter((n) => !alreadyImported.has(n));
      if (helperNames.length === 0) return false;
      for (const n of helperNames) alreadyImported.add(n);

      // When the consumer ALREADY has a DIRECT import node for this module (it
      // imports, say, only an enum/type from it), AUGMENT that node's specifiers
      // rather than synthesizing a second `import … from '<same source>'` (which
      // would emit a duplicate `const { … } = _scrml_modules[key]` destructure).
      // This is the two-hop helper case: app directly imports `UserRole` from
      // types.scrml but NOT `badgeColor`; UserBadge (inlined from components.scrml)
      // calls `badgeColor` → augment app's existing types.scrml import.
      if (directImportKeys.has(modKey)) {
        const existing = (ast.imports ?? []).find((imp) => lookupKey(filePath, imp, importGraph) === modKey);
        if (existing) {
          const ext = existing as ImportWithSpecifiers;
          for (const n of helperNames) {
            if (ext.specifiers) ext.specifiers.push({ imported: n, local: n });
            else (existing.names ??= []).push(n);
          }
          // The codegen importGraph edge for a direct import already carries the
          // module key; the destructure is regenerated from the (now-augmented)
          // import node, so no separate graph push is needed.
          return true;
        }
        // No node found despite the direct-key flag — fall through to synthesize.
      }

      syntheticHelperImportKeys.add(modKey);
      // A CONSUMER-relative `.scrml` specifier derived from the module's abs path.
      const relSource = relImportSource(filePath, modKey);
      const synthSpan = { file: filePath, start: 0, end: 0, line: 1, col: 1 };
      const synthImport = {
        kind: "import-decl",
        raw: `import { ${helperNames.join(", ")} } from '${relSource}'`,
        names: helperNames,
        specifiers: helperNames.map((n) => ({ imported: n, local: n })),
        source: relSource,
        isDefault: false,
        span: synthSpan,
      } as ImportDeclNode;
      (ast.imports ??= []).push(synthImport);
      const findImportLogicBody = (nodes: ASTNode[] | undefined): ASTNode[] | null => {
        for (const nd of nodes ?? []) {
          if (!nd || typeof nd !== "object") continue;
          const body = (nd as { body?: ASTNode[] }).body;
          if ((nd as { kind?: string }).kind === "logic" && Array.isArray(body) &&
              body.some((b) => b && (b as { kind?: string }).kind === "import-decl")) {
            return body;
          }
          const found = findImportLogicBody((nd as { children?: ASTNode[] }).children);
          if (found) return found;
        }
        return null;
      };
      const hostBody = findImportLogicBody(ast.nodes);
      if (hostBody) hostBody.push(synthImport as unknown as ASTNode);
      const consumerGraph = importGraph?.get(filePath);
      if (consumerGraph && Array.isArray(consumerGraph.imports)) {
        consumerGraph.imports.push({ names: helperNames, source: relSource, absSource: modKey } as (typeof consumerGraph.imports)[number]);
      }
      return true;
    };

    while (work.length > 0) {
      const { sourceKey, importedName, localName, rawSource } = work.shift()!;
      const seenKey = `${sourceKey}::${localName}`;
      if (seen.has(seenKey)) continue;
      seen.add(seenKey);

      const targetTab = fileASTMap.get(sourceKey);
      if (!targetTab || !targetTab.ast) continue;
      const targetComponents = (targetTab.ast.components ?? []) as ExtendedComponentDefNode[];
      const targetExportDecls = (targetTab.ast.exports ?? []) as Array<{
        kind: string;
        exportedName: string | null;
        exportKind: string | null;
        raw: string;
        span: Span;
      }>;

      // Path (a): direct component-def in target's ast.components
      let compDef: ExtendedComponentDefNode | undefined =
        targetComponents.find((c: ExtendedComponentDefNode) => c.name === importedName);

      // Path (b): export-decl with markup body — synthesize a component-def
      if (!compDef) {
        const expDecl = targetExportDecls.find(
          (e) => e && e.exportedName === importedName && e.exportKind === "const"
        );
        if (expDecl && typeof expDecl.raw === "string") {
          // Strip `export const NAME =` prefix; tokenized form spaces around
          // tokens so the prefix shape is consistent: `export const NAME =`.
          const prefix = `export const ${importedName} =`;
          const idx = expDecl.raw.indexOf(prefix);
          if (idx !== -1) {
            const body = expDecl.raw.slice(idx + prefix.length).trimStart();
            compDef = {
              kind: "component-def",
              name: importedName,
              raw: body,
              span: expDecl.span,
              defChildren: [],
            } as ExtendedComponentDefNode;
          }
        }
      }

      if (!compDef) continue;

      // Only add if not already in the same-file registry (same-file takes
      // precedence; for transitively-enriched components, first-write-wins
      // since seen tracks (sourceKey, localName) which forbids re-add).
      // The consumer file uses `localName` (the import-aliased name) when
      // looking up the registry; for transitive entries the localName always
      // equals importedName (we don't see aliases through the import graph).
      if (!registry.has(localName)) {
        // Build the component entry the same way as buildComponentRegistry
        const defNode = parseComponentDef(compDef, rawSource, ceErrors);
        if (defNode) {
          // §14.9: derive snippetProps for cross-file components
          const xSnippetProps = new Map<string, PropDecl>();
          if (defNode.propsDecl) {
            for (const decl of defNode.propsDecl) {
              if (decl.isSnippet) xSnippetProps.set(decl.name, decl);
            }
          }
          registry.set(localName, {
            nodes: defNode.nodes,
            defSpan: compDef.span,
            propsDecl: defNode.propsDecl ?? null,
            defChildren: defNode.defChildren ?? [],
            snippetProps: xSnippetProps,
            origin: { file: sourceKey, cells: cellsNamedIn([defNode.nodes, defNode.defChildren]) },
          });
        }
      }

      // STEP 2-A (g-each-component-body-invalid-js): transitive helper imports.
      // This component was reached TRANSITIVELY — its module `sourceKey` is not
      // among the consumer's direct imports — and CE inlines its body here, whose
      // helper calls (e.g. statusLabel) resolve to `sourceKey`'s NON-component
      // exports, which the consumer never imported. STEP 1's seed-loop
      // augmentation only reaches directly-imported modules. Synthesize a consumer
      // import + matching importGraph edge for those helpers so they resolve in
      // BOTH the TS symbol table and the codegen `_scrml_modules[key]` destructure.
      // The transitive module is already loaded at runtime (the directly-imported
      // component's module imports it), so its registry footer exists.
      // STEP 2-A (g-each-component-body-invalid-js): transitive helper imports.
      // This component was reached TRANSITIVELY — its module `sourceKey` is not
      // among the consumer's direct imports — and CE inlines its body here, whose
      // helper calls (e.g. statusLabel) resolve to `sourceKey`'s NON-component
      // exports, which the consumer never imported. STEP 1's seed-loop
      // augmentation only reaches directly-imported modules. Synthesize a consumer
      // import + matching importGraph edge for those helpers so they resolve in
      // BOTH the TS symbol table and the codegen `_scrml_modules[key]` destructure.
      synthHelperImport(sourceKey);

      // A6 transitive enrichment: enqueue user-component imports of the
      // target file. The target's own `ast.imports` resolves via
      // `importGraph.get(sourceKey)`. Component refs inside the target's
      // body may name any of these — register them so the consumer's CE
      // walk finds them when expanding the imported component's children.
      const targetImports = (targetTab.ast.imports ?? []) as ImportDeclNode[];
      for (const tImp of targetImports) {
        const tImpExt = tImp as ImportWithSpecifiers;
        const tKey = lookupKey(sourceKey, tImp, importGraph);
        const tTargetExports = exportRegistry.get(tKey);
        if (!tTargetExports) continue;
        const tPairs = tImpExt.specifiers
          ? tImpExt.specifiers.map((s) => ({ imported: s.imported, local: s.local || s.imported }))
          : (tImp.names ?? []).map((n: string) => ({ imported: n, local: n }));
        let tImpHasHelper = false;
        for (const { imported: tImported, local: tLocal } of tPairs) {
          const tInfo = tTargetExports.get(tImported);
          if (!tInfo) continue;
          if (!exportIsUserComponent(tInfo)) {
            tImpHasHelper = true;   // a NON-component import — a transitive helper dep
            continue;
          }
          work.push({
            sourceKey: tKey,
            importedName: tImported,
            localName: tLocal,
            rawSource: tImp.source as string,
          });
        }
        // g-each-inline (two-hop helper): the inlined component's body may CALL a
        // helper its OWN module imports from a third file (`components.scrml`
        // imports `badgeColor` from `types.scrml`, UserBadge's body calls it). That
        // helper-source module (`tKey`) is neither a direct consumer import nor a
        // component on the work-queue, so the single-hop synth above never reaches
        // it → the inlined `${badgeColor(role)}` ships an unbound call. Synthesize a
        // consumer import for `tKey`'s helpers when this module brings a helper into
        // the inlined component's scope. (Previously masked: the root markup-attr
        // `${}` interp shipped RAW and never evaluated; the loop-emitter ${} lowering
        // now evaluates it, so the binding must exist.)
        if (tImpHasHelper) synthHelperImport(tKey);
      }
    }
  }

  // Initialize the node-ID counter from the maximum ID already assigned by TAB
  const maxExistingId = findMaxId(ast.nodes ?? []);
  const counter: NodeCounter = { next: maxExistingId };

  // Walk the AST and expand all component references
  const expandedNodes = walkAndExpand(ast.nodes ?? [], registry, filePath, counter, ceErrors);
  const componentOrigins = componentOriginsIn(expandedNodes, registry);

  // -------------------------------------------------------------------------
  // P3.A — CHX (Channel-Expander) Phase 2
  //
  // Inlines cross-file channel imports per the W6 source pattern (P3 dive
  // §4.4). For each markup node M whose tag matches a local alias in the
  // consumer's importedChannelAliases map, we look up the source file's
  // ast.channelDecls, find the matching exported channel-decl by name, and
  // replace M with a deep-cloned copy. The inlined copy retains
  // kind: "markup", tag: "channel" so codegen runs unchanged.
  //
  // Per the dive §8.4 routing-table: channel routing is NR-authoritative
  // (resolvedCategory === "channel"). P3-FOLLOW: component routing in
  // Phase 1 above is now also NR-authoritative — the gate uses the helper
  // isUserComponentMarkup() which prefers resolvedKind === "user-component"
  // and falls back to legacy isComponent only when NR has not run.
  // -------------------------------------------------------------------------
  let phase2Nodes = expandedNodes;
  if (exportRegistry && fileASTMap) {
    const importedChannelAliases = buildImportedChannelAliases(
      filePath,
      ast.imports ?? [],
      exportRegistry,
      importGraph,
      ceErrors
    );
    if (importedChannelAliases.size > 0) {
      // S385 — fail CLOSED on a mount inside a conditional/iterative container
      // BEFORE expanding. CHX cannot wire such a mount (see
      // reportChannelMountsInConditionals), and accepting it half-wired would
      // ship dead markup at exit 0.
      reportChannelMountsInConditionals(expandedNodes, importedChannelAliases, ceErrors);
      phase2Nodes = expandChannels(
        expandedNodes,
        importedChannelAliases,
        fileASTMap,
        filePath,
        counter,
        ceErrors,
        importGraph
      );
    }
  }

  // Produce updated AST:
  // - nodes: expanded (component-defs consumed from logic bodies, user-component refs replaced;
  //          P3.A: cross-file channel refs inlined as <channel> markup nodes)
  // - components: cleared (all definitions have been processed)
  // - channelDecls: re-collected after inlining so downstream stages see the inlined channels
  const updatedAst: FileAST = {
    ...ast,
    nodes: phase2Nodes,
    components: [], // component-def nodes are consumed by this stage
    // ⚑ RE-STAMPED, not spread-inherited. `fileShape` is first computed at the
    // Stage 3.004 PRECG seam, which runs BEFORE this pass. The `...ast` spread
    // above would carry that PRE-CE answer forward while `nodes` is replaced on
    // the very next line — so every post-CE consumer (`tool-program.ts`'s
    // `isLibraryShapedFile` via `emit-server.ts` / `emit-tool.ts` / two sites in
    // `codegen/index.ts`, plus `codegen/index.ts`'s own `getFileShape`) would be
    // reading a fact about an AST nobody holds any more.
    //
    // This is not hypothetical. CHX inlines a cross-file channel reference as a
    // `<channel>` markup node (see the bullet above), which is precisely a
    // shape-class change. MEASURED: a file whose top-level markup is only a
    // channel-alias mount —
    //     ${ import { "presence" as presence } from './chan.scrml' }
    //     <presence/>
    // — classifies `bare-markup` before this pass and `pure-channel` after it.
    // A corpus sweep over `examples/` + `conformance/cases/channel` (26 CE
    // invocations) found zero divergence, so nothing shipped was wrong; the
    // adversarial shape above is what makes it a real hazard rather than a
    // theoretical one.
    //
    // Re-stamping is right rather than merely safe because EVERY consumer of
    // this field runs after CE and wants the post-CE answer. The one pre-CE
    // reader, `api.js`'s W5a library auto-detect, reads at the PRECG seam and
    // never sees this object.
    fileShape: classifyFileShape(phase2Nodes, ast.hasProgramRoot === true, programRoleOptionsOf(ast)),
  };

  // S139 Bug 51 fix — carry non-enumerable annotations forward to the new
  // AST object. `{...ast}` above only copies ENUMERABLE properties, and SYM
  // attaches `_scope` (symbol-table.ts:9521) as `enumerable: false`. Without
  // explicit re-attachment, the post-CE AST has no `_scope`, and emit-html's
  // `fileScope = fileAST?._scope ?? null` (emit-html.ts:576) becomes null —
  // silently skipping render-by-tag expansion (`<userName/>` for a Shape 2
  // cell) and producing an empty `_scrml_reactive_set("userName", )` init.
  // The scope's `stateCells` map still points at the SAME decl nodes (which
  // CE doesn't replace for state-decls), so the scope structure remains valid
  // on the new AST — only the attachment edge needs preserving.
  const oldScope = (ast as any)._scope;
  if (oldScope) {
    Object.defineProperty(updatedAst, "_scope", {
      value: oldScope,
      enumerable: false,
      configurable: true,
      writable: true,
    });
  }

  return { filePath, ast: updatedAst, errors: ceErrors, componentOrigins };
}

// ---------------------------------------------------------------------------
// P3.A — CHX helpers
// ---------------------------------------------------------------------------

/**
 * Build a map of {local-alias → {imported-name, source-key}} for all
 * cross-file channel imports in this file. Returns an empty Map when no
 * channel imports exist (the caller short-circuits CHX in that case).
 */
function buildImportedChannelAliases(
  filePath: string,
  imports: ImportDeclNode[],
  exportRegistry: ExportRegistry,
  importGraph: ImportGraph | undefined,
  errors: CEError[]
): Map<string, { imported: string; sourceKey: string }> {
  const result = new Map<string, { imported: string; sourceKey: string }>();
  // P3.A: track imported `name=` values so we can detect cross-file collisions.
  // Map<importedName, sourceKey-of-first-import>
  const importedByName = new Map<string, string>();

  const _checkCollision = (
    importedName: string,
    sourceKey: string,
    span: Span | null | undefined
  ): boolean => {
    const existingSource = importedByName.get(importedName);
    if (existingSource && existingSource !== sourceKey) {
      // Same channel-name imported from TWO different source files.
      errors.push(makeCEError(
        "E-CHANNEL-008",
        `E-CHANNEL-008: Channel \`${importedName}\` is imported from both \`${existingSource}\` and \`${sourceKey}\` in the same file. ` +
        `Cross-file channel imports must have distinct \`name=\` attribute values; two channels sharing the same wire-name from different source files would conflict on the same WebSocket route. ` +
        `Rename the channel in one of the source files or import only one of them.`,
        (span ?? { file: existingSource ?? sourceKey, start: 0, end: 0, line: 1, col: 1 }) as Span
      ));
      return true;
    }
    importedByName.set(importedName, sourceKey);
    return false;
  };

  for (const imp of imports) {
    const importExt = imp as ImportWithSpecifiers;
    const sourceKey = lookupKey(filePath, imp, importGraph);
    const targetExports = exportRegistry.get(sourceKey);
    if (!targetExports) continue;
    // Use specifiers if available (preserves alias); fall back to names.
    if (importExt.specifiers && importExt.specifiers.length > 0) {
      for (const spec of importExt.specifiers) {
        const info = targetExports.get(spec.imported);
        if (info && info.category === "channel") {
          if (_checkCollision(spec.imported, sourceKey, imp.span)) {
            // Continue — record the second alias too so downstream
            // processing has both. The error is already emitted.
          }
          result.set(spec.local, { imported: spec.imported, sourceKey });
        }
      }
    } else if (Array.isArray(imp.names)) {
      for (const name of imp.names) {
        const info = targetExports.get(name);
        if (info && info.category === "channel") {
          if (_checkCollision(name, sourceKey, imp.span)) {
            // Continue — see above.
          }
          // No alias info available — use the imported name as both keys.
          result.set(name, { imported: name, sourceKey });
        }
      }
    }
  }
  return result;
}

/**
 * S385 — refuse a cross-file channel MOUNT placed inside a conditional or
 * iterative container, loudly and by name.
 *
 * `g-state-undeclared-over-fires-on-imported-channel-cell-read-inside-a-match-arm`.
 *
 * ## Why this is a REFUSAL and not a widening
 *
 * CHX (§38.12.2) inlines a channel by replacing the mount node IN PLACE:
 * "Replace M with deepClone(decl)". For a mount at `<program>` level that lands
 * the channel's cells, its `export function`s and its WebSocket layer at FILE
 * scope, which is exactly what §38.12.3's per-IMPORTER cell mirror requires.
 *
 * A mount inside a `<match>` arm or an `<each>` body cannot satisfy that
 * contract, and the gap is not one missing walk — it is structural:
 *
 *   - EVERY collector that feeds channel emission descends `node.children`
 *     only, and a `<match>` is `kind: "match-block"` with NO `children` (arm
 *     bodies live in `armBodyChildren`). `collectChannelNodes`,
 *     `collectChannelFunctionMap`, `collectChannelCellMap` (`emit-channel.ts`)
 *     and `collectFunctions` (`codegen/collect.ts`) all miss it. Measured on an
 *     arm mount vs a top-level mount: the channel's exported `beat` reaches
 *     `.server.js` 0 times vs 1, and the consumer bundle carries 1 cell
 *     init/set vs 4.
 *   - An each-bearing bare-body arm is BLANKED by ast-builder (S316,
 *     `:15922-15975`) to avoid the S153 `collectEachBlocks` double-emit and its
 *     body is stashed as RAW TEXT, so at CE time the mount is not even a node.
 *     ⚑ That case is consequently NOT DETECTED — see the scope note below.
 *   - Even with every collector taught to descend, the type-system binds the
 *     inlined cells in the ARM's lexical scope while the runtime mirror is
 *     file-scoped — so a read outside the match still fails. Closing that means
 *     hoisting, which contradicts §38.12.2's in-place algorithm and is a SPEC
 *     amendment, not a bug fix.
 *
 * Accepting the shape while wiring only part of it would be a fail-closed →
 * fail-open move: the compile goes green and the app ships dead markup (the raw
 * `<alias/>` tag emitted verbatim into the HTML string) plus a cell that never
 * syncs. Base §8 admits a newly-accepting change as a bug fix ONLY where it
 * restores conformance; half-wiring restores nothing. So this fails CLOSED and
 * names the one-line fix.
 *
 * ## ⚑ SCOPE — this check is NODE-PATH ONLY, and that is a ruled fail-open
 *
 * Detection walks the AST and nothing else. There are THREE places it does not
 * reach, and this list is meant to be exhaustive — if you find a fourth, add it
 * here rather than leaving the claim to enumerate standing while it is false.
 * (Hole 3 arrived exactly that way: the S385 round-4 revision of this note
 * claimed TWO and an `<engine>` state-child mount was found immediately after.
 * Then hole 4 arrived the same way against round 6's claim of THREE, and it was
 * CLOSED rather than added — see the closed-holes section after hole 3. The
 * count is three because one of the four is fixed, not because four were never
 * found.)
 *
 * ### 1. An each-bearing bare-body `<match>` arm
 *
 * ast-builder (S316) BLANKS such an arm before CE runs and its body survives
 * only as a raw source string, so there is no tree to ask. What the author
 * actually experiences splits in two, and only one half is silent — measured by
 * compiling both:
 *
 *   - mount + a `${@cell}` READ of the channel → **fails CLOSED**, but with the
 *     MISLEADING `E-STATE-UNDECLARED` on the read (the originally reported
 *     symptom, unchanged by this check). This is the adopter's exact shape.
 *   - mount + NO read → **compiles clean at exit 0 and ships the raw
 *     `<alias/>` tag as dead markup**. This is the silent fail-open.
 *
 * **Known, filed, and deliberate.**
 *
 * An earlier revision did scan that text stash. It was DELETED because a text
 * scan cannot tell a mount from a mention: a `<!-- don't mount <probeChan/>
 * here -->` comment inside such an arm made a VALID file uncompilable, and the
 * same is true of any `<pre>` block, doc block or string literal naming the
 * alias. Masking comments and strings was considered and REJECTED as the
 * enumerate-forever shape — the rule is don't ask the text what the tree
 * already knows, and where the tree cannot be asked the answer is to stop
 * asking, not to guess more carefully.
 *
 * ### 2. A `<match>` whose `armBodyChildren` never materialised
 *
 * The arm walk below is guarded on `Array.isArray(rec.armBodyChildren)`, and
 * ast-builder's wrapper builder returns `undefined` on FOUR paths — a missing
 * or non-string `armsRaw`, a `parseMatchArms` THROW, a parse yielding zero
 * arms, and a build yielding zero wrappers. When it does, the ENTIRE match
 * block is skipped and no mount anywhere inside it is detected, whether or not
 * any arm is each-bearing.
 *
 * This is not a regression — base was equally blind — but it is a real hole and
 * the enumeration above would be dishonest without it.
 *
 * ### 3. A mount that is a DIRECT `kind: "markup"` child of an `<engine>` body
 *
 * A mount inside a state-child BODY (`<Done rule=.Idle><probeChan/></>`) IS
 * caught — that is the reported shape. A mount that is a direct MARKUP entry of
 * `engine-decl.bodyChildren`, i.e. a SIBLING of the state-children, is not.
 *
 * Direct markup entries cannot be classified without a variant-name oracle: a
 * state-child is author-written markup whose tag IS a variant name
 * (`<Done rule=.Idle>`), and the AST carries no marker separating it from a
 * mount — measured, the two have identical key sets. Firing there would
 * false-accuse a channel alias colliding with a variant name, which is the
 * round-3 blocker class and strictly worse than the miss. The engine's
 * `governedType` plus `ast.typeDecls` WOULD resolve same-file enums, but not
 * imported ones, so it buys a partial oracle for a real false-positive risk.
 *
 * The residual is narrow: such a mount emits NOTHING — no tag, no wiring — so
 * it is silent, but it is also a shape with no plausible authoring intent.
 *
 * ⚑ The qualifier "`kind: "markup"`" in this heading is load-bearing and was
 * added in round 7. Round 6 wrote this hole as "a direct child" and applied the
 * never-classify discipline to EVERY direct entry, which silently swallowed a
 * FOURTH hole — a direct `<each>` / `<match>`, whose body lives in
 * `bodyChildren` / `armBodyChildren` rather than `.children`. That is now
 * CLOSED (see the walk below); the ambiguity described here is markup-specific
 * and does not extend to structural blocks.
 *
 * Do not "restore coverage" for any of these by re-adding a text scan. Closing
 * hole 1 properly means giving CE a walkable arm body (an ast-builder/S316
 * change), which is its own arc.
 *
 * ## ⚑ CLOSED, and recorded so the enumeration above reads as a live list
 *
 * **Hole 4 (round 6, CLOSED in round 7): an `<each>` or `<match>` as a DIRECT
 * entry of `engine-decl.bodyChildren`.** Round 6's engine loop marked every
 * direct entry `seen` and then walked only its `.children`; a structural block
 * has none, so its entire body was permanently unreachable and a mount inside
 * it compiled at exit 0 with zero wiring. Pinned by
 * `integration/s385-channel-mount-in-match-arm.test.js` ("engine body", both
 * directions). Listed here rather than deleted because the point of the
 * enumeration is that it is CHECKED — a hole that vanishes without a trace
 * teaches the next round nothing.
 *
 * The `§34` catalog row for `E-CHANNEL-MOUNT-IN-CONDITIONAL` is LANDED (S390).
 * SPEC stays PA-owned and is deliberately untouched from here. The row states
 * node-path detection only and explicitly does NOT claim the
 * `_reparseEachArmBodyRaw` text stash is scanned — it is not, and it must not
 * be re-introduced: the scan was deleted at S385 by ruling because it refused a
 * valid file over a comment that merely NAMED the alias.
 */
const CHANNEL_MOUNT_CONTAINER_LABEL: Record<string, string> = {
  "match-block": "a `<match>` arm",
  "each-block": "an `<each>` body",
  "engine-decl": "an `<engine>` state-child body",
};

/**
 * The SHORT noun for the same container, for the message's trailing
 * back-reference ("… including inside this <noun>").
 *
 * Kept in lockstep with CHANNEL_MOUNT_CONTAINER_LABEL above. That clause was
 * previously hardcoded to "this arm", so a mount inside an `<each>` body
 * printed "is mounted inside an `<each>` body … including inside this arm" —
 * naming a construct that is not there.
 */
const CHANNEL_MOUNT_CONTAINER_NOUN: Record<string, string> = {
  "match-block": "arm",
  "each-block": "`<each>` body",
  "engine-decl": "state-child body",
};

function reportChannelMountsInConditionals(
  nodes: ASTNode[],
  aliases: Map<string, { imported: string; sourceKey: string }>,
  errors: CEError[],
): void {
  if (aliases.size === 0) return;

  const fire = (alias: string, containerKind: string, span: Span | undefined): void => {
    const where = CHANNEL_MOUNT_CONTAINER_LABEL[containerKind] ?? "a conditional container";
    const noun = CHANNEL_MOUNT_CONTAINER_NOUN[containerKind] ?? "container";
    errors.push(makeCEError(
      "E-CHANNEL-MOUNT-IN-CONDITIONAL",
      `E-CHANNEL-MOUNT-IN-CONDITIONAL: the cross-file channel \`<${alias}/>\` is mounted inside ${where}. ` +
      `A channel is an app-scope singleton (§38.1) and CHX inlines it in place (§38.12.2), so a mount ` +
      `inside a conditional or iterative container cannot emit the channel's cells, its exported ` +
      `functions, or its WebSocket route — the tag would be emitted verbatim into the markup and every ` +
      `\`@cell\` read of it would resolve to a cell that never syncs. ` +
      `Fix: move \`<${alias}/>\` out to \`<program>\` level. Its cells stay readable everywhere in the ` +
      `file, including inside this ${noun} — mount position does not scope a channel.`,
      (span ?? { file: "", start: 0, end: 0, line: 1, col: 1 }) as Span,
    ));
  };

  // ⚑ The mount is attributed to its NEAREST enclosing conditional container,
  // and the walk NEVER classifies an arm wrapper node itself.
  //
  // Both points are load-bearing and each closes a defect found by review:
  //
  //  1. `match-block.armBodyChildren` holds SYNTHETIC wrapper nodes fabricated
  //     by ast-builder (`:15965` and `:15990`) as
  //     `{kind:"markup", tag: arm.variantName}` — structurally indistinguishable
  //     from author-written markup. Searching the wrapper ARRAY meant a channel
  //     alias that happened to equal an enum VARIANT NAME matched the
  //     fabrication, so
  //         import { "probe" as Ready } … ; <Ready/> at <program> level
  //     was refused for being "inside a `<match>` arm" while sitting correctly
  //     at top level — an unfollowable instruction, on a file that compiles
  //     clean on `main`. The walk therefore descends into each wrapper's
  //     `.children` and never tests the wrapper.
  //
  //  2. Attributing each mount to its NEAREST container reports it EXACTLY
  //     ONCE. The previous shape had every container search its own subtree, so
  //     a mount inside a nested `<match>` was reported twice (outer and inner)
  //     with different spans, which nothing de-duplicated.
  const walk = (
    node: unknown,
    container: { kind: string; span?: Span } | null,
    seen: Set<unknown>,
  ): void => {
    if (!node || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);

    if (Array.isArray(node)) {
      for (const child of node) walk(child, container, seen);
      return;
    }

    const rec = node as Record<string, unknown>;
    const kind = typeof rec.kind === "string" ? rec.kind : "";

    if (kind === "match-block" || kind === "each-block" || kind === "engine-decl") {
      const here = { kind, span: rec.span as Span | undefined };

      // §51.0 — an `<engine>` state-child body is variant-guarded rendering,
      // exactly like a `<match>` arm, and `_expandChannelNode` cannot reach it
      // either (it descends `markup`/`state`/`logic` only, and an engine is
      // `kind: "engine-decl"`). A channel mounted in one compiled at exit 0
      // with ZERO diagnostics, shipped the raw `<alias/>` tag into clientJs and
      // emitted no `_scrml_ws` wiring at all — the same silent dead-channel
      // outcome as the `<match>` case.
      //
      // Direct entries of `bodyChildren` THAT ARE `kind: "markup"` are NEVER
      // classified, for the same reason arm wrappers are not: a state-child is
      // author-written markup whose TAG is a variant name (`<Done rule=.Idle>`),
      // so an alias colliding with a variant would be false-accused — the
      // round-3 blocker class, and the AST carries no marker distinguishing the
      // two (measured: a mount node and a state-child node have identical key
      // sets). Their `.children` ARE walked, which is where a mount
      // unambiguously lives.
      //
      // ⚑ S385 round 7 — THE `kind: "markup"` QUALIFIER IS THE WHOLE FIX, and
      // its absence was hole 4. The state-child ambiguity is markup-SPECIFIC: a
      // state-child is BY DEFINITION a direct `bodyChildren` entry of
      // `kind: "markup"`, so a direct entry of ANY OTHER kind cannot be one and
      // carries no oracle problem. Round 6 nonetheless applied the
      // `seen.add(wr)` + walk-`.children`-only discipline to EVERY direct entry
      // — and a structural block keeps its body in `bodyChildren` /
      // `armBodyChildren`, never in `.children`. So
      //
      //     <engine for=LoadPhase initial=.Idle>
      //         <each in=@rows as r><probeChan/></each>
      //         <Idle rule=.Done></>
      //     </>
      //
      // walked `undefined`, and the `seen.add` then made the whole subtree
      // permanently unreachable. Traced on the built AST, not inferred:
      // `engine-decl.bodyChildren[1]` is `kind: "each-block"` with keys
      // `[…,bodyChildren,templateChildren,…]` and NO `children`. Measured
      // before the fix: exit 0, guard 0, `_scrml_ws` 0, and
      // `document.createElement("probeChan")` in the client bundle — the same
      // silent dead channel the arm case ships. (Pre-existing; base is equally
      // blind. Same hole for a direct `<match>`, whose body is in
      // `armBodyChildren`.)
      //
      // Recursing normally is safe BY CONSTRUCTION, not merely by measurement:
      // `fire()` has ONE call site, gated `kind === "markup" && aliases.has(tag)
      // && container`, so the only new firings possible are on markup nested
      // INSIDE a non-markup direct entry — author markup, which cannot be a
      // state-child (state-children are direct entries). The nearest-container
      // attribution also stays correct: re-entering `walk` on an `each-block` /
      // `match-block` hits the container branch above, which rebinds `here` to
      // that block, so the message names `<each>`/`<match>` rather than the
      // engine.
      if (kind === "engine-decl" && Array.isArray(rec.bodyChildren)) {
        for (const w of rec.bodyChildren) {
          const wr = w as Record<string, unknown> | null;
          if (!wr || typeof wr !== "object") continue;
          if (wr.kind !== "markup") {
            // Not a state-child candidate — no oracle problem, so walk it as an
            // ordinary node and let its own kind decide the container label.
            walk(wr, here, seen);
            continue;
          }
          seen.add(wr);
          walk(wr.children ?? null, here, seen);
        }
      }

      if (kind === "match-block" && Array.isArray(rec.armBodyChildren)) {
        for (const w of rec.armBodyChildren) {
          const wr = w as Record<string, unknown> | null;
          if (!wr || typeof wr !== "object") continue;
          // The wrapper is synthetic — mark it seen so it is never classified
          // as a mount, then descend into the author's actual arm body.
          seen.add(wr);
          walk(wr.children ?? null, here, seen);
        }
      }

      // Remaining child-bearing fields (each bodies, the match raw-text node).
      // `bodyChildren` is skipped for an engine ONLY — it was handled above with
      // the state-child discipline. An `each-block` reaches its body through
      // `bodyChildren` and must still be walked here.
      for (const key of Object.keys(rec)) {
        if (key === "span" || key === "id" || key === "parent" || key === "armBodyChildren") continue;
        if (kind === "engine-decl" && key === "bodyChildren") continue;
        walk(rec[key], here, seen);
      }
      return;
    }

    if (kind === "markup" && typeof rec.tag === "string" && aliases.has(rec.tag) && container) {
      fire(rec.tag, container.kind, (rec.span as Span | undefined) ?? container.span);
      return;
    }

    for (const key of Object.keys(rec)) {
      if (key === "span" || key === "id" || key === "parent") continue;
      walk(rec[key], container, seen);
    }
  };

  walk(nodes, null, new Set());
}

/**
 * Walk the AST and replace each markup node whose tag matches a local
 * channel alias with a deep-cloned copy of the source file's channel-decl.
 *
 * Returns a new nodes array (no in-place mutation).
 */
function expandChannels(
  nodes: ASTNode[],
  aliases: Map<string, { imported: string; sourceKey: string }>,
  fileASTMap: FileASTMap,
  filePath: string,
  counter: NodeCounter,
  errors: CEError[],
  _importGraph?: ImportGraph
): ASTNode[] {
  const out: ASTNode[] = [];
  for (const node of nodes) {
    out.push(_expandChannelNode(node, aliases, fileASTMap, filePath, counter, errors));
  }
  return out;
}

function _expandChannelNode(
  node: ASTNode,
  aliases: Map<string, { imported: string; sourceKey: string }>,
  fileASTMap: FileASTMap,
  filePath: string,
  counter: NodeCounter,
  errors: CEError[]
): ASTNode {
  if (!node || typeof node !== "object") return node;

  // Markup node — first check for cross-file channel match
  if (node.kind === "markup") {
    const m = node as MarkupNode;
    const alias = aliases.get(m.tag);
    if (alias) {
      // Look up source file's channelDecls
      const targetTab = fileASTMap.get(alias.sourceKey);
      const channelDecls: any[] = (targetTab?.ast as any)?.channelDecls ?? [];
      const sourceDecl = channelDecls.find((c: any) =>
        c && c._p3aExportName === alias.imported
      );
      if (!sourceDecl) {
        errors.push(makeCEError(
          "E-CHANNEL-EXPORT-002",
          `E-CHANNEL-EXPORT-002: Channel \`${alias.imported}\` is declared as exported in ${alias.sourceKey} but the channel markup body could not be located. ` +
          `This is an internal error — the export-decl was registered but the corresponding <channel> markup node was not collected. ` +
          `Verify that the source file's TAB output includes the channel in ast.channelDecls.`,
          m.span
        ));
        return node;
      }
      // Deep-clone the source channel-decl with fresh IDs and updated span.
      const inlined = _cloneChannelDecl(sourceDecl, counter, alias.sourceKey, m.span);
      return inlined;
    }
    // Not a cross-file channel ref — recurse into children
    const newChildren = m.children
      ? m.children.map((c) => _expandChannelNode(c, aliases, fileASTMap, filePath, counter, errors))
      : m.children;
    if (newChildren !== m.children) {
      return { ...m, children: newChildren };
    }
    return node;
  }

  // State node — recurse into children
  if (node.kind === "state") {
    const s = node as any;
    if (Array.isArray(s.children)) {
      const newChildren = s.children.map((c: any) => _expandChannelNode(c, aliases, fileASTMap, filePath, counter, errors));
      if (newChildren.some((nc: any, i: number) => nc !== s.children[i])) {
        return { ...s, children: newChildren };
      }
    }
    return node;
  }

  // Logic node — recurse into body where markup may live (BLOCK_REF inlined nodes)
  if (node.kind === "logic") {
    const l = node as LogicNode;
    if (Array.isArray(l.body)) {
      const newBody = l.body.map((stmt: any) => _expandChannelNode(stmt, aliases, fileASTMap, filePath, counter, errors));
      if (newBody.some((nb: any, i: number) => nb !== l.body[i])) {
        return { ...l, body: newBody as any };
      }
    }
    return node;
  }

  return node;
}

/**
 * Deep-clone a channel-decl AST node with fresh IDs assigned by `counter`.
 * Preserves attrs / children / annotations. Marks the clone with
 * _p3aInlinedFrom + _p3aSourceSpan for diagnostics.
 */
function _cloneChannelDecl(
  source: any,
  counter: NodeCounter,
  sourceKey: string,
  refSpan: Span
): MarkupNode {
  const clone = _deepCloneAst(source, counter);
  // Tag with inline-source diagnostics; clear the export marker since the
  // inlined copy lives in the consumer's AST as a per-page-shape decl.
  clone._p3aInlinedFrom = sourceKey;
  clone._p3aSourceSpan = source.span;
  // The inlined copy retains its original span info but carries the
  // consumer's reference span as `_p3aRefSpan` for downstream diagnostics.
  clone._p3aRefSpan = refSpan;
  // Inlined channel is no longer "exported" at the consumer site (the
  // consumer might not be exporting anything).
  clone._p3aIsExport = undefined;
  return clone as MarkupNode;
}

/**
 * Structure-preserving AST deep clone that re-ids every `id` key from `counter`.
 *
 * MEMOIZED (S299, adversarial-review recommendation 1). The `memo` is what makes
 * this clone structurally FAITHFUL rather than merely deep, and it buys three
 * things at once:
 *
 *   1. **Preserves intentional aliasing.** `ast-builder.js` builds a markup node's
 *      `templateChildren` from the SAME objects as its `bodyChildren`, and
 *      `emit-each.ts` documents that sharing. Walking the two keys independently
 *      gave the aliased subtree TWO different id sets — measured: `bodyIds=[26,27,28]`
 *      vs `templateIds=[29,30,31]` where the base shared `[3,4,5]`. For a nested
 *      `<each>` in a component body that means two fence ids where there must be
 *      one. Unreachable today (that shape hits a pre-existing
 *      `E-CODEGEN-INVALID-LOGIC`), so it is a latent hazard rather than a live
 *      defect — but it is the first thing to re-check when that gap is fixed, and
 *      the memo removes it now instead of leaving a trap.
 *   2. **Cycle safety, free.** The entry is memoized BEFORE recursing, so a cyclic
 *      graph terminates. (Corpus audit: 0 cycles in 877 files — so this is
 *      insurance, not a fix.)
 *   3. Fewer allocations on shared subtrees.
 *
 * The memo is PER TOP-LEVEL CALL (default argument). It must never be shared
 * across expansions — a shared memo would hand instantiation #2 instantiation #1's
 * clones and defeat the entire point of cloning.
 */
function _deepCloneAst(node: any, counter: NodeCounter, memo: Map<any, any> = new Map()): any {
  if (node === null || node === undefined) return node;
  if (typeof node !== "object") return node;

  // S299 — LOUD on a non-plain object, rather than guessing.
  //
  // The `Object.keys` walk below would silently flatten a Map/Set/Date to `{}`,
  // losing the value with no error. The first cut of this guard passed such
  // objects through BY REFERENCE instead — but the adversarial review made the
  // right call that this only trades one silent failure for another: a shared
  // MUTABLE Map between the registry and every expansion is precisely the
  // cross-instantiation leak this cloner exists to prevent, and by-reference is
  // just as silent as flattening. Neither is distinguishable from correct.
  //
  // Verified unreachable today: 0 non-plain objects across 877 corpus files /
  // 94,119 objects. `RegistryEntry.snippetProps` IS a Map but is a sibling field
  // on the registry entry, never inside `def.nodes`, so the cloner never sees it.
  // So the cost of being loud is nil and the payoff is that if this ever becomes
  // reachable we find out at the call site instead of debugging a state leak.
  if (node instanceof Map || node instanceof Set || node instanceof Date || node instanceof RegExp) {
    throw new Error(
      `_deepCloneAst: refusing to clone a non-plain object (${node.constructor?.name ?? "unknown"}). ` +
      `Cloning it would flatten it to {}; sharing it by reference would leak mutable state across ` +
      `component instantiations. Decide explicitly: give this field a real copy, or move it off the ` +
      `AST node onto the registry entry (as snippetProps already is).`,
    );
  }

  const hit = memo.get(node);
  if (hit !== undefined) return hit;

  if (Array.isArray(node)) {
    const arr: any[] = [];
    memo.set(node, arr);
    for (const e of node) arr.push(_deepCloneAst(e, counter, memo));
    return arr;
  }

  const out: any = {};
  memo.set(node, out);
  for (const key of Object.keys(node)) {
    if (key === "id") {
      out.id = ++counter.next;
      continue;
    }
    out[key] = _deepCloneAst(node[key], counter, memo);
  }
  return out;
}


// ---------------------------------------------------------------------------
// Public entry point — multi-file (pipeline contract)
// ---------------------------------------------------------------------------

/**
 * Pipeline-contract entry point. Takes the multi-file form used by the
 * pipeline runner.
 */
export function runCE(input: CEInput): CEOutput {
  const { files, exportRegistry, fileASTMap, importGraph } = input;
  const processedFiles = (files || []).map((f: CEFileInput) =>
    runCEFile(f, exportRegistry, fileASTMap, importGraph)
  );
  const allErrors = processedFiles.flatMap((f: CEFileOutput) => f.errors);
  return { files: processedFiles, errors: allErrors };
}
