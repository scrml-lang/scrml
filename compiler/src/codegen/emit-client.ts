import { tokenizer as acornTokenizer, parse as acornParse } from "acorn";
import { transportGuards } from "./var-counter.ts";
import { FETCH_NETWORK_FAILURE_TAG } from "./emit-functions.ts";
import { fnValuedBindingsOf } from "./fn-valued-bindings.ts";
import { SCRML_RUNTIME } from "../runtime-template.js";
import { SQL_HANDLE_PATTERN } from "./sql-handle-name.ts";
import { relative, basename } from "path";
import { toPosix } from "../path-canonical.js";
import { localReExportEdges, resolveExportedBinding, isReExportedByAnother } from "../module-resolver.js";
import { exprNodeContainsCall, parseExprToNode, forEachIdentInExprNode, splitTopLevelCommas, blankLiteralTextInSource } from "../expression-parser.ts";
// F8 / v0.6 — dual-mode meta-block kind test (live `"meta"` / native `"Meta"`).
import { isMetaKind } from "../types/ast.ts";
import { assembleRuntime, RUNTIME_CHUNK_ORDER, applyChunkDependencies, hasStdlibClientChunk, stdlibClientChunkMembers, chunksForEmittedHelpers } from "./runtime-chunks.ts";
import { asyncCombinatorHelperBlock } from "./async-combinators.ts";
import { buildFunctionBodyRegistry, iterableHasReactiveRefs, forBodyLiftsMarkup, collectMapVarNames, collectSetVarNames, fileHasMapUsage, collectRequestBodyCells, collectRequestIds, collectStructuralDeclNames, collectDerivedVarNames, requestDepReadLines, type RequestBodyCell } from "./reactive-deps.ts";
import { setCurrentFileRequestIds } from "./emit-expr.ts";
import { CGError } from "./errors.ts";
import { NAV_REQUEST_HEADER, clientFollowNavHelperLines } from "./server-navigate.ts";
import { escapeRegex, maskStringLiteralSpans } from "./utils.ts";
import { rewriteCodeSegments, findObjectShorthandRegions } from "./code-segments.ts";
import { renameUserFnRefsScoped } from "./fn-name-rename.ts";
import { scanClientEgress } from "./egress-field-scan.ts";
import { emitFunctions, clientAsyncFactsOf } from "./emit-functions.ts";
import { setActiveClientAsync, resetListenerSources } from "./js-async-analysis.ts";
import { eventUnboundErrors } from "./listener-event-check.ts";
import { freeAsyncResolverFromFacts, jsAsyncUsesErrors } from "./emit-library-shared.ts";
import { getNodes, isServerOnlyNode, collectFunctions, collectTopLevelStatements } from "./collect.ts";
import { emitLogicNode, beginEmitLogicFile, endEmitLogicFile } from "./emit-logic.ts";
import { workerBundleFilename } from "./emit-worker.ts";
import { emitBindings } from "./emit-bindings.ts";
import { emitReactiveWiring, fileHasOutlet } from "./emit-reactive-wiring.ts";
import { filterChannelImportSpecifiers } from "./emit-channel.ts";
// §12.2 Trigger 3 membership — read (never re-derived) so the client-chunk
// diagnostic can say WHY a module is absent instead of just that it is.
import { isEscalationServerOnlyModule } from "../route-inference.ts";
import { exportIsUserComponent } from "../component-expander.ts";
import { emitEventWiring } from "./emit-event-wiring.ts";
import { emitEnginePorts, enginePortFooterPairs, importedEnginePorts, emitEngineSubstrate, emitDerivedEngineSubstrateForFile, emitCrossFileEngineMountsForFile, emitEngineHookFiringFunctionsForFile, emitEngineInitialArmsForFile, emitEngineCellHydrationInitsForFile, emitEngineServerSourceHydrationsForFile, emitEngineOpenerEffectsForFile, emitEngineBodyRenderForFile, emitDerivedEngineBodyRenderForFile } from "./emit-engine.ts";
import { _clientServerFnNames, _clientSseFnNames } from "./scheduling.ts";
import { asyncFnValuedBindingsOfFile } from "./file-async-fns.ts";
import { moduleScopeReferences } from "./module-scope-refs.ts";
import { setVariantFieldsForFile, setShadowedVariantNames, snapshotVariantFieldsForFile, restoreVariantFieldsForFile } from "./emit-control-flow.ts";
import { setMapCellNamesForRewriter, setVariantFieldsForRewriter, snapshotRewriterVariantFields, restoreRewriterVariantFields } from "./rewrite.js";
import { EncodingContext, emitDecodeTable, emitRuntimeReflect } from "./type-encoding.ts";
// §65.6 (css-wave1 round-4) — the runtime theme-switch reflection. `collectThemeContext`
// finds every `<theme for=@cell>`; `themeVariantAttr` yields the `data-scrml-theme-<cell>`
// attribute the variant SELECTOR keys off (both sides MUST use the same helper).
import { collectThemeContext, themeVariantAttr } from "./emit-theme-reset.ts";
import type { CompileContext } from "./context.ts";
import { judgeDefinitionsFor } from "./emit-predicates.ts";
import { setLiftGateFileScopes, resetLiftGateScopes } from "./lift-gate-scope.js";

/**
 * S461 — a reference, in emitted client text, to anything the 'errors' runtime
 * chunk defines (runtime-template.js §19 / §19.6.8). Word-bounded; a name
 * directly inside quotes (`"NetworkError"`, a variant TAG) or after a member dot
 * is not a reference. Keep the name list in step with the chunk — the S461
 * corpus sweep (docs/changes/s461-runtime-tree-shake) is the proof it is.
 */
const ERRORS_CHUNK_REFERENCE =
  /(?<![\w$.'"`])(?:_ScrmlError|NetworkError|ValidationError|SQLError|AuthError|TimeoutError|ParseError|NotFoundError|ConflictError|_scrml_error_boundary_log|_scrml_error_boundary_uncaught|_scrml_server_attempt)(?![\w$'"`])/;

const POST_EMIT_HELPER_CHUNK_GATES: ReadonlyArray<readonly [string, string]> = [
  ["_scrml_structural_eq(", "equality"],
  ["_scrml_reset(", "reset"],
  ["_scrml_message_for", "messages"],
  // §17.1 if= mount/unmount. `_scrml_find_if_marker(` is the ONE token every
  // emitted conditional controller carries — standalone `if=` AND `if-chain`,
  // mount-mode AND display-mode branches (emit-event-wiring.ts:1475 / :1981) —
  // so it gates the whole family without enumerating them. Belt-and-braces with
  // the pre-emit AST walk above: this scan sees the emitted text, so it also
  // covers a controller minted from the binding registry rather than a walkable
  // AST shape.
  ["_scrml_find_if_marker(", "ifmount"],
  // §17.1 (S469) — `_scrml_ifrow_apply(` (the if= element⇄comment swap) is its own
  // `ifrow` chunk (S469 round 5): a list-free lift page does not ship the reconciler and
  // owner tree for it, and a gate-free list does not ship the swap.
  ["_scrml_ifrow_apply(", "ifrow"],
  // S469 (g-lift-gate-placement-inherits-main-staleness-s469) — a lifted gate is its own
  // tracked effect (`deep_reactive`); a value-indexed row gate re-registers its bucket
  // untracked; a gate in a lift that escapes its row is created outside the row's owner
  // scope (`_scrml_in_scope`, the 'owner' chunk — always present beside a list).
  ["_scrml_effect(", "deep_reactive"],
  ["_scrml_untracked(", "deep_reactive"],
  ["_scrml_in_scope(", "owner"],
  // g-when-handler-body-invisible-to-chunk-detection (S372 follow-up) — a
  // client `navigate(...)` lowers to `_scrml_navigate_soft(` / `_scrml_navigate(`
  // (rewrite.ts), both DEFINED in the `utilities` chunk. That chunk's pre-emit
  // gate (detectFromNode `case "bare-expr"`, exprNodeContainsCall "navigate")
  // only fires for a `navigate()` that is a walkable `bare-expr` AST node. A
  // `when @dep changes { … }` / `when message from <#w> { … }` handler body is
  // NOT stored as child bare-expr nodes — it lives only as `bodyRaw` (string) +
  // `bodyExpr` (STATEMENT 1's ExprNode). So a `navigate()` anywhere in a
  // when-handler body (single-statement OR statements 2+, the latter newly
  // EMITTED by #693/#695) is invisible to the pre-emit walk → the `utilities`
  // chunk is tree-shaken → the emitted `_scrml_navigate_soft(` reference throws
  // `ReferenceError` on first dependency change. Unlike `reset`/`equality`,
  // `utilities` has no scope-dependency backstop (CHUNK_DEPENDENCIES) and was
  // not in this post-emit table, so nothing caught it. Scanning the emitted body
  // (ground truth, AST-shape-immune — the exact rationale of this table) closes
  // it. Reference-GATED: a navigate-free page emits neither token and still
  // tree-shakes `utilities` out — no over-inclusion. The runtime placeholder
  // slot is still empty here, so this scans only emitted client code, never the
  // chunk's own `_scrml_navigate` definition.
  ["_scrml_navigate_soft(", "utilities"],
  ["_scrml_navigate(", "utilities"],
  // g-lift-inside-each-row-or-match-arm-silently-dropped — a `${ … lift … }`
  // block inside a `<match>` arm is stored RAW at TAB and lowered only at CG
  // time (the same deferred-arm shape as GITI-036 above), so the pre-emit
  // `case "lift-expr"` walk never sees its lift and the `lift` chunk — which
  // DEFINES `_scrml_lift_target` / `_scrml_lift` — was tree-shaken, leaving
  // the emitted group's `_scrml_lift_target = …` a ReferenceError the moment
  // the arm rendered. Every emitted lift group assigns `_scrml_lift_target`
  // (and the nested-group driver saves it), so the bare name gates the whole
  // family; a lift-free page references neither and still tree-shakes it out.
  ["_scrml_lift_target", "lift"],
  // The nested-lift drivers (`_scrml_lift_scoped_run` / `_scrml_lift_item_run`,
  // emit-reactive-wiring.ts NESTED_LIFT_RUN_HELPERS) construct effects with
  // `_scrml_effect` / `_scrml_effect_static` (the `deep_reactive` chunk) even
  // when the lifted block itself reads nothing reactive — e.g. an engine arm
  // lifting over its payload binding. The driver's definition carries this
  // call-form token, so it gates exactly the files that emit the drivers.
  ["_scrml_lift_scoped_run(", "deep_reactive"],
  // g-impl1-markup-if-branch-memo-stale-render-s462 — the drivers of a
  // `${ if … }` lift group construct effects, and a LIVE arm's keyed list makes
  // its first render through `_scrml_untracked` (both `deep_reactive`); the
  // group driver's definition carries this token.
  ["_scrml_lift_if_group(", "deep_reactive"],
  // g-arm-directive-binding-reads-arm-name — an arm-bound logic factory
  // (emit-event-wiring `armLogicFactoryName`) applies its binding under
  // `_scrml_effect`. The binding lives in a deferred arm body the pre-emit
  // walk counts only as a registry entry, and an `<engine>` page with no other
  // reactive surface shipped without `deep_reactive`: `_scrml_effect is not
  // defined` on the first arm entry. The factory name gates exactly the files
  // that emit one.
  ["_scrml_armb_", "deep_reactive"],
  // §5.2 rule 3 (S457) — a URL-attribute write the compiler could not prove safe is routed
  // through `_scrml_safe_url(` (codegen/url-attr-guard.ts), DEFINED in the `urlguard` chunk. The
  // call is emitted by many lowerings (top level, arms, <each> rows, lift), so the emitted text is
  // the one exact signal; a page with no such write ships without the chunk.
  ["_scrml_safe_url(", "urlguard"],
  // §5.2 (S479 carve-out 2) — a data write of a CSS-url attribute, or of a `<link>`'s `href`, is
  // emitted as one of these setters (codegen/url-attr-guard.ts `guardedAttrWrite`), DEFINED in the
  // `cssattrguard` chunk (which pulls `urlguard`).
  ["_scrml_css_attr_set(", "cssattrguard"],
  ["_scrml_link_href_set(", "cssattrguard"],
  // S480 r1 F2 — a CSS-url attribute in a `renders` / `fallback=` template built as an HTML string
  // (emit-error-boundary.ts `emitBoundaryMarkupExpr`).
  ["_scrml_css_attr_html(", "cssattrguard"],
  // S480 r2 N1 — a `<link>`'s `href` from a payload field in the same templates.
  ["_scrml_link_href_html(", "cssattrguard"],
  // S480 (carve-out 2 widened) — a URL attribute from a payload field in the same templates.
  ["_scrml_url_attr_html(", "cssattrguard"],
  // §53.6.1 (S457 "6a") — a `string(url)` boundary check calls `_scrml_url_shape_ok(`
  // (emit-predicates.ts), defined in the same `urlguard` chunk (runtime-url-guard.js). The check is
  // emitted from let/state decls, function params and bind:value handlers alike, so the emitted text
  // is the one exact signal.
  ["_scrml_url_shape_ok(", "urlguard"],
  // §53 (S458 2a-fix F2) — a refined cell holds its object / array behind the
  // deep-reactive proxy (`_scrml_deep_reactive`), whose traps re-judge an in-place
  // mutation; the registration call gates that chunk.
  ["_scrml_refine_register(", "deep_reactive"],
  ["_scrml_refine_register(", "refine"],
  // S461 — `timers` and `animation` used to ride on EVERY page through the retired
  // `scope → {timers, animation}` edge, which also masked any emitter the pre-emit
  // walk misses (a `<timer>`/`<poll>` in a deferred arm body, a when-handler body).
  // Now that they ship by trigger, the emitted text is the backstop, exactly as for
  // the chunks above. `_scrml_timer_` covers start/stop/pause/resume + the registry;
  // `animationFrame` is the §6.7.7 author-callable built-in (a bare substring:
  // `requestAnimationFrame` spells it with a capital A and does not match).
  ["_scrml_timer_", "timers"],
  ["_scrml_stop_scope_timers(", "timers"],
  ["animationFrame", "animation"],
  ["_scrml_animation_frame(", "animation"],
  ["_scrml_cancel_animation_frames(", "animation"],
  // S461 — the §51.12 / §51.14 machine helpers left 'core' for the 'machine' chunk. Every
  // emitter of them (emit-logic `<machine>` arming, emit-expr / rewrite `replay(...)`) writes
  // the helper name into the client text, so the text is the trigger. (The 'engine' chunk's
  // own calls are covered by the engine → machine edge.)
  ["_scrml_machine_", "machine"],
  ["_scrml_replay(", "machine"],
];

/**
 * s473-lift-cell-ref-scope (g-impl1-cell-handler-eager-write-envelope-visible-to-arms-s473) — the
 * SYNCHRONOUS twin of the s441 reactive-set rewrite in `generateClientJs` (the `fnNameMap` loop that
 * calls this right after it). emit-logic lowers a guarded cell write `@cell = f() !{…}` to
 *
 *     let R = _scrml_reactive_set("cell", f());
 *     if (R && R.__scrml_error) { …arms…; _scrml_reactive_set("cell", R); }
 *
 * — the cell holds the error ENVELOPE while the arms run, so an arm that keeps the cell's prior
 * value (`{ lift @cell }`, §18.5; `{ const p = @cell; lift p }`) reads the envelope and writes it
 * back, an arm that leaves (`return`) leaves it in the cell, and the cell's subscribers see it. The
 * s441 pass rewrites the ASYNC sites (a server / CPS stub, an async client fn) to
 * `let R = await stub(…); if (…) {…} else { set(R) }`; whatever eager site is left after it is a
 * synchronous call, rewritten here to the same shape without the `await`:
 *
 *     let R = f();
 *     if (R && R.__scrml_error) { …arms…; _scrml_reactive_set("cell", R); } else {
 *       _scrml_reactive_set("cell", R);
 *     }
 *
 * It is also the pass for every ASYNC callee the s441 loop does not own — an IMPORTED server
 * function or async export (s473-impl1-imported-handler-arm): emit-logic's auto-await emits that
 * site as `let R = await _scrml_reactive_set("cell", await f());`, rewritten here to
 * `let R = await f(); if (…) {…} else { set(R) }` — the shape the s441 pass gives a same-file
 * server function, so an imported and a local callee lower identically (§19.9.10).
 *
 * Only that exact emitted shape is touched (the `let`, the guard on the same binding right after it
 * — a module-init `_scrml_init_set(…)` line may sit between — and the arms' own write-back of `R`);
 * anything else is left as emitted. Every site is found, a site nested in another site's arm block
 * included (s473 fix round 1, MED-1). The scan reads a same-length MASK of the code in which the
 * text of every string, template and regex literal and every comment is blanked
 * (`blankLiteralTextInSource`, the parser's own acorn tokenizer), so text inside a literal is never
 * matched or rewritten (MED-2) and a quote inside a regex never derails the brace match (LOW-3). If
 * the mask cannot be built, nothing is rewritten (fail closed: the eager write stays).
 */
export function deferSyncGuardedCellWrites(code: string, findMatchingBrace: (s: string, open: number) => number): string {
  const SET = "_scrml_reactive_set(";
  if (!code.includes(SET)) return code;
  // `jsOnly` (fix round 2, NEW-1): this is emitted JS — no `?{}` placeholder pass, so a compiler
  // comment naming `?{…}` (§52.6.5 Pattern C) no longer shortens the mask and disables the page.
  const mask = blankLiteralTextInSource(code, { blankRegex: true, jsOnly: true });
  // A mask that is not the same length, or that came back untouched although the code has literal
  // text (the tokenizer threw), cannot be trusted: rewrite nothing.
  if (typeof mask !== "string" || mask.length !== code.length) return code;
  if (mask === code && /"[^"\n]|'[^'\n]|`[^`]|\/\/|\/\*/.test(code)) return code;
  // The index of the `)` closing the call whose `(` is at `open`, and its depth-1 commas — read on
  // the mask, where every literal's text is blank.
  const scanCall = (open: number): { close: number; commas: number[] } | null => {
    let depth = 1;
    const commas: number[] = [];
    for (let k = open + 1; k < mask.length; k++) {
      const c = mask[k];
      if (c === "(" || c === "[" || c === "{") depth++;
      else if (c === ")" || c === "]" || c === "}") {
        depth--;
        if (depth === 0) return c === ")" ? { close: k, commas } : null;
      } else if (c === "," && depth === 1) commas.push(k);
    }
    return null;
  };
  // Every `_scrml_reactive_set(` call on the mask, with the range of its argument list.
  const calls: Array<{ at: number; close: number }> = [];
  for (let a = mask.indexOf(SET); a >= 0; a = mask.indexOf(SET, a + SET.length)) {
    const c = scanCall(a + SET.length - 1);
    if (c) calls.push({ at: a, close: c.close });
  }
  // Fix round 2 (NEW-2) — non-overlap is ENFORCED, not assumed: a site whose call's arguments
  // CONTAIN another `_scrml_reactive_set(` call (a guarded write inside the VALUE of another,
  // `let A = _scrml_reactive_set("x", run(() => { let B = _scrml_reactive_set("y", f()); … }))`),
  // and a site CONTAINED in another call's arguments, are both left eager: their edits would
  // overlap, and applying overlapping splices with original offsets corrupts the JS.
  const overlapsAnotherCall = (a: number, close: number): boolean =>
    calls.some((o) => o.at !== a && ((o.at > a && o.at <= close) || (a > o.at && a <= o.close)));
  const edits: Array<{ start: number; end: number; text: string }> = [];
  let at = mask.indexOf(SET);
  while (at >= 0) {
    const next = at + SET.length;
    // s473-impl1-imported-handler-arm — `(await\s+)?`: the guarded-expr auto-await
    // (`isPromiseReturningCallExpr`, which classifies an IMPORTED async callee through the export
    // registry) prefixes `await` to the whole statement, `let R = await _scrml_reactive_set(N,
    // await f(…));`. The s441 rewrite above owns only the file's own server stubs and async
    // client functions, so for an imported async callee this was the only pass left — and it
    // skipped the site: the arms never ran (`_scrml_reactive_set` returns undefined) and the
    // error envelope stayed in the cell (g-impl1-imported-callee-cell-write-handler-skipped-s473).
    const head = /\blet\s+([A-Za-z_$][\w$]*)\s*=\s*(await\s+)?$/.exec(mask.slice(Math.max(0, at - 120), at));
    const call = head && (at === 0 || !/[\w$]/.test(mask[at - 1])) ? scanCall(next - 1) : null;
    if (head && call && call.commas.length === 1 && mask[call.close + 1] === ";" && !overlapsAnotherCall(at, call.close)) {
      const R = head[1];
      const nameArg = code.slice(next, call.commas[0]).trim();
      const stmtEnd = call.close + 2;
      const needle = `if (${R} && ${R}.__scrml_error) {`;
      const ifAt = mask.indexOf(needle, stmtEnd);
      const between = ifAt >= 0 ? mask.slice(stmtEnd, ifAt) : "";
      const betweenOk = ifAt >= 0 && between.split("\n").every((l) => l.trim() === "" || /^\s*_scrml_init_set\(/.test(l));
      const closeIdx = betweenOk ? findMatchingBrace(mask, ifAt + needle.length - 1) : -1;
      const writeBack = `${SET}${nameArg}, ${R});`;
      // The arms' write-back of `R` into the SAME cell: found on the mask (outside literals), then
      // confirmed on the code (the mask blanks the cell-name string).
      const maskWriteBack = `${SET}${mask.slice(next, call.commas[0]).trim()}, ${R});`;
      let hasWriteBack = false;
      for (let w = closeIdx >= 0 ? mask.indexOf(maskWriteBack, ifAt) : -1; w >= 0 && w < closeIdx; w = mask.indexOf(maskWriteBack, w + 1)) {
        if (code.startsWith(writeBack, w)) { hasWriteBack = true; break; }
      }
      if (closeIdx >= 0 && hasWriteBack && !/^\s*else\b/.test(mask.slice(closeIdx + 1))) {
        // `let R = _scrml_reactive_set(NAME, VALUE);` → `let R = VALUE;`, and the success write after the arms.
        // An `await` before the set moves onto the WHOLE value, parenthesized: `let R = await (VALUE);`
        // (#1661 review MED-1 — a bare `await 2 ** 2 > 3 ? …` binds to the leftmost operand, and a
        // unary operand of `**` is a V8 SyntaxError). A value that already starts with `await`
        // (the emitter awaited the call in place, `await f(…)`) is kept as is. A value that only
        // starts with a paren holding an await (`(await f())`, which no emitter produces) gets one
        // more `await`: harmless, one extra tick.
        const value = code.slice(call.commas[0] + 1, call.close).trim();
        const awaitHead = head[2] ?? "";
        const valueText = awaitHead && !/^await\s/.test(value) ? `await (${value})` : value;
        edits.push({ start: at - awaitHead.length, end: call.close + 1, text: valueText });
        edits.push({ start: closeIdx + 1, end: closeIdx + 1, text: ` else {\n  ${writeBack}\n}` });
      }
    }
    at = mask.indexOf(SET, next);
  }
  if (edits.length === 0) return code;
  // A site's call ends before its own guard; a site nested in an outer ARM block lies after the
  // outer call and before the outer insertion point; a site in another call's arguments was skipped
  // above. Checked anyway: any overlap left means rewrite nothing (fail closed). Apply from the end.
  edits.sort((a, b) => b.start - a.start || b.end - a.end);
  for (let k = 1; k < edits.length; k++) {
    if (edits[k].end > edits[k - 1].start) return code;
  }
  let out = code;
  for (const e of edits) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

/**
 * S473 (ruling:user-voice-scrml.md S473 "impl#1 transport routing" item 3, SPEC §19.9.10) — "only
 * a `!{}` that already covers the failure (a `_` or `.Transport` arm) gets a failed call to a
 * NON-`!` server function as a `Transport` error value. Declared-`!` callees, `?`, `match` and
 * CPS-split callees are out of scope … Unhandled call sites are unchanged."
 *
 * Runs after the s441 rewrite and `deferSyncGuardedCellWrites`, when every guarded client call has
 * its final shape `let R = await CALLEE(ARGS);` (+ any `_scrml_init_set(…)` lines) followed by
 * `if (R && R.__scrml_error) {`. Only a guard emit-logic recorded (`transportGuards()`: the type
 * checker's `__transportRoutable` stamp — a covered `!{}` on a call to a server function not
 * declared `!`) is touched, and only when CALLEE is that function's client stub: the source name
 * for an import, or its `_scrml_fetch_*` stub (`fnNameMap`) for a same-file function. The call
 * becomes `await _scrml_server_attempt(CALLEE(ARGS))` (runtime-template.js), so a failed call
 * reaches the arms as `{ __scrml_error: true, type: "ServerCallError", variant: "Transport",
 * data: { t } }` instead of rejecting past them. Anything else is left as emitted. The scan
 * reads the literal-blanked mask (`blankLiteralTextInSource`), as the twin does; no mask, no
 * rewrite (fail closed: the call still rejects, as before).
 */
export function routeTransportGuards(
  code: string,
  guards: ReadonlyMap<string, string>,
  fnNameMap: ReadonlyMap<string, string>,
): string {
  if (guards.size === 0 || !code.includes(".__scrml_error) {")) return code;
  const mask = blankLiteralTextInSource(code, { blankRegex: true, jsOnly: true });
  if (typeof mask !== "string" || mask.length !== code.length) return code;
  const edits: Array<{ at: number; close: number }> = [];
  for (const [R, source] of guards) {
    // #1664 fix round 1 (LOW-4) — the registry is compile-wide; only this file's guards are
    // scanned (a guard's result binding is a unique `genVar` name, so its text names its file).
    if (!code.includes(R)) continue;
    const stub = fnNameMap.get(source);
    const callees = new Set<string>([source]);
    if (stub && /^_scrml_fetch_/.test(stub)) callees.add(stub);
    const head = new RegExp(`\\blet\\s+${R.replace(/\$/g, "\\$")}\\s*=\\s*await\\s+([A-Za-z_$][\\w$]*)\\s*\\(`, "g");
    for (let m = head.exec(mask); m; m = head.exec(mask)) {
      if (!callees.has(m[1])) continue;
      // The callee's own source name is a stub only when it is NOT a same-file function
      // (a same-file server function is always called through its `_scrml_fetch_*` stub).
      if (m[1] === source && stub) continue;
      const open = m.index + m[0].length - 1;
      let depth = 1;
      let close = -1;
      for (let k = open + 1; k < mask.length; k++) {
        const c = mask[k];
        if (c === "(" || c === "[" || c === "{") depth++;
        else if (c === ")" || c === "]" || c === "}") {
          depth--;
          if (depth === 0) { close = c === ")" ? k : -1; break; }
        }
      }
      if (close < 0 || mask[close + 1] !== ";") continue;
      const needle = `if (${R} && ${R}.__scrml_error) {`;
      const ifAt = mask.indexOf(needle, close + 2);
      if (ifAt < 0) continue;
      const between = mask.slice(close + 2, ifAt);
      if (!between.split("\n").every((l) => l.trim() === "" || /^\s*_scrml_init_set\(/.test(l))) continue;
      const calleeStart = m.index + m[0].lastIndexOf(m[1]);
      edits.push({ at: calleeStart, close });
    }
  }
  if (edits.length === 0) return code;
  // #1664 fix round 1 (LOW-4) — two sites whose ranges overlap (one call inside the other's
  // arguments) are BOTH left as emitted (fail closed: their failure still rejects); every other
  // site is still routed. (Before, one overlap left the whole file unrouted.)
  const overlaps = (a: { at: number; close: number }, b: { at: number; close: number }): boolean =>
    a !== b && a.at <= b.close && b.at <= a.close;
  const kept = edits.filter((e) => !edits.some((o) => overlaps(e, o)));
  if (kept.length === 0) return code;
  kept.sort((a, b) => b.at - a.at);
  let out = code;
  for (const e of kept) {
    out = out.slice(0, e.at) + "_scrml_server_attempt(" + out.slice(e.at, e.close + 1) + ")" + out.slice(e.close + 1);
  }
  return out;
}

/**
 * Seed every runtime chunk the given emitted CLIENT text names (the table above, the
 * `reconciliation` gate, the `errors` gate). Returns true when it added a chunk. The
 * caller closes CHUNK_DEPENDENCIES afterwards. Pure over its inputs; idempotent.
 *
 * Called TWICE by generateClientJs (S461): over the emitted `lines`, and again over the
 * FINAL client body — several stages rewrite the body after the runtime is assembled
 * (the auto-await IIFE lift wraps a reactive-server assignment in
 * `.catch(… _scrml_error_boundary_log …)`, the async-combinator footer, …), and a
 * reference those stages introduce is invisible to the first scan. The corpus sweep
 * measured exactly that: 25 pages calling `_scrml_error_boundary_log` with no 'errors'
 * chunk until the second scan existed.
 */
function gateChunksByEmittedReference(texts: Iterable<unknown>, chunks: Set<string>): boolean {
  const strs: string[] = [];
  for (const t of texts) if (typeof t === "string") strs.push(t);
  const names = (needle: string) => strs.some((t) => t.includes(needle));
  let added = false;
  const add = (c: string) => { if (!chunks.has(c)) { chunks.add(c); added = true; } };
  // §20.6 `log` / §52.8 `ssr` — the same substring signals as the early gates in
  // generateClientJs, repeated here so the late scan covers them too.
  if (!chunks.has("log") && names("_scrml_log(")) add("log");
  if (!chunks.has("ssr") && names("_scrml_ssr_")) add("ssr");
  for (const [helperRef, chunkName] of POST_EMIT_HELPER_CHUNK_GATES) {
    if (!chunks.has(chunkName) && names(helperRef)) add(chunkName);
  }
  // g-lift-inside-each-row-or-match-arm-silently-dropped (S427) +
  // g-conformance-case-ternary-markup-giti033-emits-a-dead-runtime (S429) — a
  // `_scrml_reconcile_list(` call can be emitted from a shape the pre-emit
  // for-stmt / each walk (`detectFromNode`) never visits: a keyed
  // `for (… of @cell) { lift … }` in a deferred arm body, AND an `<each>` inside
  // a ternary markup expression (`${ @show ? <ul><each …/></ul> : "" }`), whose
  // markup lives in an ExprNode the walk does not descend. Either way the client
  // CALLS the function while the `reconciliation` chunk that DEFINES it is
  // tree-shaken → `ReferenceError` at init, page empty, exit 0. S427 scoped this
  // gate to nested-lift files to keep #1022's blast radius to its locus; the
  // emitted text is ground truth for every producer, so it is now unconditional.
  // `deep_reactive` rides with it, as at every pre-emit site that adds
  // `reconciliation`: the chunk reads `_scrml_tracking_paused` / calls
  // `_scrml_effect_static` unguarded, the chunk-dependency table does not record
  // that edge (the S427 sites predate this function).
  if (!chunks.has("reconciliation") && names("_scrml_reconcile_list(")) {
    add("reconciliation");
    add("deep_reactive");
  }

  // S461 — POST-EMIT `errors` chunk gate. The 'errors' chunk (the §19 built-in
  // error classes + the §19.6.8 `_scrml_error_boundary_log` /
  // `_scrml_error_boundary_uncaught` reporters) was seeded into EVERY page; a
  // page that names none of them paid ~470 B gzip for nothing. Its references
  // are emitted by many lowerings (server-fn call IIFEs, errorBoundary wiring,
  // async `on mount`, engine `effect=`, session.destroy, the js-async listener
  // seam, author code naming a class), so the emitted text is the one exact
  // signal — the rationale of the table above.
  //
  // Word-bounded, and a name directly inside quotes does not count: every
  // server-fn stub emits the STRING `variant: "NetworkError"`, which is a tag,
  // not a reference to the class, and counting it would re-ship the chunk on
  // every server page. A member read (`x.NetworkError`) is not a reference
  // either. Over-inclusion is the only failure direction left (a comment or an
  // author binding of the same name) and it is safe: the chunk ships as before.
  // The chunks whose own helpers report through `_scrml_error_boundary_log`
  // pull 'errors' by CHUNK_DEPENDENCIES edge (runtime-chunks.ts), closed by the caller.
  if (!chunks.has("errors") && strs.some((t) => ERRORS_CHUNK_REFERENCE.test(t))) add("errors");

  // s462 review round 4 (S465) — THE AUTHORITY for every `_scrml_*` runtime helper.
  // The table above and the pre-emit walk both PREDICT which helpers some emitter
  // will write; three review rounds measured them missing a position each time
  // (handler statement lists, `<match>` arm bodies, engine arms, markup LIFTED in a
  // component body / `<match>` arm → `_scrml_deep_set is not defined`). This reads
  // the emitted text against the index DERIVED from the runtime chunk sources
  // (runtime-chunks.ts RUNTIME_HELPER_DEFINING_CHUNK): every helper the client names
  // ships its defining chunk, whichever emitter wrote the call. The entries above
  // remain for the non-`_scrml_` names (error classes, `animationFrame`) and as
  // early, cheaper hits; anything they miss this catches.
  if (chunksForEmittedHelpers(strs.join("\n"), chunks)) added = true;
  return added;
}

export type { EncodingContext } from "./type-encoding.ts";
export type { CompileContext } from "./context.ts";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface EnumVariant {
  name?: string;
  payload?: any;
}

interface TypeDecl {
  kind: string;
  typeKind?: string;
  name?: string;
  variants?: EnumVariant[];
  raw?: string;
}

// ---------------------------------------------------------------------------
// known-gaps-#6 (S152) — cross-file CLIENT module-loading (Approach B, §21.3)
//
// scrml loads every `.client.js` as a CLASSIC (non-module) <script>, so a bare
// ES `import { x } from "./dep.client.js"` SyntaxErrors at parse time and
// poisons the whole script body (zero client code runs). Approach B mirrors the
// already-shipped `_scrml_stdlib` registry: each dependency `.client.js` ends
// with a registration footer `_scrml_modules["<key>"] = { name: emitted, ... }`
// and each importer rewrites `import` to `const { x } = _scrml_modules["<key>"]`.
// The importer + exporter MUST agree on the key — both derive it identically
// from the dependency's ABSOLUTE path via `moduleRegistryKey`.
// ---------------------------------------------------------------------------

/**
 * Derive the stable `_scrml_modules` registry key for a dependency `.scrml`
 * file from its ABSOLUTE source path. The key is a dist-RELATIVE `.client.js`
 * path (POSIX `/` separators), e.g. `"types.client.js"` or
 * `"components/load-card.client.js"`. It is a stable IDENTIFIER, not a URL —
 * it survives the shell-composition `upToRoot` rewrite because the importer +
 * exporter both compute the SAME dist-relative path from absolute paths,
 * regardless of how deeply nested either page sits in the output tree.
 *
 * Open Q #2 (RESOLVED) — path-relative now; a future content-addressed FNV-1a
 * hash-key could unify with A-4's content-addressing (`fnv1a-hash.ts`), but
 * path-relative matches auto-gather's `absSource` resolution and is simplest.
 *
 * Falls back to the basename when `outputBaseDir` is unavailable (test
 * harnesses that bypass the write phase) — both sides degrade identically.
 */
function moduleRegistryKey(absScrmlPath: string, outputBaseDir: string | null | undefined): string {
  if (typeof absScrmlPath !== "string" || absScrmlPath.length === 0) return "";
  let rel: string;
  if (outputBaseDir) {
    rel = relative(outputBaseDir, absScrmlPath);
    // `relative` may emit `..` segments if a dep sits OUTSIDE the base dir;
    // fall back to the basename in that degenerate case so both sides still
    // agree on a clean key (the dist write would also flatten such a file).
    if (rel.startsWith("..")) rel = basename(absScrmlPath);
  } else {
    rel = basename(absScrmlPath);
  }
  // Normalize separators to POSIX and rewrite the `.scrml` suffix to
  // `.client.js` (the artifact the importer loads).
  rel = rel.split(/[\\/]/).join("/");
  return rel.replace(/\.scrml$/, ".client.js");
}

/**
 * Resolve the absolute source path of a local `.scrml` import from the current
 * file's importGraph entry, matching on the raw import specifier. Returns null
 * when no importGraph is threaded (test harnesses) or no matching edge exists —
 * the importer then falls back to a path-relative key derived from the
 * specifier itself (preserving pre-#6 same-dir behavior).
 */
function resolveLocalImportAbsSource(
  filePath: string,
  source: string,
  importGraph: CompileContext["importGraph"],
): string | null {
  if (!importGraph) return null;
  const entry = importGraph.get(filePath);
  if (!entry || !Array.isArray(entry.imports)) return null;
  for (const imp of entry.imports) {
    if ((imp as any).source === source && typeof imp.absSource === "string") {
      return imp.absSource;
    }
  }
  return null;
}

/**
 * Build the exporter registration footer for a dependency `.client.js`.
 *
 * Returns the `_scrml_modules["<key>"] = { publicName: emittedName, ... };`
 * line(s) for THIS file when it is imported by another `.scrml` in the compile
 * unit, or an empty array otherwise. Public names come from `exportRegistry`;
 * emitted (possibly-mangled) names come from `fnNameMap` for fn/function
 * exports, and the un-mangled public name directly for everything else
 * (enums/variant objects/components/consts are emitted under their public name).
 *
 * The footer is emitted AFTER all function/enum/const decls so every referenced
 * binding is already declared. The `post-fn-name-mangle` pass does NOT corrupt
 * it: property KEYS are followed by `:` (outside the mangle lookahead char
 * class) and VALUES are already the final emitted names.
 */
function buildModuleRegistryFooter(
  ctx: CompileContext,
  fnNameMap: Map<string, string>,
  emittedLines: string[],
): string[] {
  const filePath: string = (ctx.fileAST as any)?.filePath;
  const importGraph = ctx.importGraph ?? null;
  const exportRegistry = ctx.exportRegistry ?? null;
  if (!filePath || !importGraph || !exportRegistry) return [];

  // Is THIS file imported by another .scrml in the compile unit? Scan every
  // file's import edges for one whose resolved absSource === this file.
  // `imp.absSource` is always posix (buildImportGraph keys it via
  // resolveModulePath); `filePath` may be native — canonicalize it ONCE
  // instead of per inner-loop iteration.
  const fpKey = toPosix(filePath);
  let isImportedByAnother = false;
  for (const [, entry] of importGraph) {
    if (!entry || !Array.isArray(entry.imports)) continue;
    for (const imp of entry.imports) {
      if (imp.absSource === fpKey) { isImportedByAnother = true; break; }
    }
    if (isImportedByAnother) break;
  }
  // s457 (§21.4) — a module another module RE-EXPORTS from is read through the
  // re-exporter's footer (`helper: _scrml_modules["c.client.js"].w`), so it needs a
  // footer exactly as if it were imported.
  if (!isImportedByAnother) isImportedByAnother = isReExportedByAnother(importGraph, filePath);
  if (!isImportedByAnother) return [];

  const exports = exportRegistry.get(filePath);
  const key = moduleRegistryKey(filePath, ctx.outputBaseDir);

  // Register only exports that have a REAL emitted client-side JS binding.
  // fn/function exports are mangled (bridge via fnNameMap); enums emit a
  // `const <Name> = Object.freeze(...)` variant object; value consts emit a
  // top-level `const`/`let`/`var <name>`. Type-only exports (pure structs) +
  // cross-file COMPONENTS (resolved at markup-mount time, not via a JS value)
  // + ENGINES + channels have NO client-side JS binding — registering them
  // would reference an undeclared identifier and throw at footer eval, poisoning
  // the whole script. We probe the already-emitted lines for a top-level
  // declaration of the export's emitted name; only declared bindings register.
  //
  // The footer is ALWAYS emitted (even when no name registers → `= {}`) for an
  // imported file, so the importer's `const { x } = _scrml_modules[key]` reads
  // an object (yielding `undefined` for markup/type-only names — harmless) and
  // never destructures `undefined` (which WOULD throw).
  const declaredBinding = (emittedName: string): boolean => {
    // Match a top-level declaration of `emittedName`: `function NAME`,
    // `const NAME`, `let NAME`, or `var NAME` (optionally `async function`),
    // allowing leading indentation. `emittedLines` is the pre-join line array,
    // so we test each line independently. Backslashes are doubled so the
    // RegExp source receives literal `\\s` / `\\b` metacharacters (a TS
    // template literal would otherwise collapse `\s` to `s`).
    const reDecl = new RegExp(
      `^\\s*(?:async\\s+)?(?:function|const|let|var)\\s+${escapeRegex(emittedName)}\\b`,
    );
    for (const line of emittedLines) {
      if (reDecl.test(line)) return true;
    }
    return false;
  };

  // s457 (§21.4) — re-exports of other local `.scrml` modules. A re-export binds
  // nothing in THIS module, so it is read from the source module's registry entry,
  // which (dependencies load first) is already populated: `helper:
  // _scrml_modules["c.client.js"].w`. `export *` arrives expanded to names. The pair
  // mirrors a DIRECT import of the source exactly: whatever the source registers (a
  // fn, a const, an enum's variant object) comes through, and a name it does not
  // register (a pure struct type, a component) reads `undefined` — never a throw. A
  // channel is skipped, as in the source's own footer (CHX inlines it at the
  // consumer). A re-exported name never falls through to a same-named local binding
  // below: that local is not what the module exports.
  const reExportPairs: string[] = [];
  const reExported = new Set<string>();
  for (const edge of localReExportEdges(importGraph, filePath)) {
    const srcKey = JSON.stringify(moduleRegistryKey(edge.absSource, ctx.outputBaseDir));
    for (const { exported, imported } of edge.names) {
      reExported.add(exported);
      const b = resolveExportedBinding(importGraph, edge.absSource, imported);
      if (b && b.kind === "channel") continue;
      if (!/^[A-Za-z_$][\w$]*$/.test(imported) || !/^[A-Za-z_$][\w$]*$/.test(exported)) continue;
      reExportPairs.push(`${exported}: _scrml_modules[${srcKey}].${imported}`);
    }
  }

  const pairs: string[] = [];
  if (exports) {
    for (const [publicName, info] of exports) {
      if (reExported.has(publicName)) continue; // registered from its source (above)
      // Channels are inlined at the consumer site by CHX, never registered.
      if ((info as any)?.category === "channel" || (info as any)?.kind === "channel") continue;
      const emitted = fnNameMap.get(publicName) ?? publicName;
      if (!declaredBinding(emitted)) continue; // no client-side JS binding → skip
      pairs.push(`${publicName}: ${emitted}`);
    }
  }
  pairs.push(...reExportPairs, ...enginePortFooterPairs(ctx.fileAST));

  return [
    "// --- cross-file module registry footer (known-gaps-#6, §21.3) ---",
    `_scrml_modules[${JSON.stringify(key)}] = { ${pairs.join(", ")} };`,
    "",
  ];
}

// ===========================================================================
// GH #263 — module-level `export const`/`export let` VALUE bindings reaching
// the CLIENT bundle, gated by a PRECISE, §14.8-confidentiality-safe
// client-reachability analysis (Approach 1 — AST-based).
// ===========================================================================
//
// THE BUG. A cross-file `.scrml` module's exported top-level value `const` was
// DROPPED from that module's `.client.js` entirely — never declared, absent
// from the `_scrml_modules` registry footer — while the exported `fn`s that
// CLOSE OVER it WERE still emitted client-side. The emitted client fn then
// referenced an undeclared binding (`return GREETING;` with no `const
// GREETING`): a silent runtime `ReferenceError`, zero compile errors/warnings,
// passing `node --check`.
//
// WHY. `export const X = …` parses to an `export-decl` node (exportKind:"const")
// with NO companion `const-decl` (unlike `export fn` → function-decl and
// `export type` → type-decl, both of which ARE synthesized). `emitLogicNode`
// has no `export-decl` case (falls to `default: return ""`), so the top-level
// logic walker (emit-reactive-wiring) emits nothing for it. A PLAIN (non-export)
// `const X` emits fine via that same walker — the divergence is purely the
// export-decl shape. Server-side, the symmetric value already ships via
// emit-server's D-5 `emitReferencedModuleConstLines`; the client had none.
//
// WHY THE FIRST ATTEMPT WAS BLOCKED (§14.8 CONFIDENTIALITY LEAK). The blocked
// attempt reused D-5's reachability gate verbatim: a STRING-BLIND regex
// (`isReferenced`) over the ENTIRE assembled client bundle TEXT. That text
// includes compiler boilerplate (the CSRF fetch stub `async function
// _scrml_fetch_with_csrf_retry(path, method, body){…}` — bare `path`/`method`/
// `body` PARAM names), client-fn STRING LITERALS, and COMMENTS. A server-only
// `export const body = "…secret…"` (used only inside a `server fn`, which
// lowers to a fetch STUB that never names it) then matched the boilerplate and
// LEAKED into `.client.js`. Over-emitting into the SERVER bundle is harmless
// dead code; over-emitting into the CLIENT bundle crosses the trust boundary.
//
// THE FIX (this pass) — an AST-PRECISE reachability gate. An `export
// const`/`export let` is client-reachable IFF a CLIENT-EMITTED USER node
// references the identifier as a REAL identifier node. `collectClientReferencedIdents`
// builds that reference set from the ASTs of exactly the code that crosses to
// the client — client fn bodies + client-side top-level reactive wiring (cell
// inits, `on mount` effects, markup interpolations) — via
// `forEachIdentInExprNode`. Because it walks real IdentExpr nodes, a param name
// in a generated fetch stub, a string literal, or a comment can NEVER match by
// construction. Server-fn bodies (they lower to stubs) and `isServerOnlyNode`
// statements (SQL/env/server-meta) are PRUNED, mirroring the emitter's own
// client/server split — so a server-only const's identifier, which appears only
// inside those pruned subtrees, never enters the set.
//
// FAIL-CLOSED throughout: any shape whose client-reachability cannot be computed
// precisely (unparseable initializer, type annotation, multi-declarator,
// destructuring, `export let` reassigned at module scope, unresolvable free
// ident, const cycle) is SKIPPED — leaving the original ReferenceError. A
// correctness bug (under-emission) is strictly less bad than a confidentiality
// leak; under-emission is the safe direction here.

/**
 * Is this `function-decl` node a SERVER-boundary fn (its body lowers to a client
 * fetch STUB, so its identifier references do NOT cross to the client)?
 *
 * Uses BOTH available signals and ORs them (fail-closed toward "server" — a fn
 * we wrongly treat as server merely under-emits a const it closes over):
 *   - the AST `isServer` flag (set by the fn-boundary classifier), and
 *   - the routeMap boundary (the emitter's own source of truth for what lowers
 *     to a stub — covers CPS-split / channel-handler shapes too).
 */
function _fnNodeIsServerBoundary(node: any, filePath: string, routeMap: any): boolean {
  if (node?.isServer === true) return true;
  const start = node?.span?.start;
  if (typeof start === "number" && routeMap?.functions?.get) {
    const route = routeMap.functions.get(`${filePath}::${start}`);
    if (route && route.boundary === "server") return true;
  }
  return false;
}

/**
 * Collect the set of identifier NAMES referenced by CLIENT-EMITTED USER code in
 * this file — the confidentiality-safe reachability seed for GH #263.
 *
 * Walks the file AST and, for every node, collects identifiers from its
 * ExprNode-valued fields via `forEachIdentInExprNode` (which visits ONLY real
 * IdentExpr nodes — never string-literal contents, comments, or member-property
 * keys). Two subtrees are PRUNED so server-confidential values can never enter
 * the set:
 *   - SERVER-boundary `function-decl` bodies (they lower to fetch stubs), and
 *   - `isServerOnlyNode` statements (`?{}` SQL, env reads, server-context meta).
 * `export-decl` candidate nodes are also skipped here — a candidate's own
 * initializer references are resolved separately by the transitive closure, and
 * seeding from them would let a NON-reachable const drag a server-only ident in.
 *
 * NOTE (fail-closed gap): `forEachIdentInExprNode` does not descend into lambda
 * bodies, so an export const referenced ONLY inside a `() => …` lambda in a
 * client fn body is not seen here and will under-emit (ReferenceError, not a
 * leak). Acceptable per the mandate's fail-closed direction.
 */
function collectClientReferencedIdents(ctx: CompileContext): Set<string> {
  const fileAST = ctx.fileAST as any;
  const filePath: string = fileAST?.filePath ?? ctx.filePath ?? "";
  return collectClientReferencedIdentsForAST(fileAST, filePath, ctx.routeMap);
}

/**
 * #358 — the AST-level core of `collectClientReferencedIdents`, decoupled from
 * `CompileContext` so `runCG` can compute the CLIENT-referenced identifier set
 * for EVERY file in the compile unit up front (the cross-file reachability seed
 * for a directly-imported export const). Confidentiality contract is identical
 * to the ctx wrapper: server-boundary fn bodies + `isServerOnlyNode` statements
 * are pruned, so a server-only value's identifier never enters the returned set.
 *
 * `opts.deep` (cross-file seed ONLY — never the same-file #263 gate, which stays
 * byte-identical) additionally:
 *   - descends into `() => …` lambda bodies (`forEachIdentInExprNode` treats a
 *     lambda as a scope boundary and stops — the documented fail-closed gap), and
 *   - parses a `_onMountEffect` bare-expr's RAW multi-statement body string (which
 *     carries NO `exprNode` because `mountBodyExprNode` returns undefined for a
 *     >1-statement body) into per-statement ExprNodes.
 * Both are needed because the IMPORTER commonly reads a directly-imported const
 * inside `on mount { … }`. The extra reach stays within CLIENT code (the prunes
 * run first), so it cannot pull a server-only identifier across.
 *
 * `opts.boundOut` (deep cross-file seed ONLY) is populated with every client-side
 * BINDING name (each loop vars, lambda params, local `let`/`const`/`fn` decls +
 * params). The precompute requires an import read to be UNSHADOWED by any such
 * binding before cross-marking it — closing the scope-blindness leak (a
 * server-only export whose NAME collides with a client loop var / param must NOT
 * be pulled to the client). See the guard comment at the binding-collection site.
 */
export function collectClientReferencedIdentsForAST(
  fileAST: any,
  filePath: string,
  routeMap: any,
  opts?: { deep?: boolean; boundOut?: Set<string> },
): Set<string> {
  const refs = new Set<string>();
  const deep = opts?.deep === true;
  const boundOut = opts?.boundOut ?? null;

  const addName = (n: unknown): void => {
    if (typeof n === "string" && n && !n.startsWith("@")) refs.add(n);
  };

  // #358 — collect every client-side binding name reachable through a binding
  // target field (a bare string loop-var / decl name, a `{name}` param, an array
  // of such, or a nested destructure pattern). Over-collection is SAFE here: an
  // extra name in `boundOut` only ever suppresses a cross-mark (under-emit), which
  // is the tolerated direction; the leak direction is the one we must never take.
  const collectBindingsInto = (x: any, out: Set<string>): void => {
    if (x == null) return;
    if (typeof x === "string") { if (x && !x.startsWith("@")) out.add(x); return; }
    if (Array.isArray(x)) { for (const el of x) collectBindingsInto(el, out); return; }
    if (typeof x === "object") {
      collectBindingsInto(x.name, out);
      for (const k of ["elements", "properties", "props", "value", "values",
                       "argument", "left", "fields", "entries", "items", "params"]) {
        if (x[k] != null && typeof x[k] === "object") collectBindingsInto(x[k], out);
      }
    }
  };

  const collectFromExprNode = (expr: any): void => {
    if (!expr || typeof expr !== "object" || typeof expr.kind !== "string") return;
    try {
      forEachIdentInExprNode(expr, (id: any) => addName(id?.name));
    } catch { /* defensive — a malformed ExprNode never widens the client set */ }
    // #358 (deep) — `forEachIdentInExprNode` stops at lambda scope boundaries, so
    // a const read INSIDE a client-side `() => …` is invisible to it. A generic
    // structural descent over the ExprNode graph picks up every real `ident` node
    // (member `.property` is a plain string, so no property-name false positives),
    // including those inside lambda bodies. Local/param references it also gathers
    // are harmless — they simply never match an export-const candidate name.
    if (deep) collectIdentNamesDeep(expr);
  };

  const collectIdentNamesDeep = (n: any): void => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { for (const x of n) collectIdentNamesDeep(x); return; }
    if (n.kind === "ident") addName(n.name);
    // #358 — a lambda inside client code introduces param bindings; record them so
    // a `() => useX` / `x => …` param named like an import shadows (and thus does
    // NOT cross-mark) that import (the scope-blindness guard, in the ExprNode path).
    if (n.kind === "lambda" && boundOut) collectBindingsInto(n.params, boundOut);
    for (const k of Object.keys(n)) {
      if (k === "span" || k === "kind" || k === "name") continue;
      const v = n[k];
      if (v && typeof v === "object") collectIdentNamesDeep(v);
    }
  };

  // #358 (deep) — parse a raw `on mount {…}` / `on dismount {…}` body string into
  // its per-statement ExprNodes and collect. Iteratively consumes statements the
  // way `mountBodyExprNode` detects them (parse → advance past the parsed span),
  // so a multi-statement body (which carries no `exprNode`) is fully walked. Any
  // parse failure just stops — fail-closed (under-emit), never a leak.
  const collectFromRawBody = (raw: unknown): void => {
    if (typeof raw !== "string" || !raw.trim()) return;
    let rest = raw;
    let guard = 0;
    while (rest.trim() && guard++ < 256) {
      let node: any = null;
      try { node = parseExprToNode(rest, filePath, 0); } catch { return; }
      if (!node || !node.span || typeof node.span.end !== "number" || node.span.end <= 0) {
        // Single-expression body or unparseable remainder — collect what we have.
        if (node) { collectFromExprNode(node); }
        return;
      }
      collectFromExprNode(node);
      rest = rest.slice(node.span.end);
    }
  };

  // ExprNode-valued fields that carry USER identifier references across the
  // codegen AST (mirrors the field lists in reactive-deps.ts / dependency-graph.ts).
  const EXPR_NODE_FIELDS = [
    "exprNode", "initExpr", "condExpr", "testExpr", "headerExpr", "iterExpr",
    "defaultExpr", "subjectExpr", "valueExpr", "targetExpr", "returnExpr",
  ];

  const visit = (node: any): void => {
    if (!node || typeof node !== "object") return;

    if (node.kind === "function-decl") {
      // Server fn → its body lowers to a stub; its refs do NOT cross. Prune.
      if (_fnNodeIsServerBoundary(node, filePath, routeMap)) return;
      // Client fn → walk its body (nested server fns are pruned on recursion).
      if (Array.isArray(node.body)) for (const s of node.body) visit(s);
      return;
    }
    // A candidate export const/let: skip (transitive closure owns its init).
    if (node.kind === "export-decl") return;
    // §52 server-authority cell (`<x server> = …`, a `state-decl` with
    // `isServer === true`): its initializer is resolved SERVER-side (the client
    // only receives a hydration seed, never the init expression), so refs in it
    // do NOT cross to the client bundle. Prune — mirror of the server-fn prune.
    // (isServerOnlyNode MISSES this: it classifies SQL/`?{}`/env/meta inits, not
    // a server-authority cell with a plain-value init. Confirmed via AST dump:
    // `<cfg server> = SECRET` → {kind:"state-decl", isServer:true, initExpr:…}.
    // A CLIENT cell (`isServer` falsy) DOES ship its init and is NOT pruned.)
    if (node.kind === "state-decl" && node.isServer === true) return;
    // Server-only statement (SQL / env / server-context meta): prune subtree.
    if (isServerOnlyNode(node)) return;

    // #358 (deep, boundOut) — SCOPE-BLINDNESS GUARD. `refs` is a flat bag of every
    // identifier NAME in the importer's client code; it cannot tell a read of the
    // IMPORT binding `X` apart from a read of a shadowing client-side binding named
    // `X` (an `<each ... as X>` loop var, a lambda param, a local). Marking a
    // server-only export cross-reachable off such a shadow would EMIT its value to
    // the client = a §14.8 confidentiality LEAK (strictly worse than the #263
    // under-emit this pass fixes). So we ALSO collect every client-side BINDING
    // name; the precompute then requires `refs.has(local) && !bound.has(local)` —
    // if the importer binds that name anywhere in client code, we conservatively
    // do NOT cross-mark it (fail toward under-emit; a leak is never acceptable,
    // an under-emit is). The prunes above run first, so a SERVER-side binding is
    // never collected (it cannot shadow a client import read anyway).
    if (boundOut) {
      if (node.kind === "each-block") { collectBindingsInto(node.asName, boundOut); collectBindingsInto(node.asNames, boundOut); }
      else if (node.kind === "for-stmt") { collectBindingsInto(node.variable, boundOut); }
      else if (node.kind === "let-decl" || node.kind === "const-decl" ||
               node.kind === "tilde-decl" || node.kind === "lin-decl") { collectBindingsInto(node.name, boundOut); }
      else if (node.kind === "function-decl") { collectBindingsInto(node.name, boundOut); collectBindingsInto(node.params, boundOut); }
    }

    for (const f of EXPR_NODE_FIELDS) collectFromExprNode(node[f]);

    // #358 (deep) — a multi-statement `on mount`/`on dismount` effect keeps only a
    // raw `expr` STRING (no usable `exprNode`); parse + collect it so a const the
    // importer reads inside `on mount { … }` is seen.
    if (deep && node.kind === "bare-expr" && node._onMountEffect === true &&
        !node.exprNode && typeof node.expr === "string") {
      collectFromRawBody(node.expr);
    }

    // Markup attribute values (onclick=/if=/bind:/props) carry ExprNodes too.
    if (Array.isArray(node.attrs)) {
      for (const attr of node.attrs) {
        if (!attr || typeof attr !== "object") continue;
        for (const f of EXPR_NODE_FIELDS) collectFromExprNode(attr[f]);
      }
    }

    // Recurse into every array-valued child (body / children / consequent / …).
    for (const key of Object.keys(node)) {
      const val = node[key];
      if (Array.isArray(val)) {
        for (const child of val) {
          if (child && typeof child === "object" && typeof child.kind === "string") visit(child);
        }
      }
    }
  };

  for (const node of getNodes(fileAST)) visit(node);
  return refs;
}

/**
 * Collect the NAMES that are REASSIGNED at module (logic) top level — a
 * `tilde-decl` or bare-expr `NAME = …` whose target is a bare identifier. Used
 * to fail-closed on the `export let counter = 0` + top-level `counter = 5`
 * collision: emit-reactive-wiring lowers the reassignment to its OWN
 * `const counter = 5`, so ALSO emitting `let counter = 0` here would
 * double-declare (SyntaxError). A reassigned `export let` is SKIPPED instead.
 */
function collectTopLevelReassignedNames(fileAST: any): Set<string> {
  const names = new Set<string>();
  const walkLogic = (nodeList: any[]): void => {
    for (const node of (Array.isArray(nodeList) ? nodeList : [])) {
      if (!node || typeof node !== "object") continue;
      if (node.kind === "logic" && Array.isArray(node.body)) {
        for (const stmt of node.body) {
          if (!stmt || typeof stmt !== "object") continue;
          // `counter = 5` parses to a tilde-decl {name, init} at logic scope.
          if (stmt.kind === "tilde-decl" && typeof stmt.name === "string") names.add(stmt.name);
          // Or a bare-expr assignment `counter = 5` (target a bare ident).
          if (stmt.kind === "bare-expr" && stmt.exprNode && stmt.exprNode.kind === "assign") {
            const t = stmt.exprNode.target;
            if (t && t.kind === "ident" && typeof t.name === "string" && !t.name.startsWith("@")) {
              names.add(t.name);
            }
          }
        }
      }
      if (Array.isArray(node.children)) walkLogic(node.children);
    }
  };
  walkLogic(getNodes(fileAST));
  return names;
}

/**
 * Strip the `export <kind> <name>` prefix from an export-decl's raw text,
 * returning the initializer source — or `null` (fail-closed skip) for any shape
 * this pass will not safely emit:
 *   - a `: Type` annotation (the tokenized `raw` spaces `=>`/`->` into `= >` /
 *     `- >`, so an annotated initializer cannot be split from the annotation
 *     reliably — SKIP; the const stays undeclared, a correctness gap, never a
 *     leak or invalid JS),
 *   - a multi-declarator (`export const A = 1, B = 2`): the parser truncates
 *     `raw` to `export const A = 1 ,` (a trailing top-level comma) — detected
 *     and SKIPPED so we never emit `const A = 1 ,;`,
 *   - an initializer that does not round-trip through the expression parser.
 * (Destructuring `export const {a,b} = …` never reaches here — the parser gives
 * it `exportedName:null`, so the candidate collector rejects it upstream.)
 */
function stripExportDeclInit(raw: unknown, kind: string, name: string): string | null {
  if (typeof raw !== "string") return null;
  const m = raw.match(new RegExp(`^\\s*export\\s+${kind}\\s+${escapeRegex(name)}\\s*`));
  if (!m) return null;
  const rest = raw.slice(m[0].length);
  // Type-annotated → fail-closed skip (annotation/init split is unsafe on the
  // tokenized raw; the mandate accepts type-annotated consts left undeclared).
  if (rest.startsWith(":")) return null;
  // Must be a simple `= <init>` (a single `=`, not `==`).
  if (!rest.startsWith("=") || rest.startsWith("==")) return null;
  const init = rest.slice(1).trim();
  if (!init) return null;
  // Multi-declarator truncation leaves a dangling top-level comma → SKIP.
  if (init.endsWith(",")) return null;
  if (splitTopLevelCommas(init).length !== 1) return null;
  return init;
}

/**
 * GH #263 — emit module-level `export const`/`export let` VALUE bindings into
 * the CLIENT bundle when — and ONLY when — the confidentiality-safe AST
 * reachability gate (`collectClientReferencedIdents`) proves a client-emitted
 * USER node closes over the identifier. See the block comment above for the
 * full rationale and the §14.8 leak this replaces.
 *
 * @param emittedLines — the client body assembled so far (fn bodies, enums,
 *   engine substrate). Used ONLY to avoid double-declaring a name already bound
 *   in the emitted JS — NOT as a reachability signal (that would reintroduce the
 *   string-blind leak). Reachability comes exclusively from the AST gate.
 */
function emitReferencedModuleExportConstLines(
  ctx: CompileContext,
  emittedLines: string[],
): string[] {
  const fileAST = ctx.fileAST as any;
  const filePath: string = fileAST?.filePath ?? ctx.filePath ?? "";

  // ---- 1. Collect `export const`/`export let` VALUE candidates. -----------
  interface Cand {
    kind: "const" | "let";
    name: string;
    init: string;
    initExpr: any;
    freeIdents: Set<string>;
    valid: boolean;
  }
  const byName = new Map<string, Cand>();
  const walk = (nodeList: any[]): void => {
    for (const node of (Array.isArray(nodeList) ? nodeList : [])) {
      if (!node || typeof node !== "object") continue;
      if (node.kind === "logic" && Array.isArray(node.body)) {
        for (const stmt of node.body) {
          if (
            stmt && typeof stmt === "object" &&
            stmt.kind === "export-decl" &&
            (stmt.exportKind === "const" || stmt.exportKind === "let") &&
            typeof stmt.exportedName === "string" && stmt.exportedName &&
            !byName.has(stmt.exportedName) // first declaration wins (source order)
          ) {
            const kind = stmt.exportKind as "const" | "let";
            const name = stmt.exportedName as string;
            // g-263 — a type-ANNOTATED value export carries a build-time clean init
            // (`valueInit`, split from its `: TYPE` annotation by the same
            // bracket-aware collectTypeAnnotation the regular const-decl uses). Its
            // `raw` cannot be regex-split (arrow/union annotations truncate raw, and
            // a `:`-annotation fails `stripExportDeclInit` closed). Prefer the AST
            // field; fall back to the raw-strip for the unannotated legacy shape
            // (byte-identical). A server-only-init annotated const has no `valueInit`
            // and a raw with no `=`, so it stays absent (leak-safe, under-emit).
            const init = (typeof (stmt as any).valueInit === "string")
              ? (stmt as any).valueInit as string
              : stripExportDeclInit(stmt.raw, kind, name);
            let valid = init != null;
            let initExpr: any = null;
            const freeIdents = new Set<string>();
            if (valid && init != null) {
              const initTrim = init.trim();
              // Markup-component / `?{}`-init consts are not runtime VALUES.
              if (initTrim.startsWith("<") || initTrim.includes("?{")) valid = false;
              // Server-only init (SQL / env) — reuse the D-5 predicate on a
              // synthesized const-decl so `export const rows = ?{…}` is skipped.
              if (valid && isServerOnlyNode({ kind: "const-decl", init })) valid = false;
              if (valid) {
                try { initExpr = parseExprToNode(init, filePath, (stmt.span?.start as number) ?? 0); }
                catch { valid = false; }
                if (!initExpr) valid = false;
              }
              if (valid && initExpr) {
                forEachIdentInExprNode(initExpr, (id: any) => {
                  const n: string = typeof id?.name === "string" ? id.name : "";
                  if (!n) return;
                  if (n.startsWith("@")) { valid = false; return; } // reactive cell — not module scope
                  freeIdents.add(n);
                });
              }
            }
            byName.set(name, { kind, name, init: init ?? "", initExpr, freeIdents, valid });
          }
        }
      }
      if (Array.isArray(node.children)) walk(node.children);
    }
  };
  walk(getNodes(fileAST));
  if (byName.size === 0) return [];

  // ---- 2. Fail-closed filters + the client-reachability seed. -------------
  const reassigned = collectTopLevelReassignedNames(fileAST);
  const isDeclared = (name: string): boolean => {
    const re = new RegExp(
      `^\\s*(?:export\\s+)?(?:async\\s+)?(?:function\\*?|const|let|var)\\s+${escapeRegex(name)}\\b`,
    );
    for (const line of emittedLines) if (re.test(line)) return true;
    return false;
  };
  // Host globals a module-value initializer may legitimately reach for. Anything
  // not here (and not another emitted export const) makes the candidate
  // unresolvable → skipped (the fail-closed direction). Mirror of D-5.
  const HOST_GLOBALS = new Set<string>([
    "Math", "JSON", "Date", "Object", "Array", "String", "Number", "Boolean",
    "RegExp", "Map", "Set", "BigInt", "Symbol", "Infinity", "NaN", "globalThis",
    "undefined", "null", "true", "false",
  ]);

  // The confidentiality-safe reachability seed: identifiers referenced by
  // CLIENT-EMITTED USER code (client fn bodies + client top-level reactive
  // wiring). A server-only const's name is never in here (see the function doc).
  const clientRefs = collectClientReferencedIdents(ctx);

  // #358 — CROSS-FILE reachability seed. The same value const may be read NOT by
  // a fn in THIS module, but by another compilation unit that imports it directly
  // (`import { X } from './this.scrml'` + a client read of `X`). Such a `X` is
  // absent from THIS file's `clientRefs` (nothing in-file references it), so the
  // per-file gate under-emitted it — the const never reached this module's
  // `.client.js` nor its `_scrml_modules` footer, and the importer read a free
  // variable → ReferenceError. `runCG` precomputes, per module, the set of its
  // export names that some OTHER file READS in its CLIENT code (via the identical
  // `collectClientReferencedIdentsForAST` prune — a server-only import never
  // enters the set), and threads it as `crossFileClientReads`. Union it into the
  // seed so a directly-imported+client-read const is client-reachable, WITHOUT
  // widening to server-only consts (under-emit direction preserved, §14.8).
  const crossFileReads =
    ctx.crossFileClientReads?.get(toPosix(filePath)) ?? null;

  // ---- 3. Transitive reachability closure. --------------------------------
  // Seed with candidates the client body DIRECTLY references, then close over
  // intra-candidate initializer refs: a reachable const whose init reads another
  // export const makes THAT one reachable too (its value already flows into a
  // client-visible binding, so it is no less confidential).
  const emittable = (c: Cand): boolean =>
    c.valid && !isDeclared(c.name) && !(c.kind === "let" && reassigned.has(c.name));
  const reachable = new Set<string>();
  const queue: string[] = [];
  for (const [name, cand] of byName) {
    if (emittable(cand) && (clientRefs.has(name) || crossFileReads?.has(name))) {
      reachable.add(name);
      queue.push(name);
    }
  }
  while (queue.length > 0) {
    const cand = byName.get(queue.shift()!)!;
    for (const dep of cand.freeIdents) {
      const depCand = byName.get(dep);
      if (depCand && emittable(depCand) && !reachable.has(dep)) { reachable.add(dep); queue.push(dep); }
    }
  }
  if (reachable.size === 0) return [];

  // ---- 4. Fixpoint emission in dependency (topological) order. ------------
  // Repeatedly emit any reachable candidate whose free identifiers are ALL
  // satisfied (a host global, already declared in the emitted body, or an
  // already-emitted export const). Any reachable candidate still unemittable
  // after fixpoint (an unresolvable free ident or a const cycle) is SKIPPED
  // fail-closed — never a declaration that crashes at module load.
  const available = new Set<string>();
  const emittedNames = new Set<string>();
  const emitted: string[] = [];
  let progress = true;
  while (progress) {
    progress = false;
    for (const [name, cand] of byName) {
      if (!reachable.has(name) || emittedNames.has(name)) continue;
      let satisfied = true;
      for (const dep of cand.freeIdents) {
        if (dep === name) continue; // self-reference (recursive closure) — in scope by call time
        if (HOST_GLOBALS.has(dep) || isDeclared(dep) || available.has(dep)) continue;
        satisfied = false;
        break;
      }
      if (!satisfied) continue;
      const code = emitLogicNode(
        { kind: cand.kind === "const" ? "const-decl" : "let-decl", name, init: cand.init, initExpr: cand.initExpr },
        { boundary: "client", insideFunctionBody: false, declaredNames: new Set<string>(available) },
      );
      emittedNames.add(name);
      progress = true;
      if (!code) continue;
      emitted.push(code);
      available.add(name);
    }
  }
  if (emitted.length === 0) return [];
  const out: string[] = [""];
  out.push("// --- module-level export values the client bundle closes over (GH #263) ---");
  for (const l of emitted) out.push(l);
  return out;
}

// ---------------------------------------------------------------------------
// hasRuntimeMetaBlocks — detect ^{} blocks with capturedScope (§22.5)
// ---------------------------------------------------------------------------

/**
 * Walk the AST and return true if any meta node has a capturedScope set,
 * indicating it is a runtime meta block that requires the decode table.
 */
function hasRuntimeMetaBlocks(fileAST: any): boolean {
  const nodes: any[] = fileAST?.ast?.nodes ?? fileAST?.nodes ?? [];
  function visit(nodeList: any[]): boolean {
    for (const node of nodeList) {
      if (!node) continue;
      if (isMetaKind(node.kind) && node.capturedScope) return true;
      if (node.kind === "logic" && Array.isArray(node.body)) {
        if (visit(node.body)) return true;
      }
      if (Array.isArray(node.children)) {
        if (visit(node.children)) return true;
      }
    }
    return false;
  }
  return visit(nodes);
}

// ---------------------------------------------------------------------------
// detectRuntimeChunks — walk the AST and register needed runtime chunks.
//
// Populates ctx.usedRuntimeChunks based on what the compiled file uses.
// 'core', 'scope', and 'errors' are always included (pre-populated in
// makeCompileContext). This function adds conditionally-needed chunks.
//
// Detection is conservative: when in doubt, include the chunk. A false
// positive (chunk included but not used) adds a few KB. A false negative
// (chunk omitted but needed) causes a runtime crash.
//
// Chunk → triggering AST node kinds / features:
//   derived       state-decl with shape:"derived" + structuralForm:false
//                 (formerly reactive-derived-decl; folded in Phase A1a Step 11.5)
//   lift          lift-expr, or markup children containing lift bodies
//   timers        markup tag "timer", "poll", or "timeout"
//   animation     markup tag with animationFrame body, or direct animationFrame call
//   reconciliation for-stmt with @reactive iterable
//   utilities     reactive-nested-assign, debounce-call, throttle-call,
//                 upload-call, reactive-explicit-set, bare navigate call,
//                 state-decl with reactivity (debounced= / throttled= per §6.13).
//   meta          meta node
//   input         markup tag "keyboard", "mouse", or "gamepad"
//   deep_reactive state-decl (uses _scrml_deep_reactive), when-effect, bind: directives,
//                 CSS variable bridge with reactive refs, bind-props wiring,
//                 markup tag "request" (request-state object is deep-reactive-wrapped)
//   equality      match-stmt with enum arms, == / != binary ops (uses _scrml_structural_eq)
// ---------------------------------------------------------------------------

/**
 * Detect which runtime chunks are needed for the given fileAST and add them
 * to ctx.usedRuntimeChunks.
 *
 * Called before assembling the runtime in generateClientJs().
 */
function detectRuntimeChunks(fileAST: any, ctx: CompileContext): void {
  const chunks = ctx.usedRuntimeChunks;
  const allNodes: any[] = fileAST?.ast?.nodes ?? fileAST?.nodes ?? [];

  // server-keyword-eliminate-2026-06-10 (D1): resolve a function-decl node's
  // INFERRED server boundary from route-inference (§12), so the `wire`-chunk
  // gate (case "function-decl" below) lights up for a keyless-but-escalating
  // server fn — not just one carrying the deprecated `server` KEYWORD. Mirrors
  // route-inference's `makeFunctionNodeId` (`${filePath}::${fnNode.span.start}`)
  // and the canonical TS resolver (type-system.ts `functionBoundary`). The
  // keyword (`node.isServer`) is kept as a defensive OR-fallback for any node
  // RI did not classify (synthetic AST / no-RI call path / older FileAST shape).
  const __riFns: Map<string, { boundary?: string }> | undefined =
    ctx.routeMap?.functions;
  const __chunkFilePath: string = ctx.filePath ?? fileAST?.filePath ?? "";
  function functionDeclIsServerBoundary(node: any): boolean {
    if (node?.isServer === true) return true;
    if (!__riFns) return false;
    const start = node?.span?.start;
    if (typeof start !== "number") return false;
    const entry = __riFns.get(`${__chunkFilePath}::${start}`);
    return entry?.boundary === "server";
  }

  // PGO Phase 3 follow-up C2 (S108) — fused TAB-time presence flags for the
  // markup-tag + for-stmt chunk-gate surfaces. The walker
  // `detectMarkupForStmtChunkPresence` (ast-builder.js) runs once at TAB time
  // and caches { hasChunkedMarkupTag, hasForStmt } on the FileAST. Reading the
  // flags here is O(1) — no descent, no walk. Sibling Option-2 pattern to
  // hasResetExpr (S102) + hasEqualityExpr (S106).
  //
  // **hasForStmt gate (`buildFunctionBodyRegistry` skip):** the function-body
  // registry exists ONLY to support the for-stmt iter-reactivity transitive
  // probe (`iterableHasReactiveRefs` at the `case "for-stmt"` site below).
  // When the file has NO for-stmt nodes, the registry is never consulted, so
  // building it is pure waste. The S96 Issue C precedent (function-call
  // transitive reactive deps) still applies for files that DO have for-stmts —
  // we build the registry conditionally instead of unconditionally.
  //
  // **hasChunkedMarkupTag gate (in-walk markup tag-test skip):** when the
  // file has NO markup tag in {timer/poll/timeout/keyboard/mouse/gamepad},
  // the in-walk `case "markup"` tag-test block can be elided. The recursion
  // into markup children still fires (other kinds may live inside markup).
  //
  // When either flag is `undefined` (synthetic AST / legacy caller / older
  // FileAST shape), the in-walk probe and registry build both fall back to
  // pre-fix behaviour (full work). This preserves correctness for any caller
  // that doesn't go through the canonical `buildAST` path.
  const __hasChunkedMarkupTagFlag = fileAST?.ast?.hasChunkedMarkupTag ?? fileAST?.hasChunkedMarkupTag;
  const __hasForStmtFlag = fileAST?.ast?.hasForStmt ?? fileAST?.hasForStmt;
  const __chunkedMarkupTagDefinitivelyAbsent = __hasChunkedMarkupTagFlag === false;
  const __forStmtDefinitivelyAbsent = __hasForStmtFlag === false;

  // S96 Issue C — build the function-body registry once so the for-stmt
  // chunk-gate (case "for-stmt" below) can detect transitive reactive
  // dependencies through function-call iterables (`fn()` where fn body
  // reads `@state`). Without this, the gate misses Cases 3 + transitive
  // from the Option A table — see iterableHasReactiveRefs docstring.
  // Mirror of the registry build at emit-reactive-wiring.ts:286.
  //
  // PGO P3 follow-up C2 (S108) — skip the registry build when the TAB-time
  // walker proved no for-stmt exists in the file. The registry is consumed
  // only by `iterableHasReactiveRefs` at the `case "for-stmt"` site below,
  // which never fires if no for-stmt exists. Skipping avoids a full AST
  // collectFunctions walk for pure-logic / no-loop files.
  const fnRegistry = __forStmtDefinitivelyAbsent
    ? null
    : buildFunctionBodyRegistry(
        fileAST?.ast ?? fileAST ?? {},
      );

  // PGO P3.B follow-up (Option 2, S102) — O(1) reset-expr chunk gate.
  //
  // Pre-fix: the per-node ExprNode probe at line ~365 below scanned every
  // ExprNode subtree looking for `reset-expr` nodes (alongside `==`/`!=`).
  // Per the P3.B agent's instrumentation, the reset-side sub-probe was the
  // largest residual sub-component of detect-runtime-chunks cost — ~123ms
  // on trucking-dispatch after P3.B's fused-probe + structural-skip work.
  //
  // Post-fix: `ast-builder.js → detectResetExprPresence` walks the AST
  // exactly once at TAB time and caches the boolean on `FileAST.hasResetExpr`.
  // Reading the flag here is O(1) — no descent, no walk. Once `chunks.has(
  // "reset")` is true the in-walk probe's `needReset && !chunks.has("reset")`
  // condition (line ~374) becomes false on every node, so the reset-side
  // scanning is fully short-circuited inside `probeExprForEqualityAndReset`.
  //
  // **Correctness — chunk-set identity:** the `reset` chunk is included iff
  // the file has at least one `reset-expr` node (or one of the other gates
  // below: state-decl `defaultExpr`, validators, etc.). The previous walk's
  // ExprNode-side rule was "fire `chunks.add('reset')` once a reset-expr
  // is seen". `hasResetExpr` from TAB encodes exactly that predicate, so
  // chunk-set inclusion is byte-identical to pre-fix. Other gates (kind-
  // based: state-decl, function-decl, etc.) are unchanged and still fire
  // independently in the kind-switch below.
  // Capture the AST-cached flag once. When `hasResetExpr === true`, we pre-
  // activate the `reset` chunk so the in-walk probe at line ~395 sees
  // `chunks.has("reset") === true` and short-circuits reset-side scanning
  // immediately. When `hasResetExpr === false`, the boolean is used directly
  // to gate `needReset` in the in-walk probe — the AST is guaranteed to
  // contain no `reset-expr` node, so the probe doesn't need to look.
  // When the field is missing entirely (legacy callers / synthetic ASTs),
  // we fall back to the pre-fix behaviour (probe scans both sides).
  const __hasResetExprFlag = fileAST?.ast?.hasResetExpr ?? fileAST?.hasResetExpr;
  if (__hasResetExprFlag === true) {
    chunks.add("reset");
  }
  // `false` when the AST builder cached a definitive negative; `undefined`
  // when the field was not produced (synthetic AST / legacy caller). The
  // in-walk probe at line ~395 reads this to skip reset-side scanning.
  const __resetExprDefinitivelyAbsent = __hasResetExprFlag === false;

  // PGO Phase 3 follow-up C1 (S106) — sibling Option-2 pattern to hasResetExpr
  // above. The TAB-time walker `detectEqualityExprPresence` (ast-builder.js)
  // caches the boolean on `FileAST.hasEqualityExpr`. Reading it here is O(1)
  // — no descent, no walk. When `true`, pre-activate the `equality` chunk so
  // the in-walk probe (line ~415 below) sees `chunks.has("equality") === true`
  // and short-circuits equality-side scanning. When `false`, the boolean
  // gates `needEquality` in the in-walk probe — the AST is guaranteed to
  // contain no binary `==` or `!=` operator, so the probe doesn't need to
  // look. When the field is missing entirely (synthetic AST / legacy caller),
  // fall back to the pre-fix behaviour (probe scans equality side).
  // Correctness — chunk-set identity: the `equality` chunk is included iff
  // the file has at least one `==` / `!=` binary op (or one of the other
  // gates: match-stmt with enum arms). hasEqualityExpr from TAB encodes
  // exactly the ExprNode-side predicate, so chunk-set inclusion is byte-
  // identical to pre-fix. Other gates (kind-based: match-stmt enum arms in
  // the kind-switch below) are unchanged and still fire independently.
  const __hasEqualityExprFlag = fileAST?.ast?.hasEqualityExpr ?? fileAST?.hasEqualityExpr;
  if (__hasEqualityExprFlag === true) {
    chunks.add("equality");
  }
  const __equalityExprDefinitivelyAbsent = __hasEqualityExprFlag === false;

  // §59 (D4) — `map` chunk gate. Light up the `'map'` runtime chunk (which
  // carries `_scrml_fnv1a` + `_scrml_value_canonical` + all `_scrml_map_*`
  // helpers) whenever this file USES a value-native map — a declared `[KeyT:
  // ValT]` cell, a `map-lit` literal anywhere, a bracket-read/method/`.size` on
  // a map cell (all of which require a declared map cell → covered by
  // `collectMapVarNames` inside `fileHasMapUsage`). WITHOUT this gate the
  // helpers are tree-shaken out of the assembled runtime and the first
  // `_scrml_map_get` throws `ReferenceError` (SURVEY-SYNTHESIS D4 R2 — the #1
  // integration risk). Conservative: a false positive costs a few KB; a false
  // negative crashes at runtime.
  if (fileHasMapUsage(fileAST?.ast ?? fileAST ?? {})) {
    chunks.add("map");
  }

  // §59.12 (D4) — `stdlib-data` chunk gate for SET ALGEBRA. A set's `.union` /
  // `.intersect` / `.difference` DELEGATE to the shipped `scrml:data`
  // value-canonical algebra (`_scrml_stdlib.data.union/intersection/difference`),
  // so the chunk that populates `_scrml_stdlib.data` must ship even though the
  // author never wrote a `scrml:data` import (the normal activation path above,
  // line ~524). Precise: only a file that actually calls a set-algebra method
  // lights it up — a set that only uses `.add`/`.has`/`.size`/`.elements` rides
  // the `map` chunk alone (minimal-runtime discipline). The post-emit stdlib
  // prune (line ~1859) leaves this chunk intact: it only strips chunks reached
  // via a lowered `const { … } = _scrml_stdlib.data;` read line, which a set
  // build never emits (the set methods emit a direct `_scrml_stdlib.data.<fn>`).
  {
    const { collectSetVarNames, collectAllLocalMapSetNames, fileHasSetAlgebraUsage } = require("./reactive-deps.ts");
    const astForSet = fileAST?.ast ?? fileAST ?? {};
    const setVarNamesForChunk: Set<string> = collectSetVarNames(astForSet);
    // ss52 — a NON-REACTIVE LOCAL set's `.union`/`.intersect`/`.difference` ALSO
    // delegates to `_scrml_stdlib.data.*`, so its file-wide local-set names must
    // light the `stdlib-data` chunk too (else `_scrml_stdlib.data.union` is
    // undefined at runtime). Conservative file-wide union — over-inclusion = KB.
    const localSetForChunk: Set<string> = collectAllLocalMapSetNames(astForSet).set;
    if ((setVarNamesForChunk.size > 0 || localSetForChunk.size > 0) &&
        fileHasSetAlgebraUsage(astForSet, setVarNamesForChunk, localSetForChunk)) {
      chunks.add("stdlib-data");
    }
  }

  // A-4.3 + A-4.5 — `prefetch` chunk lights up when the Stage 7.6 RS has
  // produced EITHER:
  //   (i)  at least one non-empty tier-1 ChunkContents (A-4.3 — idle prefetch
  //        via `_scrml_prefetch_tier1`); OR
  //   (ii) at least one non-empty tier-N (N>=3) ChunkContents (A-4.5 — on-
  //        demand dispatch via `_scrml_fetch_chunk`).
  // for an entry point in THIS file. The initial-chunk IIFE emits a tail
  // `_scrml_prefetch_tier1` call when tier-1 admission is non-empty; the
  // tier-N case is structurally scaffolded (RS emits empty tier-N in v0.3
  // per OQ-A2-B Option a — no call site emitted by codegen) but the chunk
  // activation gate accepts it so that when RS extends to N>=3 in v0.4+,
  // `_scrml_fetch_chunk` automatically lands in the emitted runtime
  // without requiring a touch to emit-client.ts.
  //
  // Tree-shake floor (§40.9.9 worked example): every (EP, role) has EMPTY
  // tier-1 AND tier-N admission for the worked-example fixture. The scan
  // here returns false and the prefetch chunk does NOT land in the per-
  // file `.client.js`'s runtime slice. (The shared `scrml-runtime.js`
  // path is full-runtime by design — `runtimeJs = SCRML_RUNTIME` in
  // `index.ts` — and is governed by `embedRuntime: false`. Embed mode
  // uses the per-file `usedRuntimeChunks` and IS subject to the tree-
  // shake.)
  function chunkContentsNonEmpty(c: any): boolean {
    return !!c && (
      c.componentNodeIds.size > 0 ||
      c.reactiveCellNodeIds.size > 0 ||
      c.serverFnNodeIds.size > 0 ||
      c.vendorUnitNames.size > 0
    );
  }
  const reach = ctx.reachabilityRecord;
  // S461 — every chunk this block (and the hasPrefetchableLinks gate below) activates is
  // referenced ONLY from per-route splitter output (`_scrml_chunk_mount(` /
  // `_scrml_vendor_require(` / `_scrml_prefetch_tier1(` / `_scrml_prefetch_tier2(`,
  // route-splitter.ts). The reachability record is populated on every compile, but the
  // splitter runs only under `emitPerRoute` — so without this gate a default build shipped
  // a 'mount' chunk on nearly every page (and 'prefetch' on every page with an internal
  // link) that nothing called. The admission scan itself is unchanged.
  if (ctx.emitPerRoute && reach && reach.closures && ctx.filePath) {
    // A-4.7 — `mount` + `vendor-ref` activation. The two chunk-side
    // record-keeping helpers (`_scrml_chunk_mount`, `_scrml_vendor_require`)
    // are referenced from atom-emitter output baked into the per-(EP,
    // role, tier) chunk file. Activate `mount` when ANY chunk in the
    // file's reachability record admits a non-empty markup-node set;
    // activate `vendor-ref` similarly for vendor units. Both gates
    // examine ALL three tiers (initial, tier-1, tier-N) because the
    // atom-emitter is shared across tiers — any tier admitting content
    // produces the call sites.
    function chunkHasComponents(c: any): boolean {
      return !!c && c.componentNodeIds && c.componentNodeIds.size > 0;
    }
    function chunkHasVendorUnits(c: any): boolean {
      return !!c && c.vendorUnitNames && c.vendorUnitNames.size > 0;
    }
    for (const [epId, rps] of reach.closures) {
      // EpId encodes the source file path as a prefix (either
      // `<filePath>::#program` or `<filePath>#page@<routePath>`).
      // We accept either separator to match the dual EpId shapes
      // produced by reachability/entry-points.ts.
      const idStr = String(epId);
      const fileMatches =
        idStr.startsWith(ctx.filePath + "::") ||
        idStr.startsWith(ctx.filePath + "#");
      if (!fileMatches) continue;
      for (const [, plan] of rps.byRole) {
        if (chunkContentsNonEmpty(plan.prefetchTier1)) {
          chunks.add("prefetch");
        }
        // A-4.5 — tier-N admission also lights up the prefetch chunk so
        // `_scrml_fetch_chunk` is present in the emitted runtime when
        // any deep-traversal chunk exists. In v0.3 this branch never
        // fires (RS always emits prefetchTierN: []).
        const tierN = plan.prefetchTierN;
        if (Array.isArray(tierN) && tierN.some(chunkContentsNonEmpty)) {
          chunks.add("prefetch");
        }
        // A-4.7 — mount activation: any tier with admitted markup
        // components produces atom-emitter `_scrml_chunk_mount(...)`
        // calls in the chunk file.
        if (
          chunkHasComponents(plan.initialChunk) ||
          chunkHasComponents(plan.prefetchTier1) ||
          chunkHasComponents(plan.prefetchTier2) ||
          (Array.isArray(tierN) && tierN.some(chunkHasComponents))
        ) {
          chunks.add("mount");
        }
        // A-4.7 — vendor-ref activation: any tier with admitted vendor
        // units produces atom-emitter `_scrml_vendor_require(...)`
        // calls in the chunk file.
        if (
          chunkHasVendorUnits(plan.initialChunk) ||
          chunkHasVendorUnits(plan.prefetchTier1) ||
          chunkHasVendorUnits(plan.prefetchTier2) ||
          (Array.isArray(tierN) && tierN.some(chunkHasVendorUnits))
        ) {
          chunks.add("vendor-ref");
        }
      }
    }
  }

  // A-4.4 — `prefetch` chunk also lights up when this file's HTML
  // emission produced at least one internal `<a data-scrml-prefetch>`
  // attribute (i.e. the hover-handler attachment block was emitted
  // into the initial chunk and the runtime `_scrml_prefetch_tier2`
  // call target needs to ship). `emit-html.ts` flips the flag during
  // the markup walk; we read it here to gate the runtime inclusion.
  //
  // The same `prefetch` chunk also covers `_scrml_prefetch_tier1`
  // (A-4.3) — single marker, both runtime functions in the same chunk
  // range; see `runtime-chunks.ts:CHUNK_MARKERS.prefetch`.
  if (ctx.emitPerRoute && ctx.hasPrefetchableLinks) {
    chunks.add("prefetch");
  }

  // §20.8.3 link-boost (i27) — a <program> shell with an <outlet> emits the
  // delegated `_scrml_link_ensure_click()` boot call (emit-reactive-wiring
  // Step 8), which references the click-handler + `_scrml_navigate_soft` engine
  // in the 'utilities' chunk. Pull that chunk in on the SAME fileHasOutlet gate
  // so link-boost ships even when the shell has no explicit `navigate()` call
  // (the links themselves are the nav trigger — an outlet-only shell would
  // otherwise ReferenceError on `_scrml_link_ensure_click`).
  if (fileHasOutlet(fileAST)) {
    chunks.add("utilities");
  }

  // Stdlib registry chunks (Bug 18 fix, S95) — light up `stdlib-<name>`
  // when this file imports from `scrml:<name>`. The chunk populates
  // `_scrml_stdlib.<name>` so the import-rewrite emitted below resolves
  // at runtime. Browsers cannot resolve bare `scrml:NAME` specifiers;
  // emitting the bare import statement is a SyntaxError in classic-
  // script context.
  const allImportsForStdlib: any[] = fileAST?.ast?.imports ?? fileAST?.imports ?? [];
  for (const stmt of allImportsForStdlib) {
    if ((stmt.kind === "import-decl" || stmt.kind === "use-decl") && typeof stmt.source === "string") {
      if (stmt.source.startsWith("scrml:")) {
        const name = stmt.source.slice("scrml:".length);
        const chunkName = `stdlib-${name}`;
        // Only register chunks the runtime actually carries. Unknown
        // names fall through; the import is dropped at emit time below
        // and use sites produce a clear runtime error.
        if (RUNTIME_CHUNK_ORDER.includes(chunkName as any)) {
          chunks.add(chunkName);
        }
      }
    }
  }

  // known-gaps-#6 (S152) — `modules` chunk (the §21.3 _scrml_modules registry).
  // Activate when this file participates in cross-file local `.scrml` linking,
  // i.e. it EITHER imports a local `.scrml` (an importer that emits a registry
  // read) OR is imported by another `.scrml` in the compile unit (an exporter
  // that emits a registration footer). Single-file apps + leaf pages with no
  // cross-file local imports never carry the registry. The compile-unit-wide
  // chunk union (index.ts) guarantees the runtime ships the chunk whenever ANY
  // file lights it up, so importer + exporter always share one registry.
  {
    const filePath: string = (ctx.fileAST as any)?.filePath ?? (fileAST as any)?.filePath;
    const importGraph = ctx.importGraph ?? null;
    let crossFileLocal = false;
    // (a) this file imports a local `.scrml`?
    for (const stmt of allImportsForStdlib) {
      if (
        (stmt.kind === "import-decl" || stmt.kind === "use-decl") &&
        typeof stmt.source === "string" &&
        stmt.source.endsWith(".scrml")
      ) { crossFileLocal = true; break; }
    }
    // (b) this file is imported by another `.scrml`?
    if (!crossFileLocal && importGraph && filePath) {
      const fpKey = toPosix(filePath); // absSource is posix; hoist the fold
      for (const [, entry] of importGraph) {
        if (!entry || !Array.isArray(entry.imports)) continue;
        for (const imp of entry.imports) {
          if (imp.absSource === fpKey) { crossFileLocal = true; break; }
        }
        if (crossFileLocal) break;
      }
    }
    // (c) s457 (§21.4) — this file re-exports a local `.scrml`, or is re-exported by one?
    if (!crossFileLocal && importGraph && filePath) {
      crossFileLocal = localReExportEdges(importGraph, filePath).length > 0 ||
        isReExportedByAnother(importGraph, filePath);
    }
    if (crossFileLocal) chunks.add("modules");
  }

  // PGO P3.B (S102) — fused iterative ExprNode probe with structural skip.
  //
  // Pre-P3.B: `exprNeedsEquality` and `exprContainsResetExpr` each ran a full
  // recursive walk over every ExprNode-valued field of every AST node. Each
  // probe re-walked the same expression sub-tree. When the outer walkNodes
  // visited a markup node, the probe would also be called on the markup's
  // children array — re-walking the same markup subtree that walkNodes was
  // about to recurse into anyway. Doubled work.
  //
  // Post-P3.B:
  //   1. Single iterative stack-based walk that checks both conditions
  //      simultaneously.
  //   2. Structural-skip via a kind allow-list: only descend into nodes
  //      whose kind is on the ExprNode/expression-shape allow-list. Structural
  //      AST kinds (markup, logic, function-decl, state-decl bodies, etc.)
  //      are already visited by the outer walkNodes — there is no need to
  //      re-walk them here. This avoids re-traversing the entire markup
  //      subtree from every parent's probe call.
  //
  // The allow-list covers every ExprNode kind produced by expression-parser.ts
  // plus a small set of structural shapes (e.g. `arm.pattern`, attribute
  // value) where ExprNode subtrees live but the outer walk would not re-
  // visit. Conservatism rule: if a kind might contain `==` or `reset-expr`,
  // it must be on the list. Unknown kinds are descended into for safety —
  // false positives at this gate just produce extra work, never wrong chunks.
  //
  // Structural-AST kinds that the outer walker handles — DO NOT descend here:
  //   markup, logic, function-decl, state-decl, let-decl, const-decl,
  //   tilde-decl, for-stmt, while-stmt, if-stmt, match-stmt, return-stmt,
  //   bare-expr, when-effect, engine-decl, meta, type-decl, import-decl,
  //   use-decl, lift-expr, reactive-nested-assign, upload-call,
  //   reactive-explicit-set, channel-decl, css, state-constructor-def,
  //   component-decl, render-decl, snippet-decl, state-decl-arm, route-decl.
  const STRUCTURAL_AST_KINDS = new Set<string>([
    "markup", "logic", "function-decl", "state-decl", "let-decl", "const-decl",
    "tilde-decl", "for-stmt", "while-stmt", "if-stmt", "match-stmt", "return-stmt",
    "bare-expr", "when-effect", "engine-decl", "meta", "type-decl", "import-decl",
    "use-decl", "channel-decl", "css", "state-constructor-def", "component-decl",
    "render-decl", "snippet-decl", "route-decl", "engine-arm", "engine-rule",
    "engine-onTransition", "engine-effect", "engine-onTimeout", "if-chain",
    "try-stmt", "catch-clause", "finally-clause", "register-cleanup", "match-arm",
    "switch-stmt", "switch-case", "lift-expr", "reactive-nested-assign",
    "upload-call", "reactive-explicit-set", "for-expr",
  ]);
  function probeExprForEqualityAndReset(
    expr: any,
    needEquality: boolean,
    needReset: boolean,
  ): { foundEquality: boolean; foundReset: boolean } {
    if (!expr || typeof expr !== "object" || (!needEquality && !needReset)) {
      return { foundEquality: false, foundReset: false };
    }
    let foundEquality = false;
    let foundReset = false;
    const stack: any[] = [expr];
    while (stack.length > 0) {
      // Cheap doubled short-circuit — saves walking the remainder of a tree
      // once the file has both flags.
      if (
        (foundEquality || !needEquality) &&
        (foundReset || !needReset)
      ) break;
      const e = stack.pop();
      if (!e || typeof e !== "object") continue;
      const kind = (e as any).kind;
      if (needEquality && !foundEquality && kind === "binary" && (e.op === "==" || e.op === "!=")) {
        foundEquality = true;
      } else if (needReset && !foundReset && kind === "reset-expr") {
        foundReset = true;
      }
      // Structural-skip: if this node is a structural AST kind, the outer
      // walkNodes/walkBody already visits it. Don't re-descend.
      if (typeof kind === "string" && STRUCTURAL_AST_KINDS.has(kind)) continue;
      // Push children. Iterative descent matches the pre-P3.B walker semantics
      // for ExprNode subtrees.
      for (const key in e) {
        const v = e[key];
        if (v && typeof v === "object") {
          if (Array.isArray(v)) {
            for (let i = 0; i < v.length; i++) {
              const el = v[i];
              if (el && typeof el === "object") stack.push(el);
            }
          } else {
            stack.push(v);
          }
        }
      }
    }
    return { foundEquality, foundReset };
  }

  // Walk the full AST tree recursively.
  //
  // g-mount-hang-rails-dev (S226): a per-walk `visited` set guards BOTH
  // walkNodes and walkBody so every AST node is processed at most once. Without
  // it the walk was EXPONENTIAL on deeply-nested markup. `detectFromNode`'s
  // `case "markup"` (and the for-stmt / logic / function-decl cases) re-descends
  // into `node.children` / `node.body`, which the outer walkNodes/walkBody ALSO
  // descend — so every nesting level DOUBLED the visit count (2^depth). On the
  // rails-dev `reflect()` + `emit()` CRUD sample the emitted `/`-shorthand
  // markup is unterminated and the recovery AST is ~15 levels deep, so the
  // doubling hung the compile at 100% CPU (never terminating). The visited guard
  // makes the walk strictly linear and guarantees termination on ANY AST shape
  // (tree, DAG, or — defensively — a cyclic graph). The chunk-set output is
  // unchanged: `chunks` is a Set and detectFromNode's `.add` calls are
  // idempotent, so visiting each node exactly once yields the identical set.
  const visitedChunkNodes = new Set<any>();
  function walkNodes(nodes: any[]): void {
    for (const node of nodes) {
      if (!node || typeof node !== "object") continue;
      if (visitedChunkNodes.has(node)) continue;
      visitedChunkNodes.add(node);
      detectFromNode(node);
      if (Array.isArray(node.children)) walkNodes(node.children);
      if (Array.isArray(node.body)) walkBody(node.body);
    }
  }

  function walkBody(body: any[]): void {
    if (!Array.isArray(body)) return;
    for (const stmt of body) {
      if (!stmt || typeof stmt !== "object") continue;
      if (visitedChunkNodes.has(stmt)) continue;
      visitedChunkNodes.add(stmt);
      detectFromNode(stmt);
      if (Array.isArray(stmt.body)) walkBody(stmt.body);
      if (Array.isArray(stmt.consequent)) walkBody(stmt.consequent);
      if (Array.isArray(stmt.alternate)) walkBody(stmt.alternate);
      if (Array.isArray(stmt.children)) walkNodes(stmt.children);
    }
  }

  /** Walk every attribute's parsed handler statement list (s462 r2; see the
   *  `case "markup"` call site). */
  function walkAttrHandlerBlocks(node: any): void {
    const attrs: any[] = node?.attributes ?? node?.attrs ?? [];
    for (const attr of attrs) {
      const stmts = attr?.value?.handlerBlock?.stmts;
      if (Array.isArray(stmts)) walkBody(stmts);
    }
  }

  /**
   * §17.1.2 — `ifmount` gate for the three scrml-defined structural elements.
   *
   * `<engine>` / `<match>` / `<each>` are not `kind:"markup"` and carry no
   * `attrs` array, so the `if`/`else-if`/`else` attribute scan in the markup case
   * cannot see their `if=`. Their condition lives on the node itself as `ifCond`
   * (see ast-builder `captureStructuralIfAttr`). Without this gate the emitted
   * mount controller calls `_scrml_find_if_marker` / `_scrml_mount_template`
   * against a runtime that tree-shook the whole `ifmount` chunk away — a green,
   * `node --check`-clean compile whose bundle dies at load. That failure class
   * (Bug 57, GITI-036, 6nz Bug P, GH #234) is the highest-blast-radius defect in
   * this compiler, which is why the POST-EMIT `_scrml_find_if_marker(` reference
   * scan backs this up rather than replacing it.
   */
  function addIfMountChunkForStructural(node: any): void {
    if ((node as any).ifCond) chunks.add("ifmount");
  }

  function detectFromNode(node: any): void {
    const kind: string = node.kind ?? "";

    // Check all ExprNode-valued fields for structural equality ops (== / !=)
    // and C5's reset-expr (triggers `reset` chunk).
    //
    // PGO P3.B (S102) — fused probe + outer short-circuit. If both chunks
    // are already activated for this file, skip the entire scan (which
    // before this fix was O(deep-tree-size × ExprNode-fields-per-node)).
    // PGO Phase 3 follow-up C1 (S106) — gate `needEquality` on the AST-cached
    // `hasEqualityExpr` flag (sibling pattern to hasResetExpr below). When the
    // flag is `false`, the TAB-time walker proved no binary `==`/`!=` exists
    // anywhere in the AST, so the in-walk probe doesn't need to scan equality-
    // side. When the flag is `true`, `chunks.add("equality")` was called above
    // and `chunks.has("equality")` is already true → needEquality is false.
    // When the flag is `undefined` (synthetic AST / legacy caller), fall back
    // to the pre-fix behaviour: probe scans equality side.
    const needEquality = !chunks.has("equality") && !__equalityExprDefinitivelyAbsent;
    // PGO P3.B follow-up (Option 2, S102) — gate `needReset` on the AST-cached
    // `hasResetExpr` flag. When the flag is `false`, we KNOW with certainty
    // no `reset-expr` node exists anywhere in the AST (the TAB-time walker
    // already proved it), so the in-walk probe doesn't need to scan reset-
    // side. When the flag is `true`, `chunks.add("reset")` was called above,
    // so `chunks.has("reset")` is already true and `needReset` falls naturally
    // to false. When the flag is `undefined` (synthetic AST / legacy caller),
    // fall back to the pre-fix behaviour: probe scans both sides.
    const needReset = !chunks.has("reset") && !__resetExprDefinitivelyAbsent;
    if (needEquality || needReset) {
      for (const key of Object.keys(node)) {
        const v = node[key];
        if (v && typeof v === "object" && typeof v.kind === "string") {
          const { foundEquality, foundReset } = probeExprForEqualityAndReset(
            v,
            needEquality && !chunks.has("equality"),
            needReset && !chunks.has("reset"),
          );
          if (foundEquality) chunks.add("equality");
          if (foundReset) chunks.add("reset");
          if (chunks.has("equality") && chunks.has("reset")) break;
        }
      }
    }

    switch (kind) {
      // Phase A1a Step 11.5 — `reactive-derived-decl` folded into state-decl
      // (the `case "state-decl"` below handles the post-fold representation
      // and gates the `derived` chunk on shape:"derived").

      // lift — DOM lift expressions
      case "lift-expr":
        chunks.add("lift");
        break;

      // v0.3.x SPA tree-shake (Phase B 3.2) — `wire` chunk gate.
      // The §57 dual-decoder `_scrml_wire_decode` is only referenced from
      // emitted server-fn fetch stubs (emit-functions.ts at the `T | not`
      // call site + atom-emitter.ts at the chunked server-fn stub call
      // site). Activate the chunk whenever a server `function-decl` appears
      // in this file's AST. The gate is conservative: even pure-`T`
      // server-fns activate the chunk (the helper is small and the
      // detectRuntimeChunks walk runs before return-type analysis would
      // be available here). A future tightening could gate on
      // `returnTypeAllowsAbsence(fn.returnTypeAnnotation)` per server-fn.
      //
      // server-keyword-eliminate-2026-06-10 (D1): gate on the INFERRED
      // server boundary (route-inference §12), NOT the deprecated `server`
      // KEYWORD. A function with an escalating body (a `?{}` SQL block, a
      // server-only import, file-IO, a protected-field access, a server
      // callee) is server-boundary even WITHOUT the `server` keyword —
      // RI escalated it. Keying on `node.isServer` (the keyword flag) would
      // drop the `wire` chunk for a keyless-but-escalating server fn, and its
      // emitted fetch stub's `_scrml_wire_decode` reference would crash at
      // runtime. `functionDeclIsServerBoundary` resolves the node's boundary
      // via `ctx.routeMap` (keyed `${filePath}::${span.start}`, RI's
      // `makeFunctionNodeId`), with the keyword as a defensive OR-fallback for
      // any node RI did not classify (synthetic AST / no-RI call path).
      case "function-decl":
        if (functionDeclIsServerBoundary(node)) {
          chunks.add("wire");
        }
        break;

      // v0.3.x SPA tree-shake (Phase B 3.2) — `wire` chunk gate (sidecar
      // form). `use foreign:NAME { fn-list }` (§23.4) imports
      // sidecar-process functions whose call sites flow through the same
      // wire-format decoder path as cross-boundary server-fns. Activate
      // the chunk when the source string begins with `foreign:`.
      case "use-decl":
        if (
          typeof (node as any).source === "string" &&
          (node as any).source.startsWith("foreign:")
        ) {
          chunks.add("wire");
        }
        break;

      // state-decl — @x = value. Uses _scrml_deep_reactive for object/array wrapping.
      // Phase A1a Step 11.5 — fold: state-decl with shape:"derived" AND
      // structuralForm:false is the post-fold representation of legacy
      // `const @x = expr` (formerly reactive-derived-decl). Triggers the
      // `derived` chunk in addition to `deep_reactive`.
      // C5 (§6.8): a state-decl with `defaultExpr !== null` triggers the
      // `reset` chunk (default= storage helper). Plain Shape 1/Shape 2 cells
      // also emit an init-thunk via `_scrml_init_set` so reset can re-evaluate
      // the init expression — but that's also part of the `reset` chunk.
      // Conservative trigger: if any state-decl has `defaultExpr` set, we
      // need the chunk. The companion trigger (a `reset-expr` AST node anywhere
      // in the file) is handled by the ExprNode walker below.
      case "state-decl":
        chunks.add("deep_reactive");
        // Derived chunk gate covers BOTH the legacy folded form
        // (shape:"derived" + structuralForm:false — Phase A1a Step 11.5 fold of
        // `reactive-derived-decl` into state-decl, the `const @x = expr` shape)
        // AND the Shape 3 V5-strict form (`const <x> = expr` with
        // structuralForm:true). Both emit `_scrml_derived_declare` /
        // `_scrml_derived_subscribe` call sites; without the chunk, those calls
        // throw at runtime. Pre-S103 only the structuralForm:false branch was
        // covered — V5-strict derived cells leaked through the tree-shaker and
        // broke at runtime when imported. Surfaced while landing P1.B runtime
        // instrumentation (the TodoMVC fixture uses `const <visibleTodos>`).
        if ((node as any).shape === "derived") {
          chunks.add("derived");
        }
        // markup-value-in-expression-2026-06-17 — markup-typed derived cells
        // (`const <x> = <markup>`, the §6.6.17 markup-as-value derived form)
        // carry `shape: "decl-with-spec"` + `_cellKind: "markup-typed"`, NOT
        // `shape: "derived"`. emit-logic.ts still emits a `_scrml_derived_declare`
        // for them (factory-shell → derived cell), so without this gate the
        // `derived` chunk is tree-shaken away and the call throws
        // `_scrml_derived_declare is not defined` at runtime — the same
        // tree-shake class as Bug 57. Pull the chunk for the markup-typed form.
        if ((node as any)._cellKind === "markup-typed") {
          chunks.add("derived");
        }
        if ((node as any).defaultExpr) {
          chunks.add("reset");
        }
        // S79 / §6.13: a state-decl with `reactivity` set (debounced= /
        // throttled=) triggers the `utilities` chunk — that's where the
        // _scrml_reactive_debounced / _scrml_reactive_throttled / register
        // helpers live. The cancel-on-reset path lives in `_scrml_reset`
        // ('reset' chunk), so trigger that too — but only when a rule is
        // actually present (a future write may reset() the cell, and the
        // reset chunk's call into _scrml_reactivity_cancel needs the
        // utilities chunk to be present so the lookup resolves).
        if ((node as any).reactivity) {
          chunks.add("utilities");
        }
        // C7 (§55.2 + §55.6): a state-decl with non-empty validators[] triggers
        // the `validators` runtime chunk (14 fire functions + VALIDATOR_RUNTIME
        // map + _scrml_validator_fire dispatch). C7 codegen emits the per-cell
        // runner as a derived computation, so the `derived` chunk is also
        // required. Top-level non-compound cells with validators technically
        // hit this trigger too — they include the chunk even though C7 emits
        // no runner (no per-field synth surface to write to per §55.5 L11
        // Edge A). Conservative tree-shaking — a few KB cost over correctness.
        if (
          Array.isArray((node as any).validators) &&
          (node as any).validators.length > 0
        ) {
          chunks.add("validators");
          chunks.add("derived");
          // C10 (§55.10 L12): Level-1 inline override emission. When ANY
          // validator on this cell carries a non-null `inlineOverride`, the
          // emitted code calls `_scrml_messages_register_inline` from the
          // `messages` chunk. Tree-shaken when no inline overrides exist.
          //
          // The SECOND trigger — a `<errors of=.../>` element, which references
          // `_scrml_message_for` from the same chunk — is NOT decided here. It
          // is a POST-EMIT reference gate (GH #234; see
          // POST_EMIT_HELPER_CHUNK_GATES below), because `<errors>` wiring is
          // minted from the binding registry at emit time, not from a walkable
          // AST shape this pre-emit walker can see.
          for (const v of (node as any).validators as any[]) {
            if (v && typeof v.inlineOverride === "string") {
              chunks.add("messages");
              break;
            }
          }
        }
        // C8 (§55.5/§55.6/§55.7): every compound-parent state-decl triggers
        // the validity-surface synth emission (compound-level rollup +
        // per-field touched + compound submitted + per-field trivial defaults).
        // The emission uses:
        //   - `derived` chunk — _scrml_derived_declare/get/subscribe for the
        //     compound errors/isValid/touched derivations + per-field trivial
        //     defaults.
        //   - `reset` chunk — _scrml_init_set registrations for per-field
        //     touched + compound submitted (so reset(@compound) clears them
        //     per §55.13).
        // Predictability rule (§55.5): unconditional for every compound
        // parent — even compounds with no validator-bearing fields get the
        // surface with trivially-true isValid + empty errors.
        if (
          (node as any)._cellKind === "compound-parent" ||
          Array.isArray((node as any).children)
        ) {
          chunks.add("derived");
          chunks.add("reset");
        }
        break;

      // timers — <timer> and <poll> markup elements
      case "markup": {
        // PGO P3 follow-up C2 (S108) — gate the tag-test block on the AST-
        // cached `hasChunkedMarkupTag` flag. When `false`, the TAB-time walker
        // proved no markup tag in {timer/poll/timeout/keyboard/mouse/gamepad}
        // exists anywhere in the AST, so the in-walk tag-test can be elided.
        // The recursion into markup children below still fires (other kinds
        // may live inside markup). When the flag is `undefined` (synthetic
        // AST / legacy caller), fall back to pre-fix behaviour: run the tag-
        // test. Channel tag is unconditional (no-op — kept for documentary
        // value; structural-AST-kind detection already happens elsewhere).
        if (!__chunkedMarkupTagDefinitivelyAbsent) {
          const tag: string = node.tag ?? "";
          if (tag === "timer" || tag === "poll" || tag === "timeout") {
            chunks.add("timers");
            chunks.add("deep_reactive"); // emitLifecycleNode uses _scrml_effect for running=@var
          }
          if (tag === "keyboard" || tag === "mouse" || tag === "gamepad") {
            chunks.add("input");
          }
          if (tag === "request") {
            // <request> state object is _scrml_deep_reactive(...)-wrapped so its
            // .loading/.data/.error mutations trigger effect re-render (the §6.7.7
            // render bridge). It uses _scrml_register_cleanup (always in 'scope').
            chunks.add("deep_reactive");
          }
          if (tag === "channel") {
            // <channel> generates inline WebSocket code (no runtime chunk needed)
            // but uses _scrml_register_cleanup — already in 'scope' (always included)
          }
        }
        // §17.1 ifmount — an `if=` (or a chain-construction `else-if=`/`else`)
        // attribute means emit-event-wiring will emit a conditional controller
        // that calls _scrml_find_if_marker / _scrml_mount_template. Runs
        // unconditionally (NOT under the hasChunkedMarkupTag flag, which only
        // proves the absence of specific TAGS, not of an attribute).
        // The POST_EMIT `_scrml_find_if_marker(` gate backs this up.
        {
          const condAttrs: any[] = node.attributes ?? node.attrs ?? [];
          for (const a of condAttrs) {
            const n: string = a?.name ?? "";
            if (n === "if" || n === "else-if" || n === "else") {
              chunks.add("ifmount");
              break;
            }
          }
        }
        // s462 r2 — a multi-statement event-handler attribute value
        // (`onclick={ if (@c) { @o.a.b = 5 } else { … } }`, a `;`-sequence,
        // a multi-line body, `onclick=${ … }`) is lowered from its PARSED
        // statement list `attr.value.handlerBlock.stmts` (ast-builder
        // attachHandlerStatementList → emitHandlerStatementList). Those
        // statements are emitted exactly like a function body, so the chunk
        // walk must see them exactly like a function body: before this, a
        // `reactive-nested-assign` inside a handler list emitted
        // `_scrml_deep_set(...)` while the `utilities` chunk that DEFINES it
        // was tree-shaken out → ReferenceError on every click. Every emitted
        // statement list must be visible to this walk.
        walkAttrHandlerBlocks(node);
        // Check for reactive for-loop (iterable is @varName) — within children
        if (Array.isArray(node.children)) {
          walkNodes(node.children);
        }
        break;
      }

      // §17.1.1 if-chain — the chain controller mounts clean branches and
      // display-toggles dirty ones; both resolve their marker through
      // _scrml_find_if_marker. Branch elements live under `branches[].element`
      // + `elseBranch`, which the generic child walk below does not reach.
      case "if-chain": {
        chunks.add("ifmount");
        for (const br of (node as any).branches ?? []) {
          if (br?.element) walkNodes([br.element]);
        }
        if ((node as any).elseBranch) walkNodes([(node as any).elseBranch]);
        break;
      }

      // for-stmt — reactive for-loops use _scrml_reconcile_list + _scrml_effect_static + _scrml_lift
      case "for-stmt": {
        // S96 Issue C — predicate widened from "iterable is bare @ident" to
        // "iterable contains any @-prefix ref (direct or transitive through
        // fn-call body)". Closes the silent-non-reactivity gap for shapes
        // like `for (let x of @cell.filter(...))` and `for (let x of fn())`
        // where fn body reads `@state`. V5-strict ensures bare identifiers
        // are LOCAL (per §6.1.3 + E-NAME-COLLIDES-STATE), so "no @-ref" is
        // unambiguously snapshot semantics. See iterableHasReactiveRefs
        // in reactive-deps.ts for the helper.
        //
        // PGO P3 follow-up C2 (S108) — when `fnRegistry` is null (the TAB-time
        // walker proved no for-stmt exists, so we skipped building the registry),
        // this case can't fire. Defensively guard against an inconsistent state
        // (case fires despite no registry) by falling back to the non-registry
        // form of `iterableHasReactiveRefs`, which still checks direct @-refs
        // and just misses the transitive fn-body case. Soundness > completeness:
        // a missed transitive case here would only happen if the TAB-time walker
        // returned `hasForStmt: false` when it should have been `true`, which
        // would be a TAB-time bug. The fallback is purely defensive.
        // GitHub #23 (Peter) — MUST agree with emit-control-flow.ts:emitForStmt:
        // the reactive list-render lowering (and thus the reconciliation/lift/
        // deep_reactive chunks) fires ONLY when the for-of body actually `lift`s
        // markup (render context, SPEC §17.4). A reactive-iterable for-of in a
        // plain logic body (no `lift`) lowers to a plain snapshot loop and needs
        // none of these chunks. Gating here keeps the runtime bundle minimal
        // (no `_scrml_reconcile_list` shipped for a plain-loop-only file).
        const iterIsReactive = iterableHasReactiveRefs(node, fnRegistry);
        if (iterIsReactive && forBodyLiftsMarkup(node.body)) {
          chunks.add("reconciliation");
          chunks.add("lift");
          chunks.add("deep_reactive"); // _scrml_effect_static
        }
        if (Array.isArray(node.body)) walkBody(node.body);
        break;
      }

      // each-block — Tier-1 `<each>` iteration (SPEC §17.X). emit-each.ts's
      // emitEachBodyRenderForFile ALWAYS emits a `_scrml_reconcile_list(...)`
      // call site (keyed list reconciliation) plus a `_scrml_effect_static(...)`
      // dispatcher that re-runs the render on dep change. Those helpers live in
      // the `reconciliation` and `deep_reactive` chunks respectively. Without
      // this case the chunk-walk had NO `each-block` discriminator, so a file
      // whose ONLY iteration is `<each>` (no Tier-0 `${for…lift}`, which is the
      // sole other `reconciliation` trigger at `case "for-stmt"` above) shipped
      // a client bundle that CALLS `_scrml_reconcile_list` but a runtime bundle
      // that never DEFINES it → ReferenceError on first `_scrml_each_render_N()`
      // (Bug 57, HIGH silent-miscompile). Compile exits 0 and `node --check`
      // passes because the call site is syntactically valid; the gap is purely
      // tree-shaking. Both chunks are unconditional: `_scrml_reconcile_list`
      // because every non-empty each emits the call, and `_scrml_effect_static`
      // (in `deep_reactive`) because an `of=N`/`in=N` over a snapshot literal
      // with no `@`-state decl would otherwise lose the dispatcher helper too.
      case "each-block": {
        chunks.add("reconciliation"); // _scrml_reconcile_list + _scrml_lis
        chunks.add("deep_reactive");  // _scrml_effect_static dispatcher
        addIfMountChunkForStructural(node);
        // The each-block node carries its walkable AST in bodyChildren /
        // templateChildren / emptyChild — NOT in `children`/`body` — so the
        // outer walkNodes/walkBody recursion does not descend into it. Recurse
        // explicitly so chunk-requiring shapes inside the per-item template
        // (lift-expr, nested `<each>`, nested `${for…lift}`, bind: directives)
        // are still detected for chunk-gating.
        if (Array.isArray(node.bodyChildren)) walkNodes(node.bodyChildren);
        break;
      }

      // meta — ^{} runtime meta blocks use _scrml_meta_effect
      case "meta":
        chunks.add("meta");
        break;

      // when-effect — uses _scrml_effect
      case "when-effect":
        chunks.add("deep_reactive");
        break;

      // register-cleanup — uses _scrml_register_cleanup (already in 'scope')
      // No extra chunk needed.

      // utilities — various utility function calls
      case "reactive-nested-assign":
        chunks.add("utilities"); // _scrml_deep_set
        break;
      // S79 — case "reactive-debounced-decl" RETIRED (state-decl with
      // reactivity field handles the chunk-trigger now).
      // S81 OQ-2 (2026-05-11) — `case "debounce-call"` + `case "throttle-call"`
      // RETIRED. Imperative form replaced by stdlib `scrml:time.debounce`/
      // `throttle` imports (regular function calls; chunk-trigger inferred
      // from the import + the importing module's chunk needs).
      case "upload-call":
        chunks.add("utilities"); // _scrml_upload
        break;
      case "reactive-explicit-set":
        chunks.add("utilities"); // _scrml_reactive_explicit_set
        break;

      // C13 (§51.0.F + §51.0.G): engine-decl in scope → enable the `engine`
      // runtime chunk for C13 hooks (_scrml_engine_check_transition / advance /
      // direct_set). Conservative trigger: any engine-decl AST node — even
      // derived ones (C14 surface) currently have no helper hookups, but a
      // future direct-write hook on derived projection results would reuse
      // this same chunk. Tree-shaken when no engines appear in the file.
      //
      // C14 (§51.0.J): derived engine-decl ALSO needs the `derived` chunk
      // (`_scrml_derived_declare`/`_scrml_derived_subscribe`/`_scrml_derived_get`)
      // — emit-engine.ts:emitDerivedEngineSubstrateForFile uses these helpers
      // to register the engine variant cell as a read-only derived cell. The
      // tightest gate is `engineMeta.derivedExpr != null` which mirrors C14's
      // emission gate exactly.
      case "engine-decl": {
        chunks.add("engine");
        addIfMountChunkForStructural(node);
        // C14: derived engine (non-legacy `<machine>` keyword) needs the
        // `derived` chunk. Mirror the gate used by
        // `isC14DerivedEngineDecl` (`derivedExpr != null` AND
        // `legacyMachineKeyword !== true`).
        const engineMeta = (node as any)._record?.engineMeta;
        const isLegacyMachine = (node as any).legacyMachineKeyword === true;
        if (!isLegacyMachine && engineMeta && engineMeta.derivedExpr != null) {
          chunks.add("derived");
        }
        // engine-gated-each-populate (S153) — descend into the engine's arm
        // bodies. The engine-decl node carries its state-child arm markup in
        // `bodyChildren` (NOT `children`/`body`), so the outer walkNodes/walkBody
        // recursion does NOT reach it (same gap the each-block case handles
        // explicitly above). Without this descent, a chunk-requiring shape inside
        // a NON-`initial=` engine arm — most importantly an `<each>` — is never
        // visited, so its `reconciliation` / `deep_reactive` chunks are
        // tree-shaken out while the emitted arm-render code STILL calls
        // `_scrml_reconcile_list` / `_scrml_effect_static` / `_scrml_remount_each`
        // → runtime ReferenceError once the arm mounts (compile-clean,
        // `node --check`-clean: the call sites are syntactically valid, the gap
        // is purely tree-shaking). Recurse so those nested shapes gate correctly.
        if (Array.isArray((node as any).bodyChildren)) walkNodes((node as any).bodyChildren);
        // s462 r3 — the opener `effect=` body and every `(state × message)` arm
        // body are RAW TEXT until emit-engine re-parses them at emit time, so
        // neither is reachable through `bodyChildren`. Walk the same parse the
        // emitters lower from (a `@o.a.b = 5` in one emits `_scrml_deep_set`).
        if (engineMeta) {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          const { engineDeferredStatementBodies } = require("./emit-engine.ts") as {
            engineDeferredStatementBodies: typeof import("./emit-engine.ts").engineDeferredStatementBodies;
          };
          for (const stmts of engineDeferredStatementBodies(engineMeta)) walkBody(stmts);
        }
        break;
      }

      // match-block — Tier-1 `<match for=Type on=...>` block form (SPEC
      // §18.0.1). each-in-block-form-match (S153): an `<each>` inside a match
      // arm body lives in `armsRaw` raw text (the match body is a structural
      // raw-body element — BS does NOT descend, so the each is NOT a walkable
      // node here at chunk-detect time, which runs BEFORE emit-match attaches
      // the lifted each-blocks to bodyChildren). Without this case the
      // arm-render code emitted by emit-each (via the buildMatchArms each-block
      // re-parse) calls `_scrml_reconcile_list` / `_scrml_effect_static` /
      // `_scrml_remount_each` against a runtime that tree-shook them out →
      // ReferenceError once the arm mounts (compile-clean, node --check-clean —
      // identical failure class to the engine-arm each the engine-decl case
      // above handles). Cheap raw-text probe gates the chunk add to arms that
      // actually contain an each. Both chunks are unconditional once an each is
      // present (every non-empty each emits the `_scrml_reconcile_list` call +
      // the `_scrml_effect_static` registration), mirroring the each-block case.
      //
      // s462 r3 — the arm bodies are now WALKED, not text-probed. The probe saw
      // only `<each`; an arm's event-handler statement lists (if/else, braceless,
      // multi-line, `;`-sequence, `onclick=${…}`) were invisible, so a
      // `reactive-nested-assign` in an arm handler emitted `_scrml_deep_set(...)`
      // with the `utilities` chunk pruned → ReferenceError per click.
      // `matchBlockArmBodies` returns the memoized `buildMatchArms` result — the
      // exact node lists codegen emits (each-bearing arms included: their
      // `each-block` nodes reach `case "each-block"` above, which adds
      // `reconciliation` + `deep_reactive`). Every arm-body shape now gates its
      // chunks exactly as the same markup at file level does.
      case "match-block": {
        addIfMountChunkForStructural(node);
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { matchBlockArmBodies } = require("./emit-match.ts") as {
          matchBlockArmBodies: typeof import("./emit-match.ts").matchBlockArmBodies;
        };
        for (const armBody of matchBlockArmBodies(node as any, fileAST)) walkNodes(armBody);
        // buildMatchArms attaches the lifted arm each-blocks to bodyChildren;
        // they are the same refs as above (visitedChunkNodes dedups).
        if (Array.isArray((node as any).bodyChildren)) walkNodes((node as any).bodyChildren);
        break;
      }

      // match-stmt with enum arms — uses _scrml_structural_eq for enum comparison
      case "match-stmt": {
        const arms: any[] = node.arms ?? [];
        const hasEnumArm = arms.some((arm: any) =>
          arm && (arm.enumType || arm.pattern?.includes("."))
        );
        if (hasEnumArm) {
          chunks.add("equality");
        }
        break;
      }

      // Recurse into logic body nodes
      case "logic":
        if (Array.isArray(node.body)) walkBody(node.body);
        break;
    }

    // Check for animationFrame calls in bare-expr nodes
    // Phase 4d Step 8: ExprNode-only (bare-expr.expr TS field deleted; production AST always has exprNode)
    if (kind === "bare-expr") {
      const exprNode = (node as any).exprNode;
      if (exprNode) {
        if (exprNodeContainsCall(exprNode, "animationFrame")) chunks.add("animation");
        if (exprNodeContainsCall(exprNode, "navigate") || exprNodeContainsCall(exprNode, "_scrml_navigate")) chunks.add("utilities");
      } else if ((node as any).expr) {
        // Runtime-only fallback for synthetic test nodes
        const expr: string = (node as any).expr ?? "";
        if (expr.includes("animationFrame(")) chunks.add("animation");
        if (expr.includes("navigate(") || expr.includes("_scrml_navigate(")) chunks.add("utilities");
      }
    }

    // Recurse into function declarations
    if (kind === "function-decl" && Array.isArray(node.body)) {
      walkBody(node.body);
    }
  }

  walkNodes(allNodes);

  // Check for bind: directives and reactive display bindings in the binding registry.
  // These use _scrml_effect for reactive wiring.
  const eventBindings: any[] = (ctx.registry as any).eventBindings ?? [];
  const logicBindings: any[] = (ctx.registry as any).logicBindings ?? [];

  if (logicBindings.length > 0) {
    chunks.add("deep_reactive"); // _scrml_effect for reactive display
  }

  if (eventBindings.length > 0) {
    // Event wiring itself doesn't use runtime functions directly,
    // but if there are logic bindings with reactive refs, those use _scrml_effect
    chunks.add("deep_reactive");
  }

  // Check for bind: directives — these use _scrml_effect and _scrml_deep_set
  const allAstNodes: any[] = fileAST?.ast?.nodes ?? fileAST?.nodes ?? [];
  function hasBoundDirectives(nodes: any[]): boolean {
    for (const node of nodes) {
      if (!node) continue;
      const attrs: any[] = node.attributes ?? node.attrs ?? [];
      for (const attr of attrs) {
        if (attr?.name?.startsWith("bind:")) return true;
        if (attr?.name?.startsWith("class:")) return true;
        if (attr?.name === "ref") return true;
      }
      if (Array.isArray(node.children) && hasBoundDirectives(node.children)) return true;
    }
    return false;
  }

  if (hasBoundDirectives(allAstNodes)) {
    chunks.add("deep_reactive"); // _scrml_effect for bind: wiring
    chunks.add("utilities");     // _scrml_deep_set for path bindings (bind:x.y)
  }

  // CSS variable bridges — use _scrml_effect when there are reactive refs
  const allNodes2: any[] = fileAST?.ast?.nodes ?? fileAST?.nodes ?? [];
  function hasCssBridges(nodes: any[]): boolean {
    for (const node of nodes) {
      if (!node) continue;
      if (node.kind === "css" && Array.isArray(node.rules)) {
        for (const rule of node.rules) {
          if ((rule as any).reactiveRefs?.length > 0 || (rule as any).isExpression) return true;
        }
      }
      if (Array.isArray(node.children) && hasCssBridges(node.children)) return true;
    }
    return false;
  }
  if (hasCssBridges(allNodes2)) {
    chunks.add("deep_reactive"); // _scrml_effect for CSS variable bridge
  }

  // §65.6 (css-wave1 round-4) — a `<theme for=@cell>` emits a runtime reflection
  // effect (`_scrml_effect` → `document.documentElement.setAttribute(...)`) so
  // switching @cell flips the theme. `_scrml_effect` lives in deep_reactive;
  // `_scrml_reactive_get` is in the always-on core chunk.
  if (collectThemeContext(allNodes).themeDecls.some((t) => t.forCell)) {
    chunks.add("deep_reactive"); // _scrml_effect for the §65.6 theme-switch reflection
  }

  // Close cross-chunk dependency edges before chunk-set consumption (6nz Bug
  // P, S124). Full edge table + audit shape lives at
  // `codegen/runtime-chunks.ts:CHUNK_DEPENDENCIES`. (S461: the original
  // `scope → timers/animation` edge is retired — `_scrml_destroy_scope` now
  // guards both calls — and the edges are closed AGAIN after the post-emit
  // reference gates in generateClientJs.)
  applyChunkDependencies(chunks);
}

// ---------------------------------------------------------------------------
// PGO P2.1 (S102) — sub-emit timing helper.
//
// Mirrors `codegen/index.ts:codegenStage` but operates on the per-sub-emit
// Map plumbed through `CompileContext.clientEmitTotals`. Same shape so the
// flag-off baseline is identical to pre-instrumentation: one boolean check
// + a direct call. When `ctx.debugPerf === true`, each call site adds two
// `performance.now()` reads + one Map upsert — the same constant overhead
// the outer P1.1 instrumentation pays.
//
// Naming convention: short kebab-case strings ("emit-functions",
// "emit-bindings", ...) so the reporter columns align across runs and PGO
// Phase 3 dispatches can cite the names directly.
//
// Sub-emits called inside `generateClientJs` are wrapped here. Any other
// emit*() callers in this file (e.g. `emitEnumLookupTables` at module
// top-level, used by tests) bypass the helper — instrumentation is scoped
// to the per-file CG hot path.
// ---------------------------------------------------------------------------
function clientStage<T>(ctx: CompileContext, name: string, fn: () => T): T {
  if (!ctx.debugPerf || !ctx.clientEmitTotals) return fn();
  const start = performance.now();
  const result = fn();
  const elapsed = performance.now() - start;
  ctx.clientEmitTotals.set(name, (ctx.clientEmitTotals.get(name) ?? 0) + elapsed);
  return result;
}

// ---------------------------------------------------------------------------
// generateClientJs
// ---------------------------------------------------------------------------

/**
 * Generate client-side JS for a file.
 */
/**
 * §65.6 (css-wave1 round-4) — the runtime theme-switch reflection (the client
 * half). For each `<theme for=@cell>`, emit a reactive effect that reflects the
 * bound cell's active enum-variant tag onto `<html>` as the
 * `data-scrml-theme-<cell>` attribute — the SAME attribute the emitted variant
 * SELECTOR keys off (`:root[data-scrml-theme-<cell>="Dark"]`, via
 * `themeVariantAttr`). `_scrml_effect` runs the body once at REGISTRATION
 * (mount → sets the cell's initial variant, matching first paint) and re-runs on
 * EVERY `@cell` change (the `_scrml_reactive_get` read establishes the reactive
 * subscription) — so switching the cell flips the whole page with one `:root`
 * attribute write, zero re-render. The enum-variant cell is stored as its plain
 * tag STRING at runtime (`@mode = .Dark` → `_scrml_reactive_set("mode", "Dark")`),
 * so `_scrml_reactive_get(cell)` IS the active tag name (no variant→string
 * reinvention). A `<theme>` with no `for=@cell` binds no cell → no reflection.
 * The `@media (prefers-color-scheme)` auto-bind variant is CSS-native and needs
 * no runtime reflection; it composes on top of whatever the data-attr selects.
 */
function emitThemeSwitchReflection(nodes: any[]): string[] {
  const { themeDecls } = collectThemeContext(nodes);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const theme of themeDecls) {
    const cell = theme.forCell;
    if (!cell || seen.has(cell)) continue; // one reflection per bound cell (a base+variant SPLIT across two <theme for=@cell> blocks shares one cell)
    seen.add(cell);
    const attr = themeVariantAttr(cell); // data-scrml-theme-<cell> — MUST match the variant selector
    out.push(`_scrml_effect(function() {`);
    out.push(`  _scrml_g.document.documentElement.setAttribute(${JSON.stringify(attr)}, _scrml_reactive_get(${JSON.stringify(cell)}));`);
    out.push(`});`);
  }
  return out;
}

/**
 * Join the emitted client `lines` into one buffer while treating the assembled
 * runtime as an EXCLUDED REGION for `rewrite`.
 *
 * `lines[runtimeSlotIndex]` is the PGO P3.B placeholder that the assembled
 * runtime is spliced into. Every whole-buffer text pass in this file used to
 * see the runtime as ordinary buffer content, which is how a user function
 * named `log`/`fn`/`label`/`tick` reached the runtime's own identifiers
 * (`g-embed-runtime-ships-mangled-runtime-identifiers`). `rewrite` is applied
 * to the client body BEFORE and AFTER the slot and never to `runtimeSource`,
 * so the fenced region is not part of the rewrite input at all — no lookaround
 * has to recognise it, and no pattern can reach into it.
 *
 * With `rewrite` as the identity function this is byte-for-byte
 * `lines.join("\n")` with the runtime already in its slot, which is what the
 * pre-fence code produced.
 */
export function joinAroundRuntimeSlot(
  lines: string[],
  runtimeSlotIndex: number,
  runtimeSource: string,
  rewrite: (segment: string) => string,
): string {
  const parts: string[] = [];
  if (runtimeSlotIndex > 0) {
    parts.push(rewrite(lines.slice(0, runtimeSlotIndex).join("\n")));
  }
  parts.push(runtimeSource);
  if (runtimeSlotIndex + 1 < lines.length) {
    parts.push(rewrite(lines.slice(runtimeSlotIndex + 1).join("\n")));
  }
  return parts.join("\n");
}

export function generateClientJs(ctx: CompileContext): string {
  // S469 r3 — restore the per-file variant registries runCG installed (see emit-control-flow.ts
  // `snapshotVariantFieldsForFile`), on any exit: the additive tool-dep library emits after this.
  const _variantSnap = snapshotVariantFieldsForFile();
  const _rewriterSnap = snapshotRewriterVariantFields();
  try {
    return generateClientJsImpl(ctx);
  } finally {
    restoreVariantFieldsForFile(_variantSnap);
    restoreRewriterVariantFields(_rewriterSnap);
  }
}

function generateClientJsImpl(ctx: CompileContext): string {
  const { fileAST, protectedFields, errors, encodingCtx, workerNames } = ctx;
  const authMiddlewareEntry = ctx.authMiddleware;
  const csrfEnabled = ctx.csrfEnabled;
  const filePath: string = fileAST.filePath;
  const lines: string[] = [];
  // s457 3a — this file's listener → source-attribute registry (E-EVENT-UNBOUND).
  resetListenerSources();

  // S22 §1a slice 2: publish the file's variant→payload-field lookup so that
  // emitMatchExpr can resolve positional bindings `.Circle(r)` to field names.
  // Cleared at end of this function so state does not leak between files.
  //
  // S95 Bug 2 — also publish to the string-rewrite pipeline so that
  // `.Variant(args)` bare-dot constructor calls in event-handler bodies,
  // escape-hatch expressions, and other legacy emission surfaces lower to
  // the canonical `{ variant, data }` tagged-object literal (matches the
  // structured AST path in emit-expr.ts:emitCall).
  const { fields, collisions, imported, shadowed, byEnum } = clientStage(ctx, "build-variant-fields-registry", () =>
    buildVariantFieldsRegistry(fileAST)
  );
  setVariantFieldsForFile(fields, collisions, imported, byEnum);
  setShadowedVariantNames(shadowed, imported);
  // S438 review N3 — the string-rewrite path (handler bodies) cannot be typed:
  // a local-shadowed name is treated as a collision there (left unlowered →
  // a loud invalid-output error), never guessed. S446 — so is an IMPORTED-ONLY
  // name: the string path never sees a TS position stamp, and a by-name hit on
  // an imported enum (`.Lit(n) :> yOf(.Neg(n))`, `yOf(o: Other)` elsewhere,
  // `Expr.Neg(x)` imported) is a silent guess; it stays the pre-F11 loud form.
  setVariantFieldsForRewriter(fields, new Set([...collisions, ...shadowed, ...imported]));
  // §59 (S494/S495) — publish the file's value-native MAP / SET cell names to
  // the string-rewrite pipeline too, so a map cell's bracket READ, METHOD call
  // and `.size` read all lower to their `_scrml_map_*` helper in EVERY text
  // position (an arrow / block event-handler body, a `when … changes` body
  // statement, an `<each>` row) exactly as they do on the structured
  // `emit-expr.ts` path. A set cell IS a map cell (§59.12) so it is in the first
  // set too; the SECOND set is the set cells ALONE, which is what keys the
  // set-NATIVE vocabulary (`.add` / `.elements` / the algebra).
  // Gaps: g-impl1-map-bracket-read-raw-outside-functions-s491 (reads),
  // g-impl1-map-method-raw-call-in-text-path-s494 (methods + `.size`).
  setMapCellNamesForRewriter(collectMapVarNames(fileAST), collectSetVarNames(fileAST));

  // g-request-ref-nested-in-lift-misroute (CONVERGENCE, S349-peter) — establish
  // the file's registered-`<request>` id set ONCE, here at the per-file client-
  // codegen entry, as the single source of truth for the request-ref escape-hatch
  // reparse gate. This is the memoization deferred at emit-bindings.ts:744-750:
  // instead of every downstream mechanism (emit-lift's id-stack, emit-each's
  // `_eachRequestIds`, EmitExprContext.requestIds) having to re-thread this
  // per-file set through every control-flow position, `reparseRequestRefEscapeHatch`
  // falls back to this set whenever the hand-threaded set is empty. Cleared below.
  setCurrentFileRequestIds(fileAST ? collectRequestIds(fileAST) : new Set<string>());
  // S469 (g-lift-gate-placement-inherits-main-staleness-s469) — the declaration tables a
  // lifted `if=` / `show=` is judged against (which names are values of the render).
  setLiftGateFileScopes(fileAST);
  // s430-emit-state-leak — install this file's emit-logic state (the §6.8
  // structural-decl set + implicit-init tracker) BEFORE emitFunctions: function
  // bodies read it, and before this they read the previous file's. No-op when the
  // runCG per-file loop already installed it for this file; when this call is the
  // installer (a direct harness caller) it also owns the clear at the end.
  const _ownsEmitLogicState = beginEmitLogicFile(
    fileAST ?? null,
    fileAST ? collectStructuralDeclNames(fileAST) : null,
  );

  lines.push("// Generated client-side JS for scrml");
  lines.push("// This file is executable browser JavaScript.");
  lines.push("");

  // PGO P3.B (S102) — runtime assembly DEFERRED + walk-cost reduced via
  // fused probe + structural-AST kind allow-list.
  //
  // Pre-P3.B: detectRuntimeChunks ran a separate full-AST walk (~471ms on
  // trucking-dispatch = 63% of emit-client), then assembleRuntime ran with
  // the resulting chunk set. Two independent ExprNode probes (one for `==/!=`
  // equality, one for `reset-expr`) re-walked the same expression sub-trees,
  // and the outer Object.keys iteration would push markup-children arrays
  // into the probe stack — duplicating the work that walkNodes was about to
  // do anyway.
  //
  // Post-P3.B:
  //   1. Equality + reset ExprNode probe is FUSED into a single iterative
  //      stack walk that exits as soon as both flags are set for the file
  //      (or per-call once both are no longer needed).
  //   2. Probe descent STOPS at structural-AST kinds (markup/logic/state-decl/
  //      etc.) because the outer walker re-visits those nodes anyway.
  //   3. `assembleRuntime` call is moved to the END of `generateClientJs`.
  //      We reserve a placeholder slot here and splice the assembled runtime
  //      in below after all emit-* phases complete. The reordering preserves
  //      the original "runtime block appears at top of client.js" output
  //      order. Required for future iteration where emit-* phases tag chunks
  //      during their own walks; the placeholder makes the splice viable
  //      without re-ordering downstream lines.
  //
  // Per-file savings on trucking-dispatch: 471ms -> 114ms (-75.7%). emit-
  // client parent: 771ms -> 291ms (-62.2%). The residual cost is the
  // structural AST walk itself + per-node Object.keys iteration; further
  // reduction would require either upstream AST-builder flagging of
  // `reset-expr`/`==/!=` presence (an O(1) gate read here), folding the
  // walk into a host emit-* phase that already touches every node (no host
  // walks every node in the same shape — emit-html walks markup, emit-
  // reactive-wiring walks top-level logic + descends into markup,
  // emit-functions walks fn bodies), OR strict-superset adoption (always
  // include the equality + reset chunks — adds ~5KB to every client.js
  // that doesn't otherwise need them). All three options deferred to a
  // follow-up dispatch.
  //
  // 'core', 'scope', 'errors' are always pre-populated (see
  // makeCompileContext in context.ts).
  const runtimeInsertIndex = lines.length;
  lines.push("// --- runtime assembly placeholder (P3.B) ---");
  lines.push("// --- end scrml reactive runtime ---");
  lines.push("");
  clientStage(ctx, "detect-runtime-chunks", () => { detectRuntimeChunks(fileAST, ctx); });

  // Emit JS imports from use-decl and import-decl nodes (§40, §21.3, §41.3).
  // Local .scrml imports are rewritten to .client.js (compiled browser output).
  // `scrml:NAME` imports are lowered to `const { ... } = _scrml_stdlib.<name>;`
  // because browsers cannot resolve bare ES-module specifiers and the
  // client.js script tag is a classic (non-module) script — bare imports
  // would SyntaxError at parse time. The `_scrml_stdlib` registry is
  // populated by the corresponding `stdlib-<name>` runtime chunk (see
  // runtime-template.js + runtime-chunks.ts).
  //
  // `vendor:` imports continue to pass through unchanged — they resolve
  // against the project's vendor/ directory at runtime.
  //
  // Task #17 (S85): cross-file channel imports (kebab-named, string-literal
  // form in source — `import { "dispatch-board" as alias } from '...'`) are
  // filtered out via `filterChannelImportSpecifiers`. Channels are inlined
  // by CHX at the consumer site, not resolved via ES module bindings, so
  // emitting a JS import for them either produces a SyntaxError (bare kebab)
  // or a module-link error (no matching export on the channel-file side).
  // Source spans of the `scrml:` imports this file lowers, keyed by module name.
  //
  // Captured HERE because this is the only place the import AST node is in hand;
  // `E-STDLIB-CLIENT-CHUNK-MISSING` fires much later, against the FINAL emitted
  // TEXT (it has to — see that gate's note on why the emit site is the wrong
  // place to judge), and emitted text carries no source positions. Without this
  // the adopter got a hard error with no `-->` file:line at all while the
  // W-STDLIB-* warning printed beside it had one.
  const stdlibImportSpans = new Map<string, any>();

  // §21.8 — the ports of the imported engines; an alias nothing uses is dropped after emission.
  const enginePortAliases = importedEnginePorts(fileAST).map(({ port, key, declFile }) => ({
    port,
    line: `const { ${key}: ${port} } = _scrml_modules[${JSON.stringify(moduleRegistryKey(declFile, ctx.outputBaseDir))}];`,
  }));
  clientStage(ctx, "emit-imports", () => {
  const allImports: any[] = fileAST?.ast?.imports ?? fileAST?.imports ?? [];
  for (const stmt of allImports) {
    if ((stmt.kind === "import-decl" || stmt.kind === "use-decl") && stmt.source && stmt.names?.length > 0) {
      const stdlibMatch = typeof stmt.source === "string" && stmt.source.startsWith("scrml:")
        ? stmt.source.slice("scrml:".length)
        : null;
      if (stdlibMatch !== null) {
        if (stmt.isDefault) {
          // No stdlib module exports a default binding; skip.
          continue;
        }
        const kept = filterChannelImportSpecifiers(stmt, filePath, ctx.exportRegistry ?? null);
        if (kept.length === 0) continue;
        const destructured = kept
          .map((s) => (s.imported === s.local ? s.imported : `${s.imported}: ${s.local}`))
          .join(", ");

        if (!stdlibImportSpans.has(stdlibMatch) && stmt.span) {
          stdlibImportSpans.set(stdlibMatch, stmt.span);
        }
        lines.push(`const { ${destructured} } = _scrml_stdlib.${stdlibMatch};`);
        continue;
      }
      let jsSource: string = stmt.source;
      // known-gaps-#6 (S152) — local `.scrml` imports lower to a registry read
      // from `_scrml_modules`, EXACTLY mirroring the `scrml:` branch above. A
      // bare ES `import` would SyntaxError in a classic <script> and poison the
      // whole client.js body. The dependency `.client.js` registers its exports
      // via the footer emitted by `buildModuleRegistryFooter` (below), loaded as
      // a <script> BEFORE this entry (topo order, deps-first — see index.ts), so
      // the registry is populated before this read runs.
      //
      // Stable key: derived from the dep's ABSOLUTE path (importGraph absSource)
      // via `moduleRegistryKey` — identical to the exporter side regardless of
      // subdir / shell `upToRoot` nesting. Falls back to the path-relative
      // specifier-derived key when the importGraph is absent (test harnesses).
      if (jsSource.endsWith(".scrml")) {
        const absSource = resolveLocalImportAbsSource(filePath, stmt.source, ctx.importGraph ?? null);
        const moduleKey = absSource !== null
          ? moduleRegistryKey(absSource, ctx.outputBaseDir)
          // Fallback: rewrite the specifier itself to a path-relative key.
          : stmt.source.replace(/^\.\//, "").split(/[\\/]/).join("/").replace(/\.scrml$/, ".client.js");
        if (stmt.isDefault) {
          // Open Q #3 — no client-side default `.scrml` export exists today;
          // implemented defensively. `default` is the exporter-side key.
          const name: string = stmt.names.join(", ");
          lines.push(`const ${name} = _scrml_modules[${JSON.stringify(moduleKey)}].default;`);
          continue;
        }
        const keptLocal = filterChannelImportSpecifiers(stmt, filePath, ctx.exportRegistry ?? null);
        if (keptLocal.length === 0) continue; // All specifiers are channels — inlined by CHX.
        // g-static-component-import-dead-destructure — drop specifiers that
        // resolve to a user COMPONENT. A cross-file component is inlined into the
        // markup at mount by CE (its `<aside…>` lands in the server HTML), so the
        // dep module registers NO client-side JS binding for it —
        // `buildModuleRegistryFooter` omits it and the registry object is `{}` for
        // a purely-static component. Destructuring it is dead code: `undefined` in
        // a flat layout, but a page-killing `const { X } = undefined` TypeError the
        // moment the dep `<script>` is absent (the composition dep-script strip,
        // g-composition-strip-eats-last-dep-script). We reuse the SAME
        // `exportIsUserComponent` predicate CE uses to decide inlining, so the
        // consumer's skip and CE's inline can never drift. Non-component exports
        // (helpers/values/functions/enums — including the helper imports CE hoists
        // onto a component import so inlined bodies resolve) keep their binding.
        //
        // ⚠ COUPLING NOTE (adversarial review): this drops by a PROXY
        // (component-ness) while `buildModuleRegistryFooter` registers by GROUND
        // TRUTH (`declaredBinding` — an actual scan for a top-level emitted
        // binding). They agree today only because a `user-component` NEVER has a
        // client binding (a PascalCase const — even `Object.freeze(...)` — is
        // classified a component and emits no top-level `const`, so the footer
        // omits it and the value was always `undefined`). IF the compiler ever
        // starts emitting a real client binding for a value-const that is also
        // PascalCase, the footer WILL register it but this filter WOULD still drop
        // it — a silent regression. The drift-proof form is to drop a specifier
        // iff the dep's footer actually omitted it (mirror `declaredBinding` /
        // check membership in the registered set), not re-derive component-ness.
        const depExports = absSource !== null ? (ctx.exportRegistry?.get(absSource) ?? null) : null;
        // #358 — a directly-imported+client-read export const is registered by the
        // dep's footer (its client binding), so it MUST survive the destructure —
        // even when it carries a mis-tag of `category:"user-component"` (an all-caps
        // value const like `DIRECT` is name-classified a component by NR, exactly
        // the drift the coupling note above predicted). `crossFileClientReads[dep]`
        // is the ground-truth set of the dep's export names that get a client
        // binding via cross-file reachability (computed by the SAME seed the dep's
        // footer registration is driven by), so keeping a specifier that is a member
        // of it can NEVER drift from what the footer actually emits. A TRUE static
        // component is never in that set → still dropped (no dead `undefined`
        // destructure, no page-killing `const { X } = undefined` on a stripped dep).
        const depCrossReads = absSource !== null ? (ctx.crossFileClientReads?.get(absSource) ?? null) : null;
        const valueLocal = depExports
          ? keptLocal.filter((s) =>
              !exportIsUserComponent(depExports.get(s.imported) as any) ||
              depCrossReads?.has(s.imported) === true,
            )
          : keptLocal;
        if (valueLocal.length === 0) continue; // every binding is a static component — no client value to read
        const destructuredLocal = valueLocal
          .map((s) => (s.imported === s.local ? s.imported : `${s.imported}: ${s.local}`))
          .join(", ");
        lines.push(`const { ${destructuredLocal} } = _scrml_modules[${JSON.stringify(moduleKey)}];`);
        continue;
      }
      // Non-`.scrml` local imports (`.js` helpers, etc.) keep ES `import` form —
      // these resolve via the bundler / runtime, not the classic-script registry.
      if (stmt.isDefault) {
        const names: string = stmt.names.join(", ");
        lines.push(`import ${names} from ${JSON.stringify(jsSource)};`);
        continue;
      }
      const kept = filterChannelImportSpecifiers(stmt, filePath, ctx.exportRegistry ?? null);
      if (kept.length === 0) continue; // All specifiers are channels — skip emit entirely.
      const names = kept.map((s) => (s.imported === s.local ? s.imported : `${s.imported} as ${s.local}`)).join(", ");
      lines.push(`import { ${names} } from ${JSON.stringify(jsSource)};`);
    }
  }
  for (const { line } of enginePortAliases) lines.push(line);
  lines.push("");
  });

  // Enum toEnum() lookup tables (SPEC §14.4.1)
  const enumLookupLines = clientStage(ctx, "emit-enum-lookup-tables", () => emitEnumLookupTables(fileAST));
  if (enumLookupLines.length > 0) {
    lines.push("// --- enum toEnum() lookup tables (compiler-generated) ---");
    for (const line of enumLookupLines) lines.push(line);
    lines.push("");
  }

  // Enum variant objects — `const Status = Object.freeze({ Loading: "Loading", ... })`
  // Allows `@status = Status.Loading` at runtime (§14.4)
  const enumObjectLines = clientStage(ctx, "emit-enum-variant-objects", () => emitEnumVariantObjects(fileAST));
  if (enumObjectLines.length > 0) {
    lines.push("// --- enum variant objects (compiler-generated) ---");
    for (const line of enumObjectLines) lines.push(line);
    lines.push("");
  }

  // C12 engine substrate — per `<engine for=Type initial=.X>` declaration:
  // (1) static transition table const, (2) auto-declared variant cell init.
  // SPEC §51.0.A-G. Emitted AFTER enum variant objects (so the variant tag
  // names map to defined runtime constants) and BEFORE reactive-wiring +
  // event-wiring (so the engine's auto-declared cell exists before any
  // user-authored code reads `@<varName>`).
  //
  // Direct-write rule= validation hook + `.advance()` method emission +
  // `<onTransition>` hook firing + body rendering are DEFERRED to C13/C14/
  // C15. See `compiler/src/codegen/emit-engine.ts` and the C12 SURVEY
  // (`docs/changes/phase-a1c-step-c12-engine-state-machine-runtime/SURVEY.md`)
  // for the full hand-off contract.
  const engineLines = clientStage(ctx, "emit-engine-substrate", () => emitEngineSubstrate(fileAST, errors));
  if (engineLines.length > 0) {
    lines.push("// --- engine substrate (compiler-generated, §51.0) ---");
    for (const line of engineLines) lines.push(line);
    lines.push("");
  }

  // B17.4 (§51.0.H) — per-engine hook-firing functions + once-flag declarations
  // for `effect=` + `<onTransition>` arms. Emitted AFTER C12's variant cell
  // init (so the cell exists when the function is called) and BEFORE
  // reactive wiring (so write sites can reference the function via JS function
  // hoisting at module-init time). Also covers derived engines (per §51.0.J
  // line 20640 — `<onTransition>` and `effect=` are LEGAL on derived state-
  // children and fire on derived state changes).
  //
  // Tree-shake: when no engine in the file has hooks, this returns an empty
  // array and no section header is emitted. When some engines have hooks and
  // others don't, hookless engines emit no hook-firing function (the wrap
  // emitters at the write-site call sites gate on `enginesWithHooks` /
  // `EngineBindingInfo.hasHooks`).
  // s470-await-residue — the hook bodies are coloured async (§13.8 (i)) against the file's client
  // async facts: the same object installed as the active client emission below.
  const _clientAsyncActive = (() => {
    const _facts = clientAsyncFactsOf(ctx);
    const _resolveFree = freeAsyncResolverFromFacts(_facts);
    return {
      resolveFree: _resolveFree,
      report: (uses: Parameters<typeof jsAsyncUsesErrors>[0], span: unknown) => {
        for (const err of jsAsyncUsesErrors(uses, span, ctx.filePath)) errors.push(err);
      },
      sseFnNames: ctx.routeMap ? _clientSseFnNames(ctx.routeMap, ctx.filePath ?? "") : null,
    };
  })();
  const engineHookLines = clientStage(ctx, "emit-engine-hook-firing-functions", () => emitEngineHookFiringFunctionsForFile(fileAST, _clientAsyncActive));
  if (engineHookLines.length > 0) {
    lines.push("// --- engine hook-firing functions (compiler-generated, §51.0.H) ---");
    for (const line of engineHookLines) lines.push(line);
    lines.push("");
  }
  const enginePortLines = clientStage(ctx, "emit-engine-ports", () => emitEnginePorts(fileAST));
  if (enginePortLines.length > 0) {
    lines.push("// --- engine ports (compiler-generated, §21.8) ---");
    for (const line of enginePortLines) lines.push(line);
    lines.push("");
  }

  // C14 derived engine substrate — per `<engine for=Type derived=expr>` decl:
  // (1) `_scrml_derived_declare` registering a read-only variant cell with
  // a projection closure, (2) one `_scrml_derived_subscribe` per upstream
  // dependency, (3) forced initial `_scrml_derived_get` so init-time
  // E-DERIVED-ENGINE-INITIAL-UNDEFINED throws fire loudly per §51.0.J line
  // 20640 + §34 line 14460.
  //
  // SPEC §51.0.J. Emitted AFTER the C12 (non-derived) engine substrate so
  // any derived engine projecting from a non-derived engine variant cell
  // sees the upstream's initial value during init-time forced eval. NO
  // transition table (rule= rejected at A1b/B16); NO direct-write hook
  // (writes rejected at A1b/B16); NO `.advance()` (derived engines are
  // read-only per §51.0.J). `<onTransition>`/`effect=` firing on derived
  // state-children remains DEFERRED — same parser blocker as C13. See
  // `compiler/src/codegen/emit-engine.ts` C14 section + the C14 SURVEY
  // (`docs/changes/phase-a1c-step-c14-derived-engines/SURVEY.md`).
  const derivedEngineLines = clientStage(ctx, "emit-derived-engine-substrate", () => emitDerivedEngineSubstrateForFile(fileAST));
  if (derivedEngineLines.length > 0) {
    lines.push("// --- derived engine substrate (compiler-generated, §51.0.J) ---");
    for (const line of derivedEngineLines) lines.push(line);
    lines.push("");
  }

  // Phase A10 (S78, 2026-05-10) — engine state-child body render.
  //
  // Emit per-arm render functions + dispatcher per in-scope engine.
  // Render functions are top-level fn decls (JS-hoisted). Dispatcher
  // subscribes to the engine variable via `_scrml_reactive_subscribe`,
  // firing on `set` only — initial-arm HTML emitted by emit-html.ts at
  // the engine's source position is left intact at module init so
  // file-level reactive-wiring can bind to its placeholders.
  //
  // Tree-shake: when no engine has any non-empty arm body, both arrays
  // are empty and no section header emits. The C12/C14 mount-position
  // marker comments are preserved as documented debug aids (Q4 RATIFIED).
  //
  // See SCOPE-AND-DECOMPOSITION.md §3.4 (Option C-prime, RATIFIED) and
  // PHASE-0-SURVEY §7.3 finalized helper signature.
  // s441 — compute the client async facts BEFORE any body-render stage and make
  // them the ACTIVE client emission: the `<each>` row and lift handler emitters
  // (deep call chains with no ctx) color their handlers against them (F5).
  setActiveClientAsync(_clientAsyncActive);
  const c12BodyRender = clientStage(ctx, "emit-engine-body-render", () => emitEngineBodyRenderForFile(fileAST, ctx));
  const c14BodyRender = clientStage(ctx, "emit-derived-engine-body-render", () => emitDerivedEngineBodyRenderForFile(fileAST, ctx));
  // S108 Phase 3 — match-block body render (SPEC §18.0.1). Mirrors C12/C14
  // engine body-render; consumes the variant-source-agnostic
  // `emit-variant-guard.ts` helper. Same tree-shake invariant: when no
  // match-block has any non-empty arm body, returns empty arrays and no
  // emission happens.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { emitMatchBodyRenderForFile } = require("./emit-match.ts") as {
    emitMatchBodyRenderForFile: (fileAST: any, ctx: any) => { renderFunctions: string[]; dispatchers: string[] };
  };
  const matchBodyRender = clientStage(ctx, "emit-match-body-render", () => emitMatchBodyRenderForFile(fileAST, ctx));

  // S130 HU-1 iteration Landing 1 — each-block body render (SPEC §17.X NEW).
  // Mirrors C12/C14 engine body-render + S108 Phase 3 match-block. Same
  // tree-shake invariant: when no each-block has any template + empty
  // content, returns empty arrays and no emission happens.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { emitEachBodyRenderForFile } = require("./emit-each.ts") as {
    emitEachBodyRenderForFile: (fileAST: any, ctx: any) => { renderFunctions: string[]; dispatchers: string[] };
  };
  const eachBodyRender = clientStage(ctx, "emit-each-body-render", () => emitEachBodyRenderForFile(fileAST, ctx));

  const allRenderFns = [...c12BodyRender.renderFunctions, ...c14BodyRender.renderFunctions, ...matchBodyRender.renderFunctions, ...eachBodyRender.renderFunctions];
  // Engine (C12/C14) dispatchers fire here (early, before reactiveLines): their
  // boot ordering is intentional (engine substrate seeds its OWN variant cells
  // via emitEngineSubstrate, not via the user reactiveLines below).
  //
  // MATCH + EACH dispatchers are DEFERRED to after reactiveLines (see
  // matchDispatchers / eachDispatchers below) so the initial dispatch/render
  // sees the source cell's REAL value rather than undefined. For each this was
  // the same-file cell-init crash (change-id each-render-before-cell-init-
  // 2026-06-01); for match the §55.10-L4 case exposed it: a Shape-B `on=`
  // scrutinee reading a synth-derived cell (`@signup.name.errors[0]`) ran its
  // eager `_scrml_effect` before `_scrml_derived_declare("signup.name.errors")`,
  // so the read returned undefined and `[0]` threw. Deferral makes the eager
  // effect's first pass see the declared cell (Shape-A engine matches are
  // subscribe + DOMContentLoaded, so their ordering is unaffected).
  const allDispatchers = [...c12BodyRender.dispatchers, ...c14BodyRender.dispatchers];
  const matchDispatchers = [...matchBodyRender.dispatchers];
  const eachDispatchers = [...eachBodyRender.dispatchers];
  if (allRenderFns.length > 0 || allDispatchers.length > 0 || matchDispatchers.length > 0 || eachDispatchers.length > 0) {
    lines.push("// --- engine + match + each body render (Phase A10, §51.0.D + §18.0.1 + §17.X) ---");
    for (const fn of allRenderFns) {
      lines.push(fn);
      lines.push("");
    }
    for (const disp of allDispatchers) {
      lines.push(disp);
      lines.push("");
    }
  }

  // C15 cross-file engine mount markers — per §21.8 + §51.0.D.
  // For each `<engineVarName/>` use-site in the importer's markup whose
  // source export is `category: "engine"`, emit a mount-position marker
  // comment. The singleton mechanism is the page-shared `_scrml_state`
  // table — exporter's `_scrml_reactive_set("appPhase", ...)` writes to
  // the same map all importers read from. The JS module-import side is
  // already handled by the existing import-rewriter at line 498-514 above
  // (`import { Phase } from './engines.scrml'` → `import { Phase } from
  // "./engines.client.js"`). The `.client.js` import is preserved by the
  // GITI-003 prune (line 869) so the exporter's module-init code runs at
  // page load even when no symbol from the import is referenced in the
  // importer's body.
  //
  // Body rendering at the use-site DOM position is DEFERRED — same parser
  // blocker as C12/C13/C14. The marker documents WHERE the imported
  // engine renders; a follow-on body-render emitter fills the slot.
  //
  // See `compiler/src/codegen/emit-engine.ts` C15 section + the C15 SURVEY
  // (`docs/changes/phase-a1c-step-c15-cross-file-engine-mount/SURVEY.md`).
  const crossFileEngineMountLines = clientStage(ctx, "emit-cross-file-engine-mounts", () =>
    emitCrossFileEngineMountsForFile(fileAST, ctx.exportRegistry ?? null)
  );
  if (crossFileEngineMountLines.length > 0) {
    lines.push("// --- cross-file engine mounts (compiler-generated, §21.8 + §51.0.D) ---");
    for (const line of crossFileEngineMountLines) lines.push(line);
    lines.push("");
  }

  // §4.12.4: Worker instantiation — new Worker() + Promise-based .send()
  //
  // Wire format (see emit-worker.ts): the parent posts `{ id, data }`, the worker
  // replies `{ replyTo, data }`. `.send(data)` resolves with the `data` of the
  // FIRST reply naming its id, so concurrent sends each get their own reply.
  //
  // Nothing here assigns `worker.onmessage`: the reply router is one
  // `addEventListener("message")`, and each `when message from <#name>` /
  // `when error from <#name>` hook (emit-logic.ts) adds its own listener. A
  // send therefore never displaces a declared hook (§46.6: `when message from`
  // SHALL fire on every `send(data)` of the nested program, a reply included),
  // and several hooks on one worker all run, in source order (§46.2).
  if (workerNames && workerNames.length > 0) {
    lines.push("// --- worker instantiation (compiler-generated, §4.12.4) ---");
    lines.push("// To the worker: { id, data }. From the worker: { replyTo, data }; a reply resolves");
    lines.push("// the .send() whose id it names. `when message from` hooks see every message.");
    for (const name of workerNames) {
      const w = `_scrml_worker_${name}`;
      lines.push(`const ${w} = new _scrml_g.Worker(${JSON.stringify(workerBundleFilename(ctx.filePath, name))});`);
      lines.push(`${w}._scrml_next_id = 0;`);
      lines.push(`${w}._scrml_pending = new _scrml_g.Map(); // id -> resolve of an unanswered .send()`);
      lines.push(`${w}.addEventListener("message", function(event) {`);
      lines.push(`  const resolve = ${w}._scrml_pending.get(event.data.replyTo);`);
      lines.push(`  if (resolve) {`);
      lines.push(`    ${w}._scrml_pending.delete(event.data.replyTo);`);
      lines.push(`    resolve(event.data.data);`);
      lines.push(`  }`);
      lines.push(`});`);
      lines.push(`${w}.send = function(data) {`);
      lines.push(`  const id = ++${w}._scrml_next_id;`);
      lines.push(`  return new _scrml_g.Promise(function(resolve) {`);
      lines.push(`    ${w}._scrml_pending.set(id, resolve);`);
      lines.push(`    ${w}.postMessage({ id: id, data: data });`);
      lines.push(`  });`);
      lines.push(`};`);
    }
    lines.push("");
  }

  // @session reactive projection (Option C hybrid)
  if (authMiddlewareEntry) {
    const { loginRedirect } = authMiddlewareEntry;

    // Issue #15 (adopter report, v0.7.0): in a shell/layout app the entry's
    // `app.client.js` is loaded as a classic <script> on EVERY composed page
    // (codegen/index.ts shell-composition). When a page is ITSELF auth-gated
    // its own `*.client.js` is ALSO a classic <script> on that page. Two
    // classic scripts share one global lexical environment, so two top-level
    // `let _scrml_session` / `const session` declarations collided
    // ("Identifier '_scrml_session' has already been declared") and the page
    // never hydrated. Fix: a window-anchored idempotent singleton — the FIRST
    // script to load builds the projection (one `_scrml_session_init()` fetch,
    // one source of truth) and stashes it on `window._scrml_session_projection`;
    // a later script references it instead of re-declaring + re-initializing.
    // `var session` is redeclarable across classic scripts (unlike `let`/`const`)
    // and is the only top-level name the lowered `@session` body reads.
    lines.push("// --- @session reactive projection (compiler-generated) ---");
    lines.push("var session = (typeof _scrml_g.window !== 'undefined' && _scrml_g.window._scrml_session_projection)");
    lines.push("  ? _scrml_g.window._scrml_session_projection");
    lines.push("  : (function () {");
    lines.push("    let _scrml_session = null;");
    lines.push("    async function _scrml_session_init() {");
    lines.push("      try {");
    lines.push("        const resp = await _scrml_g.fetch('/_scrml/session', { credentials: 'include' });");
    lines.push("        if (resp.ok) {");
    lines.push("          _scrml_session = await resp.json();");
    lines.push("        } else {");
    lines.push("          _scrml_session = null;");
    lines.push("        }");
    lines.push("      } catch {");
    lines.push("        _scrml_session = null;");
    lines.push("      }");
    lines.push("    }");
    lines.push("    const session = {");
    lines.push("      get current() { return _scrml_session; },");
    // §40.2 / §39.2.3 (S449, g-session-destroy-route-has-no-csrf-check) — the
    // destroy route is CSRF-gated under `csrf="auto"`, so logout carries the
    // session's synchronizer token and retries ONCE on a 403 (whose Set-Cookie
    // plants the current token), the same shape as `_scrml_fetch_with_csrf_retry`.
    // Self-contained ON PURPOSE rather than a call to that helper: the helper is
    // emitted only for a file with a mutating server fn and only where csrf is on,
    // but this projection is a window singleton any auth page's script may build,
    // and the build mounts ONE destroy handler for the whole app (first module
    // wins, commands/build.js) — so logout must work whichever handler is mounted,
    // gated or not. First try: the first-paint `<meta name="csrf-token">`, else the
    // readable `scrml_csrf` cookie. Retry: the cookie the 403 just planted (the meta
    // may be stale), copied into the meta so later mutations agree.
    lines.push("      async destroy() {");
    lines.push("        const _scrml_cookie_tok = () => { const m = _scrml_g.document.cookie.match(/(?:^|;\\s*)scrml_csrf=([^;]+)/); return m ? _scrml_g.decodeURIComponent(m[1]) : ''; };");
    lines.push("        const _scrml_meta = _scrml_g.document.querySelector ? _scrml_g.document.querySelector('meta[name=\"csrf-token\"]') : null;");
    lines.push("        const _scrml_post = (tok) => _scrml_g.fetch('/_scrml/session/destroy', {");
    lines.push("          method: 'POST',");
    lines.push("          credentials: 'include',");
    lines.push("          headers: tok ? { 'X-CSRF-Token': tok } : {},");
    lines.push("        });");
    // S449 review fix — fail HONESTLY. Only a 2xx clears the projection and
    // redirects: on a final non-2xx (e.g. 403 after the one retry) or a network
    // failure the server session may still be alive, so redirecting to the login
    // page would tell the user they are logged out when they are not (the
    // shared-computer hazard). Instead the projection is left intact and the
    // failure is reported through the scrml client error surface
    // `_scrml_error_boundary_log` (the 'errors' runtime chunk, pulled by the
    // post-emit ERRORS_CHUNK_REFERENCE gate below — the same reporter the
    // server-fn call IIFEs route rejections to). destroy()
    // resolves `true` on logout, `false` on failure; it does not reject, because
    // `onclick=session.destroy()` is wired without a `.catch` and a rejection
    // would be a silent browser-level unhandledrejection.
    lines.push("        let _scrml_resp;");
    lines.push("        try {");
    lines.push("          _scrml_resp = await _scrml_post((_scrml_meta && _scrml_meta.getAttribute('content')) || _scrml_cookie_tok());");
    lines.push("          if (_scrml_resp.status === 403) {");
    lines.push("            const _scrml_fresh = _scrml_cookie_tok();");
    lines.push("            if (_scrml_meta && _scrml_fresh) _scrml_meta.setAttribute('content', _scrml_fresh);");
    lines.push("            _scrml_resp = await _scrml_post(_scrml_fresh);");
    lines.push("          }");
    lines.push("        } catch (_scrml_err) {");
    lines.push("          _scrml_error_boundary_log('session.destroy', _scrml_err);");
    lines.push("          return false;");
    lines.push("        }");
    lines.push("        if (!_scrml_resp.ok) {");
    lines.push("          _scrml_error_boundary_log('session.destroy', new _scrml_g.Error('session.destroy() failed: the server answered ' + _scrml_resp.status + ' — the session was NOT ended'));");
    lines.push("          return false;");
    lines.push("        }");
    lines.push("        _scrml_session = null;");
    lines.push(`        _scrml_g.window.location.href = ${JSON.stringify(loginRedirect)};`);
    lines.push("        return true;");
    lines.push("      },");
    lines.push("    };");
    lines.push("    _scrml_session_init();");
    lines.push("    if (typeof _scrml_g.window !== 'undefined') _scrml_g.window._scrml_session_projection = session;");
    lines.push("    return session;");
    lines.push("  })();");
    lines.push("");
  }

  // CSRF token helper. Emitted on BOTH paths when csrf is enabled:
  //   - baseline (no `<program auth=>`): double-submit cookie the client mints.
  //   - auth (`csrf="auto"` + auth): the server-authoritative session
  //     synchronizer token, delivered to this cookie by the server's 403
  //     Set-Cookie (emit-server.ts) so the single-shot retry can echo it.
  // g-csrf-retry-helper-def-gated (S238): this def was previously gated
  // `!authMiddlewareEntry`, so an auth-path mount emitted the
  // `_scrml_fetch_with_csrf_retry` CALL (emit-functions.ts) without this DEF →
  // `ReferenceError` at load. It now emits whenever `csrfEnabled`.
  if (csrfEnabled) {
    // The §39.2.3 meta tag is emitted exactly for an auth entry with csrf="auto"
    // (codegen/index.ts), the same predicate the server's meta fill uses.
    const _csrfMetaPresent = authMiddlewareEntry?.csrf === "auto";
    lines.push("// --- CSRF token helper (compiler-generated) ---");
    lines.push("function _scrml_get_csrf_token() {");
    // §39.2.3 canonical delivery — PREFER the <meta name="csrf-token"> element the
    // server fills at HTML-composition time with THIS session's synchronizer
    // token. Present synchronously at first paint, so the FIRST mutating POST
    // already carries the right X-CSRF-Token and does NOT 403. Same-origin only:
    // a cross-origin page cannot read our document's meta tag (SOP), so the token
    // never leaks cross-site. Falls back to the cookie (baseline double-submit, or
    // the value planted by a 403 Set-Cookie) and finally to a fresh mint below —
    // the S238 403+retry stays as the fallback when the meta token is absent/stale.
    lines.push("  const _scrml_meta = (typeof _scrml_g.document !== 'undefined' && _scrml_g.document.querySelector) ? _scrml_g.document.querySelector('meta[name=\"csrf-token\"]') : null;");
    lines.push("  const _scrml_meta_token = _scrml_meta && _scrml_meta.getAttribute('content');");
    lines.push("  if (_scrml_meta_token) return _scrml_meta_token;");
    lines.push("  const match = _scrml_g.document.cookie.match(/(?:^|;\\s*)scrml_csrf=([^;]+)/);");
    lines.push("  if (match) return _scrml_g.decodeURIComponent(match[1]);");
    // Issue #2 (parent scrmlTS): bootstrap a same-origin double-submit token
    // when none is present so the FIRST request — read OR write — carries a
    // cookie that matches its X-CSRF-Token header. The baseline server gate only
    // checks cookie===header (both non-empty), so a client-planted token
    // validates on the first POST; no 403 round-trip and no reliance on the
    // mint-on-403 retry (which the write path previously could not recover from).
    // SameSite=Strict keeps the cookie off cross-site requests, so an attacker's
    // forged cross-origin POST sends no cookie and is still rejected — the
    // double-submit CSRF guarantee is preserved. The token is plain
    // (UUID / base36), so we return it directly rather than round-tripping
    // through document.cookie a second time.
    //
    // Auth path (§40.2 synchronizer token): the server is authoritative — the
    // token lives in the session, not this cookie. The bootstrap-minted value
    // does NOT match the session token, so the first mutating POST 403s; the
    // server's 403 Set-Cookie plants the real session token, and the single-shot
    // `_scrml_fetch_with_csrf_retry` retry re-reads it here and succeeds. Once
    // planted, subsequent mutations this session validate on the first try.
    lines.push("  const _scrml_t = (typeof _scrml_g.crypto !== 'undefined' && _scrml_g.crypto.randomUUID) ? _scrml_g.crypto.randomUUID() : (_scrml_g.Date.now().toString(36) + _scrml_g.Math.random().toString(36).slice(2));");
    lines.push("  _scrml_g.document.cookie = `scrml_csrf=${_scrml_t}; Path=/; SameSite=Strict`;");
    lines.push("  return _scrml_t;");
    lines.push("}");
    lines.push("");
    // GITI-010: fetch-with-retry wrapper. Only emitted when at least one
    // CSRF-gated mutating route exists — otherwise the helper would be dead
    // code (an SSE-only file uses EventSource, not fetch).
    let hasMutatingCsrfServerFn = false;
    const routeMap = ctx.routeMap;
    if (routeMap?.functions) {
      for (const [, route] of routeMap.functions) {
        if (!route || route.boundary !== "server") continue;
        const method = route.explicitMethod ?? "POST";
        if (method !== "GET" && method !== "HEAD") {
          hasMutatingCsrfServerFn = true;
          break;
        }
      }
    }
    // S441 review F3 — an auth + `csrf="auto"` page carries the §39.2.3
    // `<meta name="csrf-token">`, and `_scrml_get_csrf_token()` prefers it. When
    // that first-paint token is STALE (the session changed after the page was
    // composed — re-login in another tab, a server restart), the server's CSRF 403
    // plants THIS session's token in the readable `scrml_csrf` cookie, but the
    // retry would re-read the stale meta and 403 again until a reload. Before the
    // one retry, copy the freshly planted cookie token into the meta so the retry
    // (and every later mutation on this page) sends the current token. Emitted only
    // where the meta exists (the baseline double-submit path has no meta tag) and a
    // retry exists to call it (both retry sites — the wrapper below and the
    // Idempotency-Key branch in emit-functions.ts — exist only for a mutating fn).
    if (_csrfMetaPresent && hasMutatingCsrfServerFn) {
      lines.push("// After a CSRF 403: the response planted the current session token in the");
      lines.push("// scrml_csrf cookie; make the meta tag agree so the retry does not resend a stale one.");
      lines.push("function _scrml_csrf_sync_meta_from_cookie() {");
      lines.push("  const _scrml_meta = (typeof _scrml_g.document !== 'undefined' && _scrml_g.document.querySelector) ? _scrml_g.document.querySelector('meta[name=\"csrf-token\"]') : null;");
      lines.push("  if (!_scrml_meta) return;");
      lines.push("  const _scrml_fresh = _scrml_g.document.cookie.match(/(?:^|;\\s*)scrml_csrf=([^;]+)/);");
      lines.push("  if (_scrml_fresh) _scrml_meta.setAttribute('content', _scrml_g.decodeURIComponent(_scrml_fresh[1]));");
      lines.push("}");
      lines.push("");
    }
    if (hasMutatingCsrfServerFn) {
      // Cookie-less first POST receives a 403 with Set-Cookie (server plants
      // a fresh token). We retry exactly once, re-reading document.cookie
      // for the fresh X-CSRF-Token. Single-shot retry — if the second
      // attempt also 403s, it's a real mismatch (stale token, actual CSRF
      // attempt) and propagates to the caller.
      // §20.1 (S473) — ask for a server-side navigate() as a header, not a 302 (server-navigate.ts).
      const _navReqHeader = ctx.serverNavigateOrigins != null ? `, "${NAV_REQUEST_HEADER}": "1"` : "";
      lines.push("async function _scrml_fetch_with_csrf_retry(path, method, body) {");
      lines.push("  let _scrml_resp = await _scrml_g.fetch(path, {");
      lines.push("    method,");
      lines.push(`    headers: { "Content-Type": "application/json", "X-CSRF-Token": _scrml_get_csrf_token()${_navReqHeader} },`);
      lines.push("    body,");
      // #1664 fix round 1 (MED-1) — tag a network failure at its source (emit-functions.ts).
      lines.push(`  })${FETCH_NETWORK_FAILURE_TAG};`);
      lines.push("  if (_scrml_resp.status === 403) {");
      if (_csrfMetaPresent) lines.push("    _scrml_csrf_sync_meta_from_cookie();");
      lines.push("    _scrml_resp = await _scrml_g.fetch(path, {");
      lines.push("      method,");
      lines.push(`      headers: { "Content-Type": "application/json", "X-CSRF-Token": _scrml_get_csrf_token()${_navReqHeader} },`);
      lines.push("      body,");
      lines.push(`    })${FETCH_NETWORK_FAILURE_TAG};`);
      lines.push("  }");
      lines.push("  return _scrml_resp;");
      lines.push("}");
      lines.push("");
    }
  }

  // §20.1 (S473) — the fetch stubs below follow a server function that ended with navigate().
  if (ctx.serverNavigateOrigins != null) {
    for (const l of clientFollowNavHelperLines(ctx.serverNavigateOrigins)) lines.push(l);
  }

  // Emit fetch stubs, CPS wrappers, and client-boundary function bodies
  const { lines: fnLines, fnNameMap } = clientStage(ctx, "emit-functions", () => emitFunctions(ctx));
  for (const line of fnLines) lines.push(line);

  // GH #263 — emit module-level `export const`/`export let` VALUE bindings that
  // CLIENT-EMITTED USER code (the fn bodies emitted just above, client top-level
  // reactive wiring, markup interpolations) closes over. Runs BEFORE the
  // registry footer so a directly-imported export const, once declared here, is
  // picked up by the footer's `declaredBinding` probe and registered too. The
  // reachability gate is AST-precise (real identifier nodes in client user
  // code), NEVER a text scan — a server-only const never enters the client
  // bundle (§14.8). See emitReferencedModuleExportConstLines.
  const moduleExportConstLines = clientStage(ctx, "emit-module-export-consts", () => emitReferencedModuleExportConstLines(ctx, lines));
  for (const line of moduleExportConstLines) lines.push(line);

  // known-gaps-#6 (S152) — cross-file module registry footer (Approach B,
  // §21.3). Emitted AFTER all fn/enum/const decls so every exported binding is
  // already declared. Empty for files NOT imported by another .scrml in the
  // compile unit (single-file apps, leaf pages) — the 'modules' runtime chunk
  // tree-shakes out in that case (see detectRuntimeChunks). The `post-fn-name-
  // mangle` pass below does NOT corrupt this footer: property keys are followed
  // by `:` (outside the mangle lookahead) and values are the final emitted names.
  const moduleFooterLines = clientStage(ctx, "emit-module-registry-footer", () => buildModuleRegistryFooter(ctx, fnNameMap, lines));
  for (const line of moduleFooterLines) lines.push(line);

  // Emit top-level logic statements and CSS variable bridge
  const reactiveLines = clientStage(ctx, "emit-reactive-wiring", () => emitReactiveWiring(ctx));
  for (const line of reactiveLines) lines.push(line);

  // §55.10-L4 (msgchain-render-wiring-2026-07-03): the `<match>` dispatchers are
  // emitted HERE, AFTER reactiveLines, for the same reason as the each deferral
  // below. A Shape-B `on=` scrutinee (a complex/indexed expression, not a bare
  // `@cell`) uses an EAGER `_scrml_effect` that runs its first pass immediately;
  // when the scrutinee reads a cell declared in reactiveLines (e.g. the derived
  // synth cell in `<match for=ValidationError on=@signup.name.errors[0]>`), an
  // early emission read undefined and the `[0]` index threw. Deferring lets the
  // eager effect's first pass see the declared cell. Shape-A engine matches are
  // subscribe + DOMContentLoaded, so their behaviour is order-independent.
  if (matchDispatchers.length > 0) {
    lines.push("");
    lines.push("// --- match body-render dispatchers (deferred post-cell-init, §18.0.1) ---");
    for (const disp of matchDispatchers) {
      lines.push(disp);
      lines.push("");
    }
  }

  // each-render-before-cell-init-2026-06-01: the `<each>` dispatchers (initial
  // `_scrml_each_render_NN()` + `_scrml_effect_static(...)`) are emitted HERE,
  // AFTER reactiveLines, NOT up in the render-fn block above. reactiveLines holds
  // the same-file cell-init (`_scrml_reactive_set("items", _scrml_deep_reactive(...))`),
  // so deferring the each dispatchers lets the FIRST `_scrml_each_render_NN()` read
  // the real collection value instead of undefined. The emit-each guard +
  // `_scrml_reconcile_list` Array.isArray guard are belt-and-suspenders for the
  // residual case (cell init in a LATER module via import, or no init at all).
  if (eachDispatchers.length > 0) {
    lines.push("");
    lines.push("// --- each body-render dispatchers (deferred post-cell-init, §17.X) ---");
    for (const disp of eachDispatchers) {
      lines.push(disp);
      lines.push("");
    }
  }

  // §51.0.E (S198 — Approach F A-leg) — runtime-cell hydration construction.
  // `initial=@cell` engines DEFER their construction set to HERE (after
  // emitReactiveWiring) so the snapshot reads the referenced cell's REAL value
  // (its `@cell = init` line ran first), not undefined — the each-render-before-
  // cell-init ordering precedent. Emitted BEFORE the onTimeout/onIdle initial-
  // arms + opener effects (which observe the constructed state). The set is
  // guard-free (hydration is construction, not transition) and carries a
  // decoder-boundary runtime guard (E-ENGINE-INITIAL-INVALID-VARIANT). Tree-
  // shake: empty unless an engine declares `initial=@cell`.
  const engineHydrationLines = clientStage(ctx, "emit-engine-cell-hydration-inits", () => emitEngineCellHydrationInitsForFile(fileAST));
  if (engineHydrationLines.length > 0) {
    lines.push("");
    lines.push("// --- engine runtime-cell hydration (deferred post-cell-init, §51.0.E) ---");
    for (const line of engineHydrationLines) lines.push(line);
  }

  // §52 (S199 — the E-leg) — server-authoritative REACTIVE hydration. A
  // `server=@source` engine subscribes to a server-owned source cell and
  // re-hydrates GUARD-FREE on every change (the server is the authority asserting
  // truth); client moves stay guarded transitions (the engine remains writable).
  // Emitted alongside the A-leg hydration (after emitReactiveWiring so the
  // initial read sees the source's real value). The §38 server-push composes for
  // free — a pushed source-cell change fires the same subscription. Tree-shake:
  // empty unless an engine declares `server=@source`.
  const engineServerHydrationLines = clientStage(ctx, "emit-engine-server-source-hydrations", () => emitEngineServerSourceHydrationsForFile(fileAST));
  if (engineServerHydrationLines.length > 0) {
    lines.push("");
    lines.push("// --- engine server-authoritative reactive hydration (§52, E-leg) ---");
    for (const line of engineServerHydrationLines) lines.push(line);
  }

  // A5-4 (§51.0.M) — Initial-arm for engines with <onTimeout>. Emitted AFTER
  // emitReactiveWiring so the user reactive cells (which a computed-form
  // <onTimeout after=${@var}<unit>/> may read at arm time) are initialized
  // first. Tree-shake: empty when no engine in the file has <onTimeout>.
  const engineInitArmLines = clientStage(ctx, "emit-engine-initial-arms", () => emitEngineInitialArmsForFile(fileAST));
  if (engineInitArmLines.length > 0) {
    lines.push("");
    lines.push("// --- engine onTimeout initial-arms (compiler-generated, §51.0.M) ---");
    for (const line of engineInitArmLines) lines.push(line);
  }

  // §51.0.H Form 3 (S148, Insight 33 Fork C1) — boot-only opener effect=.
  // Emitted AFTER the onTimeout/onIdle initial-arms (ordering ruling ii): the
  // variant cell inits (emitEngineSubstrate), the <onIdle> watchdog arms
  // (engineInitArmLines above), THEN the opener effect fires here \u2014 LAST
  // among the module-init engine steps. Boot-only: emitted on the module-init
  // path exactly once; re-entering initial= later does NOT re-run it. Any
  // cross-variant write inside it is an ordinary transition that resets the
  // watchdog per §51.0.R rule 2 (falls out of the standard write rewrite \u2014
  // no watchdog reset is special-cased for the boot edge). Tree-shake: empty
  // when no engine declares an opener effect=.
  // s441 — the file's server-fn names (the SAME file-filtered set the §6.7.4
  // `when` body uses) so a server call in the effect body is awaited in place.
  const engineOpenerEffectLines = clientStage(ctx, "emit-engine-opener-effects", () =>
    emitEngineOpenerEffectsForFile(fileAST, ctx.routeMap ? _clientServerFnNames(ctx.routeMap, ctx.filePath ?? "") : null,
      // s470-action-body-await — the async-coloured client helpers, awaited the same way.
      ctx.routeMap ? (clientAsyncFactsOf(ctx).asyncFnNames ?? null) : null));
  if (engineOpenerEffectLines.length > 0) {
    lines.push("");
    lines.push("// --- engine opener effect= boot-init effects (compiler-generated, §51.0.H Form 3) ---");
    for (const line of engineOpenerEffectLines) lines.push(line);
  }

  // Emit ref= and bind:/class: directive wiring.
  //
  // §17.1 Phase 2 (S301) — wrapped in a ROOT-SCOPED, RE-INVOKABLE function.
  // emitBindings acquires each element with `(root || document).querySelector`, so
  // calling it with `document` (immediately below) is the original boot emission
  // and calling it with a just-mounted `if=` subtree binds THAT subtree. Without
  // this, an `<input bind:value=@x>` inside an `if=` was wired once at boot against
  // a document that could not see it (the subtree lives in an inert <template>) and
  // then never again — a silent typed-input loss the moment `if=` stopped being a
  // display toggle. Deliberately NOT registered as a soft-nav rehydrator: the
  // rehydrator would re-attach listeners to elements that still carry the ones from
  // boot. Its effects go through `_scrml_mount_track`, a no-op outside a mount.
  const bindingLines = clientStage(ctx, "emit-bindings", () => emitBindings(ctx));
  if (bindingLines.length > 0) {
    lines.push("// --- ref= / bind: / class: wiring; re-invoked per if= mount with the mounted root ---");
    lines.push("function _scrml_bind_rewire(_scrml_root) {");
    for (const line of bindingLines) lines.push(line);
    lines.push("}");
    lines.push("_scrml_bind_rewire(_scrml_g.document);");
    lines.push("");
  }

  // Emit event handler wiring and reactive display wiring
  const eventLines = clientStage(ctx, "emit-event-wiring", () => emitEventWiring(ctx, fnNameMap));
  for (const line of eventLines) lines.push(line);

  // §20.8.3 link-boost (i27) — wire the delegated document-level click listener
  // that intercepts internal <a href> clicks into the §20.8.2 soft-nav engine.
  // Gated on this file being a <program> shell with an <outlet> (the SAME
  // structural signal soft-nav keys on); the runtime fn lives in the 'utilities'
  // chunk (detectRuntimeChunks pulls it on the same gate). The listener is
  // delegated on `document`, so it survives every <outlet> swap without re-wiring.
  //
  // S239 HIGH — emitted HERE (after `eventLines`, in its OWN DOMContentLoaded
  // handler), NOT up in reactiveLines. The author's delegated onclick handlers
  // register inside emitEventWiring's DOMContentLoaded block (registered at eval
  // time, above this line); registering the link-boost DOMContentLoaded handler
  // AFTER it means, when DOMContentLoaded fires, the author's click delegation is
  // added FIRST and link-boost's SECOND. Both are document bubble-phase
  // listeners firing in registration order, so an author `event.preventDefault()`
  // has already run by the time link-boost's `if (e.defaultPrevented) return;`
  // top-guard checks — confirm-before-nav / validate-then-nav / client-intercept
  // links now win. (A plain DOMContentLoaded wrapper, mirroring the author path,
  // is deliberate: a readyState fast-path would re-run link-boost immediately in
  // the after-ready case and re-introduce the ordering bug.)
  if (fileHasOutlet(fileAST)) {
    lines.push("");
    lines.push("// --- §20.8.3 link-boost: delegated <a href> soft-nav click interception (i27) ---");
    lines.push("// Registered LAST (after the author onclick delegation) so an author");
    lines.push("// event.preventDefault() is visible to link-boost's defaultPrevented guard.");
    lines.push("// { once: true }: DOMContentLoaded fires once per document — auto-remove so");
    lines.push("// the registration can never re-fire stale on a longer-lived document.");
    lines.push("_scrml_g.document.addEventListener('DOMContentLoaded', function() { _scrml_link_ensure_click(); }, { once: true });");
  }

  // §65.6 (css-wave1 round-4) — the runtime theme-switch reflection. Emitted
  // AFTER the reactive cell inits (top of the bundle) so `_scrml_effect`'s
  // registration read sees the cell's initial value → the first-paint variant.
  const themeSwitchNodes: any[] = (fileAST as any)?.ast?.nodes ?? (fileAST as any)?.nodes ?? [];
  const themeReflectLines = clientStage(ctx, "emit-theme-switch", () => emitThemeSwitchReflection(themeSwitchNodes));
  if (themeReflectLines.length > 0) {
    lines.push("");
    lines.push("// --- §65.6 theme-switch reflection (compiler-generated) ---");
    for (const line of themeReflectLines) lines.push(line);
  }

  // Emit type decode table + runtime reflect when encoding is enabled
  // and runtime meta blocks exist (§47.2, tree-shaking per §47.2.3)
  if (encodingCtx?.enabled && hasRuntimeMetaBlocks(fileAST)) {
    lines.push("");
    lines.push("// --- type decode table (§47.2) ---");
    lines.push(clientStage(ctx, "emit-decode-table", () => emitDecodeTable(encodingCtx)));
    lines.push(clientStage(ctx, "emit-runtime-reflect", () => emitRuntimeReflect()));
    lines.push("");
  }

  // Post-process to mangle function call sites.
  //
  // Negative lookbehind `(?<!\.)` excludes property-access positions: the user's
  // fn `toggle()` must NOT rewrite `classList.toggle(...)`, `arr.forEach(...)`,
  // etc. Those are DOM / stdlib method calls on runtime values, unrelated to
  // the user symbol.
  //
  // Bug D (6nz inbound 2026-04-20): user fn `toggle()` → `_scrml_toggle_7`
  // corrupted the compiler-generated `classList.toggle("active", ...)` emitted
  // by the `class:active=@active` binding template. Any user fn sharing a name
  // with a DOM method (toggle, add, remove, append, replace, forEach, ...) hit
  // this bug silently.
  //
  // Bug I (adopter inbound 2026-04-22): user fn `lines()` corrupted
  // `n . lines` in record literal values because the emitter outputs
  // spaces around `.`, so the fixed-width `(?<!\.)` lookbehind saw a
  // space instead of a dot. Extended to variable-length `(?<!\.\s*)`.
  //
  // g-spread (2026-06-10): the plain `(?<!\.\s*)` lookbehind ALSO rejected
  // a spread-call callee — in `[...makeList()]` the third spread `.` directly
  // precedes `makeList`, so the rename was skipped and the user name leaked
  // (runtime ReferenceError; the mangled decl exists but the bare name does
  // not). The lookbehind now rejects ONLY a GENUINE member-access dot — a `.`
  // that is itself preceded by an identifier-char / `)` / `]` (`x.foo`,
  // `f().foo`, `a[0].foo`). A spread's operative dot is preceded by another
  // `.`, not an identifier-char, so `...foo` renames while `x.foo` does not.
  // The trailing call/statement lookahead `(?=\s*[(;,}\]\n)]|$)` is unchanged.
  // §20.6 — POST-EMIT `log` chunk gate. The location-transparent log()
  // builtin lowers to a `_scrml_log(...)` call ONLY when it actually fired
  // (not shadowed by a user `log`, not production-stripped). Scanning the
  // emitted body for the helper call is the exact, leak-proof signal: a
  // shadowed or stripped build emits no `_scrml_log(` and so omits the chunk
  // (the prod bundle then carries zero _scrml_log bytes — F4=A). The runtime
  // placeholder slot is still empty here, so this scans only emitted code.
  for (const { port, line } of enginePortAliases) {
    if (!lines.some((l) => typeof l === "string" && l !== line && l.includes(port))) lines.splice(lines.indexOf(line), 1);
  }

  for (const _ln of lines) {
    if (typeof _ln === "string" && _ln.includes("_scrml_log(")) {
      ctx.usedRuntimeChunks.add("log");
      break;
    }
  }

  // §52.8 — POST-EMIT `ssr` chunk gate. The B-substrate seed helpers
  // (_scrml_ssr_seed_apply / _scrml_ssr_seeded) are referenced ONLY when a
  // server-authority cell is present (emit-reactive-wiring emits the seed-apply
  // call + the per-fetch seed-skip guards). Scanning the emitted body for the
  // helper prefix is the exact signal — a non-server-authority page emits no
  // `_scrml_ssr_` reference and ships without the chunk (minimal-runtime).
  for (const _ln of lines) {
    if (typeof _ln === "string" && _ln.includes("_scrml_ssr_")) {
      ctx.usedRuntimeChunks.add("ssr");
      break;
    }
  }

  // GITI-036 (2026-07-15) — POST-EMIT reference gate for the PRECG-presence-
  // walker-gated helpers (`equality` / `reset`).
  //
  // Root cause: the `equality` and `reset` chunks are gated by the AST-cached
  // `hasEqualityExpr` / `hasResetExpr` flags (see the O(1) gates near the top of
  // `detectRuntimeChunks`). Those flags are computed at PRECG time by
  // `compute-pgo-flags.ts` (`detectEqualityExprPresence` / `detectResetExprPresence`),
  // which walk the AST looking for a `binary` (`==`/`!=`) / `reset-expr` NODE.
  // But a `<match>` arm body is stored RAW at TAB and only lowered to ExprNodes
  // at CG time (`emit-match.ts` caches the lowered arms on `__scrmlCachedArms`).
  // When a `==` (or a `reset`) lives inside such a deferred arm body — e.g.
  // `${ d.scope == "empty" ? <p/> : "" }` inside a `<Loaded(d)>` arm that also
  // carries an `<each>` — no `binary`/`reset-expr` node exists at PRECG, so the
  // presence-walker returns false and the chunk is tree-shaken out. The CG-time
  // lowering then emits `_scrml_structural_eq(` into `*.client.js`, leaving a
  // dangling reference → `ReferenceError: _scrml_structural_eq is not defined`
  // on every reactive re-dispatch of that arm (giti GITI-036).
  //
  // Fix: scan the EMITTED client body (ground truth — immune to any AST-shape
  // drift) for the helper CALL, exactly as the `log` / `ssr` gates above do, and
  // seed the defining chunk when present. This mirrors the server path
  // (`emit-server.ts` `emitted.includes("_scrml_structural_eq(")`), which never
  // had the bug because it inlines helpers by post-emit scan rather than an
  // AST-shape gate.
  //
  // Reference-GATED (over-inclusion guard): a page that emits no `_scrml_structural_eq(`
  // / `_scrml_reset(` reference seeds nothing, so an `==`-free / reset-free page
  // still tree-shakes these chunks out. The runtime placeholder slot is still
  // empty at this point (spliced below), so this scans ONLY emitted client code,
  // never the chunk's own recursive self-reference.
  //
  // `_scrml_structural_eq` is empirically confirmed (GITI-036). `_scrml_reset`
  // shares the identical root cause (same PRECG presence-walker, same deferred-
  // arm lowering) and is covered defensively — the reference gate makes it a
  // no-op for every build that does not actually emit a `_scrml_reset(` call.
  //
  // GH #234 (2026-07-28) — `<errors of=.../>` extends the SAME table with a
  // REFERENCE-form entry. The C11 errors-element wiring (emit-event-wiring.ts)
  // never CALLS `_scrml_message_for` directly: it captures it as a VALUE behind
  // a typeof guard —
  //   `const messageForFn_x = (typeof _scrml_message_for === "function") ? ... : stub;`
  // — so a call-form (`_scrml_message_for(`) entry would not have matched. The
  // `messages` chunk that DEFINES it was gated only on a state-decl validator
  // carrying an inline override (see the `state-decl` case above, whose comment
  // still described the `<errors of=>` trigger as "future, C11"), so an
  // `<errors>` page with no inline override shipped the reference with no
  // definition.
  //
  // Why the typeof guard did not save it: `_scrml_message_for` is a
  // CELL_SCOPE_ACCESSOR, so the post-hoc chunk-namespace rename
  // (cell-accessor-rename.ts) rewrites BOTH occurrences — including the one
  // inside `typeof` — to `_scrml_cs_message_for`, and the chunk prologue ALWAYS
  // defines that wrapper. The guard therefore always took the "true" branch and
  // the ReferenceError fired inside the wrapper body, at the top of
  // `_scrml_boot` — aborting boot before ANY event handler bound (adopter
  // symptom: a login form that issues zero network requests while every server
  // route is green).
  //
  // Entries match as SUBSTRINGS: a trailing `(` pins a call site, a bare name
  // also catches a value / `typeof` reference. This is exact for the bare-name
  // entry either way — `_scrml_cs_message_for` does NOT contain
  // `_scrml_message_for` as a substring, and this scan runs BEFORE the rename
  // pass (which happens at bundle assembly in index.ts).
  // S458 2a-fix F3 — the hoisted §53 judges this client calls, appended BEFORE the
  // helper-chunk scan below (a judge may call `_scrml_url_shape_ok`, whose chunk
  // that scan gates). Function declarations: they hoist within the chunk scope.
  {
    const _judgeDefs = judgeDefinitionsFor(lines.join("\n"));
    if (_judgeDefs) lines.push("", _judgeDefs);
  }
  // The post-emit reference gates (module-level POST_EMIT_HELPER_CHUNK_GATES +
  // gateChunksByEmittedReference, above generateClientJs). S461 moved the table to
  // module level so the SAME gates also run over the final client body (end of this
  // function).
  gateChunksByEmittedReference(lines, ctx.usedRuntimeChunks);
  // S461 — close the dependency edges again: the post-emit gates above add
  // chunks (reset, ssr, urlguard, ...) AFTER `detectRuntimeChunks` already ran
  // `applyChunkDependencies`, and those chunks carry edges of their own.
  applyChunkDependencies(ctx.usedRuntimeChunks);

  // ss27-4 (runtime-minimality) — POST-EMIT tree-shake of client-SAFE stdlib
  // runtime chunks used ONLY in server code. A `scrml:NAME` capability lowers
  // to `const { ... } = _scrml_stdlib.NAME;` at emit-imports and lights up the
  // `stdlib-NAME` runtime chunk in `detectRuntimeChunks` purely from IMPORT
  // PRESENCE. When every bound name is referenced ONLY inside a server-fn body,
  // the GITI-003 / ss19 #5 post-prune (below) strips the lowered read LINE from
  // client.js — but the chunk (which defines `_scrml_stdlib.NAME`) still ships,
  // leaving `_scrml_stdlib.NAME` defined-but-unused dead weight in the client
  // runtime. `emitFunctions` above already lowered server-fn bodies to fetch
  // stubs, so the emitted `lines` here are the SAME ground-truth client body
  // ss19 #5 keys on: a bound name's absence from the body (excluding its own
  // lowered read decl) proves it is server-only. Pruning `ctx.usedRuntimeChunks`
  // HERE — before BOTH the per-file embed splice (`assembleRuntime` below) and
  // the cross-file shared-runtime union (index.ts) — tree-shakes the dead chunk
  // from both runtime-assembly paths with a single deletion.
  //
  // Consistency with ss19 #5: gated on `!ctx.testMode` so the chunk and the
  // lowered read LINE are pruned together (in testMode BOTH are kept, so the
  // surviving read resolves against a shipped chunk; in real builds BOTH go).
  //
  // Conservative — never over-strip a chunk a client reference needs:
  //   * only modules with an active `stdlib-NAME` chunk AND a lowered read line
  //     are candidates;
  //   * a bound LOCAL name present anywhere in the client body keeps the chunk;
  //   * a direct `_scrml_stdlib.NAME` access keeps the chunk (defensive — the
  //     lowering always destructures, but a future direct-access emitter would
  //     still need the chunk).
  if (!ctx.testMode) {
    clientStage(ctx, "prune-server-only-stdlib-chunks", () => {
      const chunks = ctx.usedRuntimeChunks;
      let anyStdlibChunk = false;
      for (const c of chunks) { if (c.startsWith("stdlib-")) { anyStdlibChunk = true; break; } }
      if (!anyStdlibChunk) return;

      const strLines: string[] = lines.filter((ln: any) => typeof ln === "string");
      // Lowered stdlib read: `const { a, b: c } = _scrml_stdlib.<mod>;` (mirrors
      // the ss19 #5 `stdlibRe` shape — one emitted line per `scrml:` import).
      const readRe = /^\s*const\s+\{([^}]*)\}\s*=\s*_scrml_stdlib\.([A-Za-z_$][A-Za-z0-9_$]*)\s*;?\s*$/;
      const moduleNames = new Map<string, string[]>();
      const readLineIdx = new Set<number>();
      for (let i = 0; i < strLines.length; i++) {
        const m = readRe.exec(strLines[i]);
        if (!m) continue;
        readLineIdx.add(i);
        const mod = m[2];
        if (!chunks.has(`stdlib-${mod}`)) continue;
        // Each destructure entry is `local` or `imported: local`; client code
        // reads the LOCAL (post-`:`) binding.
        const locals = m[1]
          .split(",")
          .map((s) => s.trim().split(":").pop()!.trim())
          .filter(Boolean);
        moduleNames.set(mod, (moduleNames.get(mod) ?? []).concat(locals));
      }
      if (moduleNames.size === 0) return;

      // Client body view: every emitted line EXCEPT the lowered read decls, so a
      // bound name is never counted as used by its own declaration. String
      // literals are masked (maskStringLiteralSpans) so a stdlib name appearing
      // only inside a display label — `"call hashPassword on the server"` — is
      // not misread as a genuine client use that keeps a server-only chunk
      // (g-prune-server-only-stdlib-chunks-keeps-chunk-on-textual-occurrence).
      const body = maskStringLiteralSpans(
        strLines.filter((_, i) => !readLineIdx.has(i)).join("\n"),
      );

      for (const [mod, locals] of moduleNames) {
        // Defensive: a direct `_scrml_stdlib.<mod>` registry access keeps the chunk.
        const directRe = new RegExp(`_scrml_stdlib\\.${escapeRegex(mod)}(?![\\w$])`, "");
        if (directRe.test(body)) continue;
        const usedInClient = locals.some((name) => {
          // Same member-access + word-boundary lookbehind as ss19 #5 (g-spread):
          // a genuine `obj.NAME` member access does not count; a spread call
          // `...NAME` does.
          const useRe = new RegExp(
            `(?<![A-Za-z0-9_$)\\]]\\s*\\.\\s*)(?<![\\w$])${escapeRegex(name)}(?![\\w$])`,
            "",
          );
          return useRe.test(body);
        });
        if (!usedInClient) chunks.delete(`stdlib-${mod}`);
      }
    });
  }

  // PGO P3.B (S102) — splice the assembled runtime into the placeholder slot
  // reserved at the top of generateClientJs. By this point all emit-* walks
  // have run and tagged their AST-shape-derived chunks; the chunk set is now
  // final.
  // s457 3a — E-EVENT-UNBOUND on the listeners of the FINAL text, run right
  // after the user-fn rename (below): a reference to a user `function event`
  // has been rewritten to its encoded name by then, in every position, so a
  // free `event` that remains is unbound by definition — no file-wide
  // stand-down (S458 review (c)). See codegen/listener-event-check.ts.
  const runEventUnboundCheck = (code: string) => clientStage(ctx, "event-unbound-check", () => {
    for (const e of eventUnboundErrors(code, filePath, fnNameMap)) errors.push(e);
  });
  const runtimeSource = clientStage(ctx, "assemble-runtime", () => assembleRuntime(ctx.usedRuntimeChunks));
  let clientCode: string;
  if (fnNameMap && fnNameMap.size > 0) {
    clientCode = clientStage(ctx, "post-fn-name-mangle", () => {
      // PGO P3.A: collapse the per-name regex loop into a single alternation
      // pass. The original loop ran one regex over the entire client buffer
      // for each user function — O(names * bufferSize) on a buffer that
      // grows linearly with project size. The combined regex makes a single
      // O(bufferSize) sweep.
      //
      // Alternation rules:
      //   * Names are sorted by length DESC so longer names match before
      //     prefixes (e.g. `fooBar` wins against `foo`). Word boundaries
      //     would already prevent `foo` from matching inside `fooBar`, but
      //     sorting also guards against future name shapes where a name
      //     happens to be a prefix of another at a word boundary.
      //   * The member-access lookbehind `(?<![A-Za-z0-9_$)\]]\s*\.\s*)`
      //     and the call/statement lookahead `(?=\s*[(;,}\]\n)]|$)` are
      //     shared by every name; see the g-spread note above for why the
      //     lookbehind rejects only a genuine member dot (not a spread dot).
      //   * A single capture group around the alternation lets the
      //     replacer recover the matched name and look up its mangled form
      //     via the fnNameMap.
      const sortedNames = [...fnNameMap.keys()].sort(
        (a, b) => b.length - a.length,
      );
      const alternation = sortedNames.map(escapeRegex).join("|");
      const combinedRegex = new RegExp(
        `(?<![A-Za-z0-9_$)\\]]\\s*\\.\\s*)\\b(${alternation})\\b(?=\\s*[(;,}\\]\\n)]|$)`,
        "g",
      );
      // 6nz Bug Z (S144): the mangle is a raw-string regex pass with no
      // string-literal awareness, so a declared name occurring INSIDE a
      // `"..."` / `'...'` / backtick literal (or a comment) was rewritten —
      // silently corrupting displayed content (e.g. the editor string
      // `"handleKey(e)"` became `"_scrml_handleKey_3(e)"`). Fence the replace
      // through rewriteCodeSegments (the shared string/regex/comment-aware
      // splitter, code-segments.ts) so it applies ONLY to code segments;
      // string literals, regex literals, and comments pass through verbatim.
      // Real call sites in CODE position still mangle (the regex itself is
      // preserved bit-for-bit — only its INPUT is now the code-only view).
      const rewriteNames = (codeSeg: string): string =>
        codeSeg.replace(
          combinedRegex,
          (_match, name: string) => fnNameMap.get(name) ?? _match,
        );

      // g-mangler-scope-blind-shorthand-key-rename (S325) — the SECOND fenced
      // region. `{get, post, put, del, patch}` is not a run of ordinary
      // references: each identifier is simultaneously a PROPERTY NAME and a
      // value reference, and the alternation renamed both halves at once —
      //
      //   before: const inner = wrapped || {_scrml_get_2, _scrml_post_3, …}
      //
      // so `inner.get(...)` was `undefined`, with no syntax error and no
      // diagnostic. A pure fence would only trade that silent wrong for a
      // ReferenceError on a now-free `get`, so an OBJECT LITERAL is EXPANDED
      // instead — `get` becomes `get: _scrml_get_2`, which keeps the object's
      // public shape AND resolves to the real function.
      //
      // ⚠ ONLY the object-literal case is acted on, and that LIMIT is
      // deliberate. `classifyBraceGroup` can also recognise a destructuring
      // `binding-pattern`, and an earlier revision of this fix emitted those
      // verbatim. The S239 adversarial review showed that to be a HALF-REPAIR:
      // fencing the pattern while the pass still rewrites the uses those
      // bindings SHADOW in the same scope leaves the bindings dead and the calls
      // resolving to the module-level function —
      //
      //     const src = { get: (x) => "src-get" + x }
      //     const { get } = src            // fenced → `get` binds src.get
      //     return get(1)                  // still mangled → _scrml_get_3(1)
      //
      // which turns a LOUD TypeError (the unfenced emission destructures a
      // property that does not exist) into a SILENT wrong answer — the exact
      // failure class the object-literal half exists to remove. Repairing a
      // binding pattern honestly needs a scope model, which belongs to the
      // mangler-RETIREMENT arc this work sits under, not here. So a binding
      // pattern keeps today's behaviour verbatim, exactly like an undecidable
      // group: narrowing on a half-model is how a coverage hole gets opened.
      //
      // MEASURED before building: 10 sites, in exactly ONE corpus source
      // (`stdlib/http/index.scrml`, which does not compile), out of 1551 named
      // rewrites over 1878 sources. With only the object-literal branch acting,
      // the number of sites this pass STOPS REWRITING is ZERO — every site it
      // touches is still rewritten, just as the property VALUE not the KEY.
      const rewriteCodeSegment = (codeSeg: string): string => {
        const regions = findObjectShorthandRegions(codeSeg);
        if (regions.length === 0) return rewriteNames(codeSeg);
        const out: string[] = [];
        let cursor = 0;
        for (const region of regions) {
          if (region.kind !== "object-literal") continue; // see the LIMIT above
          // ECMA-262 B.3.1 (__proto__ Property Names in Object Initializers):
          // ONLY the `PropertyName : AssignmentExpression` form with the name
          // `__proto__` sets [[Prototype]]; the SHORTHAND form creates an
          // ordinary own property. So expanding `{ __proto__ }` to
          // `{ __proto__: X }` is NOT semantics-preserving — the own key
          // disappears and the object starts inheriting from X (measured: own
          // keys 2 -> 1 and `typeof o.call` "undefined" -> "function").
          //
          // The whole REGION is skipped rather than just the one name, because
          // leaving a BARE `__proto__` shorthand next to expanded siblings would
          // strand it as a free reference — and that is ENGINE-DEPENDENT
          // (measured: node silently binds the global object's prototype, bun
          // throws a TypeError). Skipping the region reproduces the pre-fix
          // emission exactly, which is the only option that adds no new shape.
          if (region.names.includes("__proto__")) continue;
          // Only a group that actually holds a name this pass would rewrite is
          // worth touching; anything else is left to the ordinary path so this
          // cannot change emission for code it has no business touching.
          if (!region.names.some((n) => fnNameMap.has(n))) continue;
          out.push(rewriteNames(codeSeg.slice(cursor, region.start)));
          const group = codeSeg.slice(region.start, region.end);
          out.push(
            group.replace(
              /[A-Za-z_$][A-Za-z0-9_$]*/g,
              (name) => {
                const encoded = fnNameMap.get(name);
                return encoded === undefined ? name : `${name}: ${encoded}`;
              },
            ),
          );
          cursor = region.end;
        }
        out.push(rewriteNames(codeSeg.slice(cursor)));
        return out.join("");
      };

      const regexMangle = (segment: string): string =>
        rewriteCodeSegments(segment, rewriteCodeSegment);
      // g-user-function-named-id-breaks-click-dispatch-s457 — the rename is
      // SCOPE-AWARE: only a reference no enclosing scope binds (i.e. one that
      // means the user's top-level function) is renamed, in the same syntactic
      // positions as the regex above. The regex is kept only for a segment that
      // does not parse, so an already-invalid buffer compiles exactly as before.
      // See codegen/fn-name-rename.ts.
      const mangle = (segment: string): string =>
        renameUserFnRefsScoped(segment, fnNameMap) ?? regexMangle(segment);
      // g-embed-runtime-ships-mangled-runtime-identifiers (S325) — the runtime
      // slot is COMPILER-OWNED text and a user fn name must never reach it.
      // The mangle is a whole-buffer text pass, so before this fence a user
      // `fn log()` rewrote the runtime's own `_scrml_replay(name, log, endIdx)`
      // PARAMETER (followed by `,`, so inside the lookahead set) while its
      // body's `log.length` reads (followed by `.`, outside it) stayed put —
      // a runtime function silently rewired to a free variable. Inert in the
      // DEFAULT pipeline, which slices the runtime back off in codegen/index.ts
      // and ships it as its own file; under `--embed-runtime` the corrupted
      // text SHIPS.
      //
      // The fix is REGION EXCLUSION, not another lookaround: splice the runtime
      // in only AFTER the rewrite, so the fenced region is never part of the
      // rewrite input at all. Everything downstream of this stage still sees
      // the identical assembled buffer it saw before.
      return joinAroundRuntimeSlot(lines, runtimeInsertIndex, runtimeSource, mangle);
    });
    runEventUnboundCheck(clientCode);

    // GITI-001 (giti inbound 2026-04-20): `@data = serverFn(args)` emits
    // `_scrml_reactive_set("data", _scrml_fetch_serverFn_N(args));` — storing
    // the UNAWAITED Promise. Readers then see `[object Promise]` instead of
    // the resolved value. Wrap each such statement in an async IIFE that
    // awaits the fetch stub before setting the reactive. Scoped by fnNameMap
    // so only server-fn call sites (fetch stubs / CPS wrappers) are touched.
    clientStage(ctx, "post-server-fn-iife-wrap", () => {
    // §6.7.7 — body-form `<request id="R">${ @cell = serverFn() }</>` settle
    // machine. The body's reactive-assign lowers to the same
    // `_scrml_reactive_set("cell", stub(...))` this pass wraps in an async IIFE;
    // when "cell" is a request-body cell we instead emit the FULL loading/data/
    // error/stale settle machine that mutates the hoisted `_scrml_request_<R>`
    // state object (declared in emit-reactive-wiring's hoist pass). Peter #20:
    // the state object was declared but never mutated — reads were live but the
    // WRITES were absent, so `.loading` stuck `true`, `.data`/`.error` stayed
    // `null`, and a non-2xx body landed in the cell as success. The stub itself
    // now throws on a non-`{__scrml_error}` non-2xx (emit-functions.ts), so a
    // transport/host failure routes to `.error` here, never the success cell.
    const requestBodyCells: Map<string, RequestBodyCell> = collectRequestBodyCells(fileAST);
    const requestDerivedNames: Set<string> = requestBodyCells.size > 0 ? collectDerivedVarNames(fileAST) : new Set<string>();
    // A request-body cell's mount-fetch is emitted ONCE at module-init (before
    // the DOMContentLoaded wiring), so it is the FIRST occurrence in the client.
    // Convert only that first occurrence per request id; any later reassignment
    // of the same cell (e.g. an event handler) stays a plain cell-set IIFE so we
    // never redeclare the fetch fn / seq / mounted vars.
    const convertedRequestCells = new Set<string>();
    // Emit the §6.7.7 settle machine as a statement-position replacement for the
    // plain `_scrml_reactive_set(cell, stub(args))` cell-set. `nameArg` is the
    // JS source of the cell key (a `"cell"` string literal for a request body).
    const emitRequestSettleMachine = (
      info: RequestBodyCell,
      nameArg: string,
      call: string,
    ): string => {
      const R = info.requestId;
      const stateVar = `_scrml_request_${R}`;
      const seqVar = `${stateVar}_seq`;
      const mountedVar = `${stateVar}_mounted`;
      const fetchFn = `${stateVar}_fetch`;
      const lines: string[] = [];
      lines.push(`var ${seqVar} = 0;`);
      lines.push(`var ${mountedVar} = true;`);
      lines.push(`async function ${fetchFn}() {`);
      lines.push(`  var _scrml_seq = ++${seqVar};`);
      lines.push(`  ${stateVar}.loading = true;`);
      lines.push(`  ${stateVar}.error = null;`);
      lines.push(`  if (${stateVar}.data !== null) { ${stateVar}.stale = true; }`);
      lines.push(`  try {`);
      lines.push(`    var _scrml_data = await ${call};`);
      lines.push(`    if (!${mountedVar} || _scrml_seq !== ${seqVar}) return;`);
      // Populate the assigned cell BEFORE `.data` so a `<#R>.data`-truthy render
      // that reads the cell (`if=<#R>.data > ${@cell.field}`) sees a populated
      // cell — avoids a 1-mutation intermediate-render window. `.loading` flips
      // false LAST so the canonical §6.7.7 else-branch (gated on `!.loading` /
      // `!.error`, reading the cell) also renders with the cell already set.
      lines.push(`    _scrml_reactive_set(${nameArg}, _scrml_data);`);
      lines.push(`    ${stateVar}.data = _scrml_data;`);
      lines.push(`  } catch (_scrml_e) {`);
      lines.push(`    if (!${mountedVar} || _scrml_seq !== ${seqVar}) return;`);
      lines.push(`    ${stateVar}.error = _scrml_e;`);
      lines.push(`  }`);
      lines.push(`  ${stateVar}.loading = false;`);
      lines.push(`  ${stateVar}.stale = false;`);
      lines.push(`}`);
      lines.push(`${stateVar}.refetch = ${fetchFn};`);
      lines.push(`_scrml_register_cleanup(function() { ${mountedVar} = false; });`);
      if (info.depsVars.length > 0) {
        // Re-fetch on any declared/inferred `@var` dependency change (§6.7.7).
        // The reads inside the effect establish the reactive subscription; the
        // effect also fires once on registration → the mount fetch.
        //
        // The fetch itself runs UNTRACKED (S444). Its synchronous prologue — up
        // to the first `await` — reads `${stateVar}.data` (the stale check) and
        // evaluates the call's ARGUMENTS. Tracked, the first read subscribed the
        // effect to its own result (every settle re-fired it: an endless refetch
        // loop), and the argument reads added the body's `@var`s as deps even
        // under an explicit `deps=[…]`, which §6.7.7 says "overrides inference".
        // A DERIVED dep is read through requestDepReadLines' untracked settle so
        // one upstream write re-fires the fetch once, not 2x (S444 review).
        lines.push(`_scrml_effect(function() {`);
        lines.push(...requestDepReadLines(info.depsVars, requestDerivedNames, "_scrml_deps"));
        lines.push(`  if (${mountedVar}) _scrml_untracked(${fetchFn});`);
        lines.push(`});`);
      } else {
        lines.push(`${fetchFn}();`);
      }
      return lines.join("\n");
    };
    // ss41 (g-auto-await-error-arm-dead-promise-check) — string-aware matching
    // `}` finder for the error-arm relocation below. An `!{}` arm body may carry
    // `{`/`}` inside a string literal (e.g. an error message), so a naive
    // brace counter would mis-balance. Mirrors rewrite.ts `findMatchingBrace`:
    // returns the index OF the matching close brace (caller slices `+ 1`).
    const findMatchingBrace = (str: string, openPos: number): number => {
      let depth = 1;
      let j = openPos + 1;
      let inStr: string | null = null;
      while (j < str.length && depth > 0) {
        const ch = str[j];
        if (inStr === null) {
          if (ch === '"' || ch === "'" || ch === "`") inStr = ch;
          else if (ch === "{") depth++;
          else if (ch === "}") depth--;
        } else {
          if (ch === "\\") {
            j++;
          } else if (ch === inStr) {
            inStr = null;
          }
        }
        if (depth > 0) j++;
      }
      return depth === 0 ? j : -1;
    };
    // g-request-body-client-wrapper-unawaited-one-shot (S444) — the callee set is
    // every ASYNC-COLORED function, not only the server stubs. A client fn that
    // reaches a server fn (`function wrap(q) { return suggest(q) }`) is emitted
    // `async` by the same coloring (`clientAsyncFactsOf` — the analysis the
    // E-ASYNC-FN-ESCAPES-AS-VALUE / sync-callback checks consult), so a
    // module-init `_scrml_reactive_set("hits", _scrml_wrap_8(…))` stored a
    // PROMISE in the cell. For a `<request>` body it also skipped the §6.7.7
    // settle machine below — no fetch fn, no seq, no dep effect, `.loading`
    // stuck `true`. Keyed by SOURCE name (fnNameMap's key), so a user name that
    // merely looks like a stub is never swept in.
    const asyncClientFnNames = clientAsyncFactsOf(ctx).asyncFnNames ?? new Set<string>();
    for (const [sourceName, mangledName] of fnNameMap) {
      if (!/^_scrml_(fetch|cps)_/.test(mangledName) && !asyncClientFnNames.has(sourceName)) continue;
      // Match _scrml_reactive_set("NAME", <mangledName>( ... );) at statement level.
      // Body args may themselves contain `(`; count parens to find the matching close.
      const setHead = "_scrml_reactive_set(";
      let i = 0;
      const parts: string[] = [];
      while (i < clientCode.length) {
        const setIdx = clientCode.indexOf(setHead, i);
        if (setIdx < 0) {
          parts.push(clientCode.slice(i));
          break;
        }
        // Locate the "," separating name and value.
        let depth = 1;
        let j = setIdx + setHead.length;
        while (j < clientCode.length && depth > 0) {
          if (clientCode[j] === "," && depth === 1) break;
          if (clientCode[j] === "(") depth++;
          else if (clientCode[j] === ")") depth--;
          j++;
        }
        if (j >= clientCode.length || clientCode[j] !== ",") {
          parts.push(clientCode.slice(i, setIdx + setHead.length));
          i = setIdx + setHead.length;
          continue;
        }
        const nameArg = clientCode.slice(setIdx + setHead.length, j);
        // Skip whitespace after the comma.
        let valStart = j + 1;
        while (valStart < clientCode.length && /\s/.test(clientCode[valStart])) valStart++;
        // Value must begin with the mangled fetch-stub call. Tolerate whitespace
        // between the callee and its `(`: the escape-hatch string lowering can emit
        // a spaced `stub ( )` (e.g. a mount body carrying a paren-bearing regex that
        // breaks clean tokenization), which the old tight `stub(` match missed — so
        // the DIRECT reactive-set value went un-awaited (a bare Promise bound into
        // the cell, fail-OPEN §13.2; g-onmount-...-escape-hatch-string-path). The
        // AST pass (injectServerCallAwaitsViaAst) deliberately SKIPS this direct
        // value expecting THIS matcher to lift it, so a miss here is the only guard.
        //
        // U1 (dpa-020) — ABSORB an emitter-supplied `await`. emit-expr's
        // `isClientServerFnCall` now awaits a client server call AT THE CALL SITE,
        // so inside an async client fn this value arrives as `await <stub>(…)`
        // rather than the bare `<stub>(…)` this matcher was written against.
        // Without this skip the matcher missed, and the site silently LOST the
        // `.catch(… → _scrml_error_boundary_log)` arm below — reintroducing the
        // exact browser-level `unhandledrejection` silent drop that ss32-item-1
        // added it to kill (the enclosing handler calls the fn WITHOUT a `.catch`).
        // Consuming the prefix keeps THIS pass the owner of the reactive-set-RHS
        // position and re-emits its canonical IIFE form, so output is
        // BYTE-IDENTICAL to pre-U1 for this shape — which is exactly what U1's
        // definition of done requires of the no-tail case. U1's gain is in the
        // positions this pass never reached (receiver-tail, nested-argument, and
        // the `emitFnShortcutBody` path).
        //
        // s441 (g-cell-assign-server-call-fired-detached) — the ABSORB above was
        // the bug. The emitter's `await` is its PROOF that the host is async and
        // the position await-legal (`isClientServerFnCall` gates on
        // `clientAsyncBody` + `peerAwaitable`), and re-emitting the site as a
        // DETACHED IIFE threw that sequencing away: the next statement read the
        // pre-fetch value and two successive writes raced. `emitterAwaited`
        // records the proof; every branch below honors it by awaiting IN PLACE.
        // The IIFE survives only where the emitter could NOT await (a module-init
        // statement of a classic script, a sync host) — the case it was built for.
        let emitterAwaited = false;
        // s470-await-residue fix round 1 (F5) — a latest-wins async hook body wraps each resume point
        // as `_scrml_hook_live(await stub(…))` (js-async-analysis `colorAsyncActionBody`): the same
        // emitter-awaited site, its guard kept in every rewrite below.
        const LIVE = "_scrml_hook_live(";
        let liveWrap = false;
        if (clientCode.slice(valStart, valStart + LIVE.length) === LIVE) {
          let p = valStart + LIVE.length;
          while (p < clientCode.length && /\s/.test(clientCode[p])) p++;
          if (clientCode.slice(p, p + 5) === "await" && /\s/.test(clientCode[p + 5] ?? "")) { liveWrap = true; valStart = p; }
        }
        if (clientCode.slice(valStart, valStart + 5) === "await" &&
            /\s/.test(clientCode[valStart + 5] ?? "")) {
          emitterAwaited = true;
          valStart += 5;
          while (valStart < clientCode.length && /\s/.test(clientCode[valStart])) valStart++;
        }
        if (clientCode.slice(valStart, valStart + mangledName.length) !== mangledName) {
          parts.push(clientCode.slice(i, setIdx + setHead.length));
          i = setIdx + setHead.length;
          continue;
        }
        let callOpen = valStart + mangledName.length;
        while (callOpen < clientCode.length && /\s/.test(clientCode[callOpen])) callOpen++;
        if (clientCode[callOpen] !== "(") {
          parts.push(clientCode.slice(i, setIdx + setHead.length));
          i = setIdx + setHead.length;
          continue;
        }
        // Walk through the call args to find its matching `)`.
        let cdepth = 1;
        let k = callOpen + 1;
        while (k < clientCode.length && cdepth > 0) {
          if (clientCode[k] === "(") cdepth++;
          else if (clientCode[k] === ")") cdepth--;
          if (cdepth === 0) break;
          k++;
        }
        if (k >= clientCode.length) {
          parts.push(clientCode.slice(i, setIdx + setHead.length));
          i = setIdx + setHead.length;
          continue;
        }
        // k is the index of the closing `)` of the call. The outer
        // _scrml_reactive_set should close right after.
        let outerClose = k + 1;
        while (outerClose < clientCode.length && /\s/.test(clientCode[outerClose])) outerClose++;
        if (liveWrap) {
          // The `_scrml_hook_live(` close comes first, then the reactive set's.
          if (clientCode[outerClose] !== ")") {
            parts.push(clientCode.slice(i, setIdx + setHead.length));
            i = setIdx + setHead.length;
            continue;
          }
          outerClose++;
          while (outerClose < clientCode.length && /\s/.test(clientCode[outerClose])) outerClose++;
        }
        if (clientCode[outerClose] !== ")") {
          parts.push(clientCode.slice(i, setIdx + setHead.length));
          i = setIdx + setHead.length;
          continue;
        }
        let stmtEnd = outerClose + 1;
        // S84 fix-lift-async-iife-paren: detect statement vs expression context.
        // The original `_scrml_reactive_set(name, fetchStub(args))` may appear in
        // EXPRESSION position (e.g. inside `el.textContent = await (...)` at
        // emit-event-wiring.ts:826/854/855 — markup that renders an `@var = serverFn()`
        // assignment). Always appending a trailing `;` to the IIFE wrap there
        // produces invalid `await ((async () => ...)();)` — a `;)` token sequence.
        // Preserve the trailing `;` only if the source had one (statement context).
        const hadTrailingSemi = clientCode[stmtEnd] === ";";
        if (hadTrailingSemi) stmtEnd++;
        const args = clientCode.slice(callOpen + 1, k);

        // ss41 (g-auto-await-error-arm-dead-promise-check) — restore the `!{}`
        // error arm for a reactive-server assignment. A `@cell = serverFn() !{ ... }`
        // is emitted by emit-logic.ts §19.4.3 as the guarded-expr shape:
        //     let <resultVar> = _scrml_reactive_set("cell", stub(args)); <init_set...>;
        //     if (<resultVar> && <resultVar>.__scrml_error) { <arm dispatch> }
        // The arm dispatch reads `<resultVar>.__scrml_error` / `.variant` / `.data`
        // expecting the RESOLVED server envelope. But once this stage lifts the
        // `await` into an async IIFE, `<resultVar>` captures the IIFE's PROMISE,
        // not the envelope, so `.__scrml_error` is always falsy and the arm is
        // DEAD CODE (the user's `!{}` handler never fires). Relocate the guard +
        // arm INSIDE the IIFE, after the await, reading the resolved value, with a
        // happy-path `else` that performs the reactive set. The `<resultVar>`
        // genVar name is REUSED as the in-IIFE `let` (s441: an arm assigns it), so the existing arm body
        // (which reads `<resultVar>.variant` / `.data`) is relocated verbatim — no
        // rewrite of the arm interior is needed. ss32's `.catch` is retained as
        // the safety net for a genuine non-envelope rejection.
        //
        // Discriminator: only the error-arm shape carries the `let <resultVar> = `
        // prefix + a trailing `if (<resultVar> && <resultVar>.__scrml_error) {`
        // (the genVar uniquely ties the two, surviving the intervening
        // `_scrml_init_set`). The plain no-`!{}` reactive-server assignment has
        // NO such prefix and falls through to the ss32 form below (byte-identical),
        // as does the expression-position wrap (no `let` prefix there either).
        {
          const prefixSeg = clientCode.slice(i, setIdx);
          const letMatch = prefixSeg.match(
            /(\blet\s+([A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?)$/,
          );
          if (letMatch) {
            const resultVar = letMatch[2];
            const letStart = setIdx - letMatch[1].length;
            const ifNeedle = `if (${resultVar} && ${resultVar}.__scrml_error) {`;
            const ifStart = clientCode.indexOf(ifNeedle, stmtEnd);
            if (ifStart >= 0) {
              const braceOpen = ifStart + ifNeedle.length - 1;
              const closeIdx = findMatchingBrace(clientCode, braceOpen);
              if (closeIdx >= 0) {
                // Statements between the matched assignment and the `if` (e.g. the
                // `_scrml_init_set(...)` lazy-initializer) stay OUTSIDE the IIFE.
                const interveningText = clientCode.slice(stmtEnd, ifStart);
                const ifBlock = clientCode.slice(ifStart, closeIdx + 1);
                parts.push(clientCode.slice(i, letStart));
                // s441 (S435 ruling "lift" on g-failable-cell-load-fire-and-
                // forget-stale-read-dead-return) — in an async host, await IN
                // PLACE: the statements after the handler see the resolved cell,
                // and an arm's `return` (or the no-wildcard `else { return R; }`
                // escalation) returns from the AUTHOR's function, not from an
                // IIFE nobody awaits. The success path still writes the cell only
                // in the `else`, so a handled failure never lands the error
                // envelope in the cell. `let`, not `const`: a value-form arm
                // assigns its recovery value to `<resultVar>`.
                if (emitterAwaited || /\bawait\s+$/.test(letMatch[1])) {
                  // Re-indent the relocated block to the `let` line's own indent
                  // (the multi-line guarded-expr arrives with only its first line
                  // indented by the enclosing function emitter).
                  const lineStart = clientCode.lastIndexOf("\n", letStart - 1) + 1;
                  const indent = /^[ \t]*/.exec(clientCode.slice(lineStart, letStart))![0];
                  const inPlace =
                    `let ${resultVar} = ${liveWrap ? "_scrml_hook_live(" : ""}await ${mangledName}(${args})${liveWrap ? ")" : ""};` +
                    interveningText +
                    `${ifBlock} else {\n` +
                    `  _scrml_reactive_set(${nameArg}, ${resultVar});\n` +
                    `}`;
                  parts.push(
                    inPlace
                      .split("\n")
                      .map((l, idx) => (idx === 0 || l.length === 0 ? l : indent + l))
                      .join("\n"),
                  );
                  i = closeIdx + 1;
                  continue;
                }
                const indentedIf = ifBlock
                  .split("\n")
                  .map((l) => (l.length ? "  " + l : l))
                  .join("\n");
                parts.push(
                  `(async () => {\n` +
                    `  let ${resultVar} = await ${mangledName}(${args});\n` +
                    `${indentedIf} else {\n` +
                    `    _scrml_reactive_set(${nameArg}, ${resultVar});\n` +
                    `  }\n` +
                    `})().catch(_scrml_async_err => _scrml_error_boundary_log(${nameArg}, _scrml_async_err));`,
                );
                parts.push(interveningText);
                i = closeIdx + 1;
                continue;
              }
            }
          }
        }

        // §6.7.7 — body-form `<request>` settle machine. When the target cell is
        // a request-body cell (and this is its first, module-init occurrence, in
        // statement position), replace the plain cell-set IIFE with the full
        // loading/data/error/stale machine that drives `_scrml_request_<R>`. The
        // machine's own try/catch routes a thrown fetch (a non-2xx surfaced by the
        // stub) to `.error` and leaves the success cell untouched (§6.7.7 failure
        // contract); success sets both `.data` and the cell.
        //
        // s441 — never for an emitter-awaited site: that proof means the site is
        // inside an async FUNCTION body (a later reassignment, e.g. a refresh
        // handler), not the body's module-init mount fetch. Function bodies are
        // emitted BEFORE module-init statements, so without this gate such a
        // reassignment was the "first occurrence" and the whole settle machine
        // (`var` decls, a nested fetch fn, a cleanup registration) was spliced
        // into the author's function while the real mount fetch stayed plain.
        if (hadTrailingSemi && !emitterAwaited && requestBodyCells.size > 0) {
          let cellKey: string | null = null;
          try {
            const parsed = JSON.parse(nameArg.trim());
            if (typeof parsed === "string") cellKey = parsed;
          } catch {
            cellKey = null;
          }
          const reqInfo = cellKey !== null ? requestBodyCells.get(cellKey) : undefined;
          if (reqInfo && !convertedRequestCells.has(reqInfo.requestId)) {
            convertedRequestCells.add(reqInfo.requestId);
            parts.push(clientCode.slice(i, setIdx));
            parts.push(emitRequestSettleMachine(reqInfo, nameArg, `${mangledName}(${args})`));
            i = stmtEnd;
            continue;
          }
        }

        // s441 (g-cell-assign-server-call-fired-detached, §13.2 "The compiler SHALL
        // insert `await` at every call site where a server-generated fetch call is
        // made") — the emitter already awaited this call in an async host, so the
        // site is ALREADY correct: `_scrml_reactive_set(name, await stub(args))`.
        // Leave it byte-for-byte as emitted. A rejection now propagates out of the
        // author's function at the call site — exactly as `const a = serverFn()`
        // in the same body always has — and the statements after it do not run
        // on a stale value. (The detached IIFE below logged the rejection and let
        // the function carry on as if the write had happened.)
        if (emitterAwaited) {
          parts.push(clientCode.slice(i, stmtEnd));
          i = stmtEnd;
          continue;
        }

        parts.push(clientCode.slice(i, setIdx));
        // ss32-item-1 (flogence S15 residual) — error arm for the auto-await IIFE.
        // The bare floating IIFE `(async () => ...)()` is catch-less: a rejected
        // fetch/CPS stub (the plain `_scrml_fetch_*` stub has NO try/catch — a
        // network failure or a malformed-JSON `.json()` rejects its promise)
        // escaped to a browser-level `unhandledrejection` (a SILENT drop with no
        // scrml error surface). Attach a `.catch` that routes the rejection through
        // the scrml-level uncaught surface (`_scrml_error_boundary_log`, the same
        // loud non-swallowing typed reporter the errorBoundary catch uses at
        // emit-event-wiring.ts:1320 — it accepts a raw host throw OR a typed
        // `{ __scrml_error, ... }` envelope, so no separate normalization is
        // needed). `_scrml_error_boundary_log` lives in the 'errors' runtime
        // chunk, which the post-emit ERRORS_CHUNK_REFERENCE gate (below) pulls
        // for exactly the files that emit this reference, so it never dangles.
        //
        // The `.catch(...)` sits on the IIFE CALL — valid in BOTH statement
        // position (`(...)().catch(...);`) and expression position (preserving the
        // S84 `;)`-hazard fix: `await ((...)().catch(...))`). The happy path is
        // byte-identical except the appended `.catch`. (The `!{}`-carrying error-arm
        // form is handled by the ss41 relocation branch above; this is the plain
        // no-`!{}` reactive-server assignment.)
        parts.push(`(async () => _scrml_reactive_set(${nameArg}, await ${mangledName}(${args})))().catch(_scrml_async_err => _scrml_error_boundary_log(${nameArg}, _scrml_async_err))${hadTrailingSemi ? ";" : ""}`);
        i = stmtEnd;
      }
      clientCode = parts.join("");
    }
    clientCode = deferSyncGuardedCellWrites(clientCode, findMatchingBrace);
    clientCode = routeTransportGuards(clientCode, transportGuards(), fnNameMap);
    });

    // GITI-026 (giti inbound 2026-05-30): SSE reactive binding `@cell = gen()`.
    // The naive emit is `_scrml_reactive_set("cell", _scrml_sse_X(args))` plus a
    // `_scrml_init_set("cell", () => _scrml_sse_X(args))` reset thunk — both of
    // which STORE the returned EventSource object in the cell and pass NO
    // message callback, so stream events never reach the cell (it is forever
    // the EventSource). The fetch await-IIFE wrap above is WRONG for streams
    // (an EventSource is not awaitable and produces many values over time).
    // Instead: seed the cell to absence and SUBSCRIBE via the stub's trailing
    // message callback, routing every event to `_scrml_reactive_set`.
    //   reactive_set(N, sse_X(args))      -> reactive_set(N, null);
    //                                         sse_X(args, d => reactive_set(N, d));
    //   init_set(N, () => sse_X(args))    -> init_set(N, () => {
    //                                          sse_X(args, d => reactive_set(N, d));
    //                                          return null; });
    // (null is the canonical JS absence representation — §42.5/§42.8; the render
    // path treats null/undefined identically as `not`.)
    //
    // GITI-035 (seed-survives): the null-seed / null-returning-thunk above is
    // correct ONLY when the cell is bound SOLELY by `@N = gen()`. When the cell
    // ALSO has a declaration seed — `<N> = { ... }` emits a prior
    // `_scrml_reactive_set("N", <seed>)` (value) + `_scrml_init_set("N", ...)`
    // (reset thunk) — that seed MUST own the value until the first SSE event.
    // Re-seeding to `null` clobbers the typed seed and crashes a synchronous
    // `@N.<field>` render on initial paint; the null-returning reset thunk both
    // re-clobbers on reset and double-subscribes. So each `build` below is passed
    // `hasPriorForCell` (a prior same-head set for THIS cell exists earlier in the
    // module): when true, the reactive_set form emits ONLY the subscription and the
    // init_set form is suppressed (the declaration seed/thunk owns those slots).
    clientStage(ctx, "post-sse-reactive-bind", () => {
    for (const [, mangledName] of fnNameMap) {
      if (!/^_scrml_sse_/.test(mangledName)) continue;
      const callPrefix = `${mangledName}(`;

      // Generic walker: find `<setHead>"NAME", <valuePrefix><callPrefix>ARGS)<tail>`
      // and rebuild it via `build(nameArg, args)`. setHead/valuePrefix/tail let
      // us share the paren-matching logic between the reactive_set and init_set
      // forms.
      const rewriteForm = (
        setHead: string,
        valuePrefix: string,
        build: (nameArg: string, args: string, hasPriorForCell: boolean) => string,
      ): void => {
        let i = 0;
        const out: string[] = [];
        while (i < clientCode.length) {
          const setIdx = clientCode.indexOf(setHead, i);
          if (setIdx < 0) { out.push(clientCode.slice(i)); break; }
          // Find the comma separating NAME from the value (depth-aware).
          let depth = 1;
          let j = setIdx + setHead.length;
          while (j < clientCode.length && depth > 0) {
            if (clientCode[j] === "," && depth === 1) break;
            if (clientCode[j] === "(") depth++;
            else if (clientCode[j] === ")") depth--;
            j++;
          }
          if (j >= clientCode.length || clientCode[j] !== ",") {
            out.push(clientCode.slice(i, setIdx + setHead.length));
            i = setIdx + setHead.length;
            continue;
          }
          const nameArg = clientCode.slice(setIdx + setHead.length, j);
          let valStart = j + 1;
          while (valStart < clientCode.length && /\s/.test(clientCode[valStart])) valStart++;
          // Value must begin with the (optional) prefix then the sse-stub call.
          if (clientCode.slice(valStart, valStart + valuePrefix.length) !== valuePrefix) {
            out.push(clientCode.slice(i, setIdx + setHead.length));
            i = setIdx + setHead.length;
            continue;
          }
          let callStart = valStart + valuePrefix.length;
          while (callStart < clientCode.length && /\s/.test(clientCode[callStart])) callStart++;
          if (clientCode.slice(callStart, callStart + callPrefix.length) !== callPrefix) {
            out.push(clientCode.slice(i, setIdx + setHead.length));
            i = setIdx + setHead.length;
            continue;
          }
          // Walk the stub call args to its matching `)`.
          let cdepth = 1;
          let k = callStart + callPrefix.length;
          while (k < clientCode.length && cdepth > 0) {
            if (clientCode[k] === "(") cdepth++;
            else if (clientCode[k] === ")") cdepth--;
            if (cdepth === 0) break;
            k++;
          }
          if (k >= clientCode.length) {
            out.push(clientCode.slice(i, setIdx + setHead.length));
            i = setIdx + setHead.length;
            continue;
          }
          // After the stub-call close, consume the rest of the outer set call
          // (the closing `)` of reactive_set/init_set, plus — for init_set — the
          // arrow-body close) and the trailing `;`.
          let outerClose = k + 1;
          // valuePrefix carries any `() => ` arrow head; the arrow body here is a
          // single expression, so the next non-space char is the outer `)`.
          while (outerClose < clientCode.length && /\s/.test(clientCode[outerClose])) outerClose++;
          if (clientCode[outerClose] !== ")") {
            out.push(clientCode.slice(i, setIdx + setHead.length));
            i = setIdx + setHead.length;
            continue;
          }
          let stmtEnd = outerClose + 1;
          if (clientCode[stmtEnd] === ";") stmtEnd++;
          const args = clientCode.slice(callStart + callPrefix.length, k);
          // GITI-035: does this cell already carry a declaration-emitted set/thunk
          // of the SAME shape EARLIER in the emitted module (a `<cell> = seed` seed
          // for the reactive_set form, or its reset init-thunk for the init_set
          // form)? If so, the SSE rewrite must NOT introduce a null value — the seed
          // owns the pre-first-event value and MUST survive until the first stream
          // event. Scan strictly before this match for a prior same-head set for
          // this exact cell name (`nameArg` carries its own quotes, so the probe is
          // cell-specific and encoding-agnostic). A cell bound ONLY via `@cell =
          // gen()` (no separate `<cell>` seed) has no prior — GITI-026's original
          // null-seed path is preserved for it.
          const hasPriorForCell =
            clientCode.lastIndexOf(`${setHead}${nameArg},`, setIdx - 1) >= 0;
          out.push(clientCode.slice(i, setIdx));
          out.push(build(nameArg, args, hasPriorForCell));
          i = stmtEnd;
        }
        clientCode = out.join("");
      };

      const subscribe = (nameArg: string, args: string): string => {
        const callArgs = args.trim().length > 0
          ? `${args}, (_scrml_d) => _scrml_reactive_set(${nameArg}, _scrml_d)`
          : `(_scrml_d) => _scrml_reactive_set(${nameArg}, _scrml_d)`;
        return `${mangledName}(${callArgs})`;
      };

      // Form 1: the init-time `_scrml_reactive_set("N", sse_X(args));`.
      // GITI-035: if the cell ALSO carries a declaration seed (`<N> = {...}` emits
      // a prior `_scrml_reactive_set("N", <seed>)`), emit ONLY the subscription —
      // the seed owns the value until the first SSE event, so re-seeding to `null`
      // here would CLOBBER the typed seed and crash a synchronous `@N.<field>`
      // render on initial paint. When there is NO prior seed (the cell is bound
      // solely by `@N = gen()`, GITI-026's original form), seed the cell to absence
      // (canonical JS `null` per SPEC §42.5/§42.8 — the runtime treats
      // null/undefined identically; `null` avoids W-CG-UNDEFINED-INTERP) then
      // subscribe.
      rewriteForm("_scrml_reactive_set(", "", (nameArg, args, hasPriorForCell) =>
        hasPriorForCell
          ? `${subscribe(nameArg, args)};`
          : `_scrml_reactive_set(${nameArg}, null);\n${subscribe(nameArg, args)};`,
      );
      // Form 2: the reset thunk `_scrml_init_set("N", () => sse_X(args));`.
      // GITI-035: if the cell ALSO carries a declaration init-thunk (a prior
      // `_scrml_init_set("N", ...)`), SUPPRESS the SSE reset thunk entirely. That
      // declaration thunk already re-seeds the cell correctly on `reset(@N)` and
      // remains the last-registered thunk for this cell; the SSE reset thunk would
      // (a) `return null`, re-clobbering the seed on reset, and (b) re-subscribe,
      // DOUBLING the live SSE subscription. When there is NO prior init-thunk,
      // keep the reset thunk: re-subscribe (side-effect) and return absence (null)
      // so reset re-seeds the cell rather than storing the EventSource object.
      rewriteForm("_scrml_init_set(", "() =>", (nameArg, args, hasPriorForCell) =>
        hasPriorForCell
          ? ``
          : `_scrml_init_set(${nameArg}, () => { ${subscribe(nameArg, args)}; return null; });`,
      );
    }
    });
  } else {
    // No user fn names to mangle — join with the runtime spliced into its slot,
    // which is exactly what `lines.join("\n")` produced before the fence.
    clientCode = clientStage(ctx, "lines-join", () =>
      joinAroundRuntimeSlot(lines, runtimeInsertIndex, runtimeSource, (s) => s),
    );
    runEventUnboundCheck(clientCode);
  }

  // GITI-003 (giti inbound 2026-04-20): prune imports that are only used by
  // server-fn bodies. Client emission unconditionally writes every import-
  // decl from the source file; when a name like `getGreeting` is referenced
  // only inside a `server function` body (which gets lowered to a fetch stub
  // that doesn't reference the original JS helper), the import in
  // `.client.js` points at a server-only module and 500s the browser load.
  //
  // Strategy: after all rewrites have run, parse out the top-of-file import
  // statements, check each imported name for any usage in the REMAINING body
  // of clientCode, and drop imports with no remaining usage. This is a
  // conservative post-pass — if a name is used anywhere in client output,
  // the import is preserved verbatim.
  //
  // testMode skip: unit tests that assert import-source passthrough with
  // minimal (empty-body) fixtures would see their imports pruned (correctly
  // unused) without this carve-out. Real compilations always go through
  // testMode: false.
  clientCode = ctx.testMode ? clientCode : clientStage(ctx, "post-prune-unused-imports", () => (function pruneUnusedClientImports(code: string): string {
    // A removable region is a top-of-file binding declaration whose bound
    // names may be dropped if unreferenced in the REMAINING client body. Two
    // shapes are recognized:
    //
    //   - ES import   `import { a, b } from 'src';`         (GITI-003)
    //     A hand-written JS/TS helper only called from server-fn bodies — the
    //     fetch stub that replaces the body never references the helper, so the
    //     import in `.client.js` points at a server-only module and 500s the
    //     browser load.
    //
    //   - stdlib read `const { a, b } = _scrml_stdlib.<mod>;`  (#5 ss19)
    //     A `scrml:` capability lowered at `emit-imports`. When every bound
    //     name is referenced ONLY inside a server-fn body (which client
    //     emission lowers to a fetch stub that never names the binding), the
    //     read survives into `.client.js` and destructures `_scrml_stdlib.<mod>`
    //     — `undefined` for a server-only module (store/auth/crypto, whose
    //     runtime chunk is never shipped to the client), throwing a TypeError
    //     at module load and killing the whole page. Both shapes share the
    //     same ground-truth signal: the post-rewrite client body. Because
    //     server-fn bodies are already lowered to fetch stubs at this point, a
    //     binding's absence from the body proves it is server-only.
    type Region = { start: number; end: number; names: string[]; keepWhole: boolean };
    const regions: Region[] = [];
    let m: RegExpExecArray | null;

    // (1) ES `import ... from '...'` statements (GITI-003).
    const importRe = /^import\s+(?:\{([^}]*)\}|([A-Za-z_$][A-Za-z0-9_$]*))\s+from\s+(['"])([^'"]+)\3\s*;?\s*$/gm;
    while ((m = importRe.exec(code)) !== null) {
      const namedList = m[1];
      const defaultName = m[2];
      const src = m[4];
      const names = namedList
        ? namedList.split(",").map(s => s.trim().split(/\s+as\s+/).pop()!).filter(Boolean)
        : [defaultName];
      // Narrow targeting: only prune imports whose source is a plain external
      // module specifier (user-written JS/TS that might be server-only).
      // Preserve runtime-managed sources:
      //   - `.client.js`   cross-file scrml outputs (resolved at runtime)
      //   - `scrml:`       stdlib imports (these do NOT reach here — they lower
      //                    to the `_scrml_stdlib` read handled in (2) — kept
      //                    defensively)
      //   - `vendor:`      external packages (resolved by bundler/runtime)
      const keepWhole = src.startsWith("scrml:") || src.startsWith("vendor:") || src.endsWith(".client.js");
      regions.push({ start: m.index, end: m.index + m[0].length, names, keepWhole });
    }

    // (2) stdlib reads `const { a, b: c } = _scrml_stdlib.<mod>;` (#5 ss19).
    // Each destructure entry is `local` or `imported: local`; the name client
    // code actually reads is the LOCAL (post-`:`) binding.
    //
    // The `(?:\/…)*` tail is load-bearing (S368): the module segment used to be
    // `[A-Za-z0-9_$]*` with NO slash, so a SUBMODULE read
    // (`_scrml_stdlib.compiler/bs;`) never matched and was therefore never a
    // removable region — it survived into the client bundle even when the import
    // was reached ONLY from a `server function`. Since that text parses as the
    // DIVISION `_scrml_stdlib.compiler / bs`, every such page was DEAD ON
    // ARRIVAL with `ReferenceError: bs is not defined`. Measured by execution on
    // the exact fixture `stdlib-shim-resolution.test.js` §4 compiles — a test
    // that asserted `errors == []` and checked only the emitted SERVER file, so
    // it could not see the dead client bundle it was producing. Matching the
    // submodule shape lets the prune do its job, which is also what keeps
    // E-STDLIB-CLIENT-CHUNK-MISSING from firing on a legitimate server-only use.
    const stdlibRe = /^const\s+\{([^}]*)\}\s*=\s*_scrml_stdlib\.[A-Za-z_$][A-Za-z0-9_$]*(?:\/[A-Za-z0-9_$]+)*\s*;?\s*$/gm;
    while ((m = stdlibRe.exec(code)) !== null) {
      const names = m[1]
        .split(",")
        .map(s => s.trim().split(":").pop()!.trim())
        .filter(Boolean);
      regions.push({ start: m.index, end: m.index + m[0].length, names, keepWhole: false });
    }

    if (regions.length === 0) return code;
    regions.sort((a, b) => a.start - b.start);

    // The "body" view a usage test reads: `blanks` (every removable region, so a
    // bound name is never counted as used by its own declaration) blanked, the
    // spliced runtime excised, string-literal bodies masked (each step explained
    // below, where it was first written).
    const usageBody = (blanks: Array<{ start: number; end: number }>): string => {
    // Blank from the end so earlier offsets stay valid.
    let body = code;
    const _blanks = [...blanks].sort((a, b) => a.start - b.start);
    for (let i = _blanks.length - 1; i >= 0; i--) {
      const r = _blanks[i];
      body = body.slice(0, r.start) + " ".repeat(r.end - r.start) + body.slice(r.end);
    }

    // ss33 item 2 (g-client-read-prune-chunk-dependent): the runtime is spliced
    // into clientCode (generateClientJs ~L1935) BEFORE this post-pass runs, so
    // `code` here already contains the runtime chunk text. A stdlib read's bound
    // name surfaces INSIDE its own chunk's definition (e.g. the function the
    // `stdlib-NAME` chunk attaches to `_scrml_stdlib.NAME`), which would falsely
    // read as a CLIENT use and defeat the server-only read-LINE strip whenever
    // the chunk is PRESENT — the strip was latently ineffective for exactly this
    // case. Mirror the ss27-4 chunk-prune stage, which scans the PRE-splice body:
    // strip the runtime span (START..END markers — `core` always carries START,
    // emit-client always pushes END; both are line comments so the fn-name mangle
    // leaves them intact) out of the usage corpus. With the spliced runtime gone,
    // the used/unused decision is the same one a pre-splice scan would make, so
    // the runtime can never mask it. Genuine client uses survive (they appear
    // OUTSIDE the runtime span); only FALSE in-runtime uses are removed.
    //
    // `body` is used ONLY for the regex usage scan below — the removal pass keys
    // off `code` offsets (regions[i].start/.end), never `body`. The runtime span
    // is replaced with a tiny NON-whitespace barrier ("\n;\n"), NOT space-filled
    // and NOT sliced out, for two reasons:
    //   1. A ~60KB run of spaces (space-fill) triggers pathological backtracking
    //      in the usage regex's variable-length whitespace lookbehind
    //      `(?<![...]\s*\.\s*)` — it retries across the whole run at every
    //      position for any name absent from client code (the common case — what
    //      the strip prunes); measured ~8x slower on stdlib compiles.
    //   2. Excising outright (or space-filling) collapses the preamble and the
    //      post-runtime client body into WHITESPACE adjacency. The same `\s*\.\s*`
    //      lookbehind then bridges that whitespace to a `.` in the preamble
    //      comment (e.g. "...executable browser JavaScript.") and misreads a
    //      genuine top-level call like `registerLabels(...)` as a member access,
    //      wrongly pruning a CLIENT-used read. The runtime's own code used to be
    //      the non-whitespace barrier between them; the sentinel restores that
    //      topology, so a distant `.` can never reach across the gap.
    const RT_START_MARKER = "// --- scrml reactive runtime ---";
    const RT_END_MARKER = "// --- end scrml reactive runtime ---";
    const rtStart = body.indexOf(RT_START_MARKER);
    if (rtStart !== -1) {
      const rtEndIdx = body.indexOf(RT_END_MARKER, rtStart);
      if (rtEndIdx !== -1) {
        const rtEnd = rtEndIdx + RT_END_MARKER.length;
        body = body.slice(0, rtStart) + "\n;\n" + body.slice(rtEnd);
      }
    }

    // Mask string-literal bodies AFTER the runtime-span excision (the RT markers
    // are line comments the indexOf above must still find). A stdlib name that
    // appears only inside a display label must not read as a client use and keep
    // this read-line alive — the read-line twin of the chunk-prune leak
    // (g-prune-server-only-stdlib-chunks-keeps-chunk-on-textual-occurrence).
    body = maskStringLiteralSpans(body);
    return body;
    };

    // g-spread (2026-06-10): a member-access-only lookbehind (a `.` preceded by
    // ident-char / `)` / `]`, e.g. `obj.makeRange`) plus a word-boundary
    // lookbehind, so a genuine member access of a DIFFERENT object does not
    // count as a use, while a spread call (`...makeRange`) does.
    const usesName = (text: string, name: string): boolean =>
      new RegExp(`(?<![A-Za-z0-9_$)\\]]\\s*\\.\\s*)(?<![\\w$])${escapeRegex(name)}(?![\\w$])`, "").test(text);

    // (3) S466 (s462-p0-cps r3) — a top-level FUNCTION-VALUED binding the client
    // never calls, whose body reaches a stdlib read (`const inner = (p, h) =>
    // verifyPassword(p, h)` used only by server code). fn-valued-bindings.ts makes
    // such a binding a function for the async colouring, but it is still emitted
    // on both sides; on the client it is dead code, and it alone kept
    // `const { verifyPassword } = _scrml_stdlib.auth;` alive — so a server-only
    // module was either shipped (when it had a client chunk) or refused
    // (E-STDLIB-CLIENT-CHUNK-MISSING) for a use the browser never makes. A binding
    // drops only when no remaining client code names it (to a fixpoint: dropping
    // `b` can free the `a` it called). A binding the client DOES name stays, and
    // with it the read — the gate below then refuses it, exactly as for a direct
    // client use. Located by acorn on the emitted text (the name set is the
    // tree's: fnValuedBindingsOf); a bundle acorn cannot read drops nothing.
    const stdlibNames = new Set<string>();
    for (const r of regions) if (!r.keepWhole) for (const n of r.names) stdlibNames.add(n);
    const fnRegions: Array<{ start: number; end: number; name: string; text: string }> = [];
    const fnNames = new Set(
      fnValuedBindingsOf(collectTopLevelStatements(ctx.fileAST as never) as unknown[])
        .filter((b) => !b.exported).map((b) => b.name),
    );
    if (fnNames.size > 0 && stdlibNames.size > 0) {
      type TopStmt = { type: string; start: number; end: number; declarations?: Array<{ id?: { type: string; name?: string }; init?: { type: string } | null }> };
      let topStmts: TopStmt[] = [];
      try {
        const program = acornParse(code, { ecmaVersion: "latest", sourceType: "module", allowHashBang: true }) as unknown as { body?: TopStmt[] };
        topStmts = program.body ?? [];
      } catch {
        topStmts = [];
      }
      for (const st of topStmts) {
        if (st.type !== "VariableDeclaration" || st.declarations?.length !== 1) continue;
        const d = st.declarations[0];
        const name = d.id?.type === "Identifier" ? d.id.name : undefined;
        const initType = d.init?.type;
        if (!name || !fnNames.has(name)) continue;
        if (initType !== "ArrowFunctionExpression" && initType !== "FunctionExpression") continue;
        fnRegions.push({ start: st.start, end: st.end, name, text: code.slice(st.start, st.end) });
      }
    }
    // Only a binding that (through other such bindings) reaches a stdlib read.
    const reaching = new Set<number>();
    for (let changed = true; changed;) {
      changed = false;
      for (let i = 0; i < fnRegions.length; i++) {
        if (reaching.has(i)) continue;
        const t = maskStringLiteralSpans(fnRegions[i].text);
        const reaches = [...stdlibNames].some((n) => usesName(t, n)) ||
          [...reaching].some((j) => usesName(t, fnRegions[j].name));
        if (reaches) { reaching.add(i); changed = true; }
      }
    }
    const fnDropped = new Set<number>();
    for (let changed = reaching.size > 0; changed;) {
      changed = false;
      for (const i of reaching) {
        if (fnDropped.has(i)) continue;
        const blanks = [...regions, ...[...fnDropped].map((j) => fnRegions[j]), fnRegions[i]];
        if (!usesName(usageBody(blanks), fnRegions[i].name)) { fnDropped.add(i); changed = true; }
      }
    }

    const body = usageBody([...regions, ...[...fnDropped].map((j) => fnRegions[j])]);

    // A region drops only when NONE of its bound names appear in the remaining
    // body (whole-region grain — matches GITI-003 and the brief: strip when
    // bound name(s) are referenced ONLY server-side; KEEP if any name is used
    // in BOTH client and server code).
    const drops: Array<{ start: number; end: number }> = [...fnDropped].map((j) => fnRegions[j]);
    for (let i = 0; i < regions.length; i++) {
      const r = regions[i];
      if (r.keepWhole) continue;
      const usedInBody = r.names.some((name) => usesName(body, name));
      if (!usedInBody) drops.push(r);
    }
    if (drops.length === 0) return code;
    drops.sort((a, b) => a.start - b.start);

    // Rebuild the file with dropped regions removed (sorted by start; cursor
    // walks left-to-right).
    let result = "";
    let cursor = 0;
    for (const r of drops) {
      result += code.slice(cursor, r.start);
      // skip the declaration itself; also skip a following newline if present
      let endCursor = r.end;
      if (code[endCursor] === "\n") endCursor++;
      cursor = endCursor;
    }
    result += code.slice(cursor);
    return result;
  })(clientCode));

  // -------------------------------------------------------------------------
  // §41 CLIENT REGISTRY GATE (S368) — E-STDLIB-CLIENT-CHUNK-MISSING.
  //
  // A client bundle is a CLASSIC script and cannot resolve a bare specifier, so
  // `import { x } from 'scrml:NAME'` lowers to `const { x } = _scrml_stdlib.NAME;`.
  // That read resolves IF AND ONLY IF the `stdlib-NAME` chunk is in
  // RUNTIME_CHUNK_ORDER — nothing else assigns `_scrml_stdlib.NAME`. So
  // membership in that array is the property that decides whether a client
  // stdlib import works, and `hasStdlibClientChunk` reads THAT ARRAY. The gate
  // and the outcome cannot drift apart because they are the same artifact.
  //
  // THE DEFECT THIS CLOSES (S368, reproduced by execution, 17 of 21 modules):
  // the lowering was UNCONDITIONAL while the chunk activation was CONDITIONAL on
  // the same array. When they disagreed the compile exited 0, wrote a complete
  // artifact set, and the browser died at bundle load with `TypeError: Cannot
  // destructure property 'x' from null or undefined value` — killing the WHOLE
  // page, not just the call. The pre-existing `W-STDLIB-SHIM-MISSING` (api.js)
  // could not see it: that probes "does a shim FILE exist on disk", true for all
  // 21 modules, so it never fires. An obligation and the probe that reads it
  // must resolve to the SAME artifact.
  //
  // WHY IT SCANS THE FINAL TEXT AND NOT THE EMIT SITE — MEASURED, and the first
  // placement was WRONG. Emitting the diagnostic beside the `lines.push` looks
  // like the co-located choice, but that push is NOT the final word: the
  // `post-prune-unused-imports` stage directly above DROPS a lowered read whose
  // names no client code references. `examples/23-trucking-dispatch` imports
  // `scrml:store` and uses it only inside a `?{}`-escalated server fn, so the
  // read is emitted and then pruned, and the shipped bundle is CORRECT. Gating
  // at the push rejected 21 correct files. Scanning post-prune asks the only
  // question that matters — does a read SURVIVE into the artifact — and those
  // 21 files compile clean again.
  //
  // Deliberately fires for a SUBMODULE too (`scrml:auth/jwt` -> the read
  // `_scrml_stdlib.auth/jwt`, which JS parses as the DIVISION
  // `_scrml_stdlib.auth / jwt`): measured DOA with `ReferenceError: jwt is not
  // defined` even though `_scrml_stdlib.auth` is defined.
  //
  // Skipped in testMode for one reason and it is not convenience: testMode
  // disables the prune above (synthetic minimal-body fixtures have no client
  // body to reference their imports), so in that mode a surviving read does not
  // mean a SHIPPING read and the question the gate asks is unanswerable. Every
  // real compilation runs the prune.
  if (!ctx.testMode) {
    clientStage(ctx, "stdlib-client-chunk-gate", () => {
      // Both shapes that reach the registry: the lowered destructure emitted by
      // `emit-imports`, and a DIRECT member access (set algebra lowers to
      // `_scrml_stdlib.data.union(...)` with no read line at all).
      // INPUT FIX, NOT PATTERN FIX (the ss33 lesson, mirrored verbatim from the
      // prune stage directly above): by this point the assembled runtime has
      // ALREADY been spliced into `clientCode`, and the runtime's own preamble
      // carries the line comment
      //     // `const { x } = _scrml_stdlib.NAME;` (browser cannot resolve …)
      // which this scan matched, inventing a module literally named `NAME` and
      // failing three otherwise-clean files. MEASURED, not theorised. Excise the
      // runtime span first so the scan sees only emitted CLIENT code — the same
      // corpus a pre-splice scan would see. `\n;\n` (not a space-fill, not an
      // excision) keeps the non-whitespace barrier the runtime used to provide.
      const RT_START = "// --- scrml reactive runtime ---";
      const RT_END = "// --- end scrml reactive runtime ---";
      let scanTarget = clientCode;
      const rtS = scanTarget.indexOf(RT_START);
      if (rtS !== -1) {
        const rtE = scanTarget.indexOf(RT_END, rtS);
        if (rtE !== -1) {
          scanTarget = scanTarget.slice(0, rtS) + "\n;\n" + scanTarget.slice(rtE + RT_END.length);
        }
      }

      // AND MASK STRING LITERALS — the SAME input fix, generalised. Excising the
      // runtime span alone fixed the INSTANCE (the runtime's own
      // `_scrml_stdlib.NAME` comment) and left the CLASS open: any `_scrml_stdlib.`
      // text in a NON-CODE position still read as a registry access. Measured on
      // valid scrml with ZERO stdlib imports —
      //     <tip> = "the registry slot is _scrml_stdlib.wombat"
      // compiled to a HARD ERROR naming a module that has never existed, and told
      // the adopter to go add `stdlib-wombat` to the compiler's own source. A
      // display label is not a registry access.
      //
      // MUST run AFTER the runtime excision, not before: the RT markers are line
      // comments that the `indexOf` above has to still find. Same ordering, same
      // reason, and the same helper as BOTH sibling stdlib scans — the chunk
      // prune (`prune-server-only-stdlib-chunks`) and the read-line prune
      // (`pruneUnusedClientImports`), which were already masking and which this
      // gate was the only one of the three to omit.
      //
      // Scope, MEASURED rather than assumed (probe matrix, all valid scrml with no
      // stdlib import): a string literal FIRED (both single- and multi-name), while
      // an adopter `//` comment and a regex literal were ALREADY clean — scrml
      // comments do not survive into emitted client JS, and no emitted regex
      // carries the token. So string literals were the whole live FP surface, and
      // masking them closes it without reaching for a heavier code/comment fence.
      scanTarget = maskStringLiteralSpans(scanTarget);

      const seen = new Map<string, string[]>();
      const readRe = /const\s*\{([^}]*)\}\s*=\s*_scrml_stdlib\.([A-Za-z_$][A-Za-z0-9_$/]*)\s*;?/g;
      let m: RegExpExecArray | null;
      while ((m = readRe.exec(scanTarget)) !== null) {
        const names = m[1].split(",").map((x) => x.trim().split(":")[0].trim()).filter(Boolean);
        const prev = seen.get(m[2]) ?? [];
        seen.set(m[2], prev.concat(names));
      }
      const directRe = /_scrml_stdlib\.([A-Za-z_$][A-Za-z0-9_$/]*)/g;
      while ((m = directRe.exec(scanTarget)) !== null) {
        if (!seen.has(m[1])) seen.set(m[1], []);
      }

      for (const [mod, allNames] of seen) {
        // S462 P0 fix round 1 (M1) — a PARTIAL chunk (scrml:crypto) carries only its
        // [browser-safe] members; a client read of any other member resolves to
        // `undefined` in the browser, so it is refused here like a missing chunk.
        let names = allNames;
        let partial = false;
        if (hasStdlibClientChunk(mod)) {
          const allowed = stdlibClientChunkMembers(mod);
          if (allowed === null) continue;
          names = allNames.filter((n) => !allowed.has(n));
          if (names.length === 0) continue;
          partial = true;
        }
        const serverOnly = isEscalationServerOnlyModule(`scrml:${mod}`);
        const why = partial
          ? `\`scrml:${mod}\` ships to the browser only its browser-safe members `
            + `(${[...(stdlibClientChunkMembers(mod) ?? [])].map((n) => `\`${n}\``).join(", ")}); the rest reach a `
            + `host API that does not exist in a browser (§12.2 Trigger 3). Move this use into a server `
            + `function — a use reached only from server code does not fire this error.`
          : mod.includes("/")
          ? `Submodule specifiers have no client registry entry — the emitted read `
            + `\`_scrml_stdlib.${mod}\` parses as a division, not a member access. Import from `
            + `the root module \`scrml:${mod.split("/")[0]}\` instead.`
          : serverOnly
            ? `\`scrml:${mod}\` is server-only (§12.2 Trigger 3): its implementation reaches a `
              + `host API that does not exist in a browser, or handles a credential that must not `
              + `reach a client. Move this use into a server function — a use reached only from `
              + `server code is pruned from the client bundle and does not fire this error.`
            : `\`scrml:${mod}\` has no client registry chunk. If it is client-safe, add `
              + `\`stdlib-${mod}\` to RUNTIME_CHUNK_ORDER + CHUNK_MARKERS in `
              + `compiler/src/codegen/runtime-chunks.ts and load it in `
              + `compiler/src/runtime-template.js.`;
        const what = names.length > 0 ? `\`${names.join(", ")}\` from ` : ``;
        // Point at the IMPORT the adopter wrote, not at line 1. Falls back to
        // the file head when the span is unavailable (a synthesised AST, or a
        // direct `_scrml_stdlib.<mod>` member access with no import to blame).
        const impSpan = stdlibImportSpans.get(mod);
        const line = impSpan?.line ?? impSpan?.startLine ?? 1;
        const col = impSpan?.col ?? impSpan?.column ?? impSpan?.startCol ?? 1;
        const err = new CGError(
          "E-STDLIB-CLIENT-CHUNK-MISSING",
          partial
            ? `E-STDLIB-CLIENT-CHUNK-MISSING: client-side use of ${what}\`scrml:${mod}\` cannot resolve `
              + `in the browser: the client chunk for \`scrml:${mod}\` does not carry ${names.length === 1 ? "that member" : "those members"}, `
              + `so the call would fail at run time. ${why}`
            : `E-STDLIB-CLIENT-CHUNK-MISSING: client-side use of ${what}\`scrml:${mod}\` cannot resolve `
              + `in the browser. A client bundle is a classic script, so the import lowers to `
              + `\`_scrml_stdlib.${mod}\`, and no runtime chunk defines that property — the bundle would `
              + `throw at load and the whole page would be dead on arrival. ${why}`,
          { file: filePath, start: impSpan?.start ?? 0, end: impSpan?.end ?? 0, line, col },
        );
        // The compile formatter reads TOP-LEVEL `filePath` / `line` / `column`
        // (`commands/compile.js:formatError`), NOT `span.*` — so a CGError that
        // only fills `span` prints with no `-->` source line at all. Verified by
        // inspecting the emitted diagnostic object: `span.file` was set and
        // `filePath` was `undefined`. Stamping both keeps this error's output at
        // parity with the sibling stdlib WARNING in the same run, which an
        // adopter sees side by side.
        (err as any).filePath = filePath;
        (err as any).line = line;
        (err as any).column = col;
        errors.push(err);
      }
    });
  }

  clientStage(ctx, "post-protected-field-scan", () => {
  // §14.8.9 server->client confidentiality BACKSTOP: a protected DB field must
  // NOT reach the client bundle. A genuine leak is an ACCESS of the protected
  // field in CODE position (`row.ssn`, `row["ssn"]`, `const {ssn} = row`). The
  // field NAME inside a STRING LITERAL / COMMENT / REGEX (a user-authored label
  // `"Enter your row.ssn"` or a `// row.ssn` note) is display text, NOT an
  // access, so it must NOT fire (CHECK-POSITION false-positive, not a leak).
  //
  // This is an ACORN-EXACT, FAIL-CLOSED scan (see egress-field-scan.ts). The
  // emitted client JS is valid JavaScript by construction, so acorn resolves
  // regex-vs-division EXACTLY — closing the `const of = 2; of / row.ssn / 2`
  // division-mis-scanned-as-regex evasion that the earlier shared-fence
  // (`rewriteCodeSegments`, mask-biased for the fn-name mangle) leaked past.
  // `${...}` template interpolations remain CODE (a real interpolated leak still
  // fires). If acorn cannot parse the bundle the egress is UNVERIFIABLE →
  // fail-closed (fire E-CG-001), never silently pass.
  if (protectedFields.size > 0) {
    const egress = scanClientEgress(clientCode, protectedFields);
    if (egress.parseError) {
      errors.push(new CGError(
        "E-CG-001",
        `E-CG-001: could not verify the client JS bundle for protected-field egress ` +
        `— the emitted client JavaScript did not parse` +
        (egress.parseErrorMessage ? ` (${egress.parseErrorMessage})` : ``) + `. ` +
        `The §14.8.9 confidentiality backstop fails CLOSED: an unverifiable bundle is ` +
        `treated as a potential leak. This indicates a compiler defect (malformed client emit).`,
        { file: filePath, start: 0, end: 0, line: 1, col: 1 },
      ));
    } else {
      for (const field of protectedFields) {
        if (egress.fieldsInCodePosition.has(field)) {
          errors.push(new CGError(
            "E-CG-001",
            `E-CG-001: Protected field \`${field}\` found in client JS output. ` +
            `This indicates an upstream invariant violation.`,
            { file: filePath, start: 0, end: 0, line: 1, col: 1 },
          ));
        }
      }
    }
  }
  });

  // Security validation: client JS must not contain SQL execution calls.
  // §44 Bun.SQL identifier `_scrml_sql` (and scoped `_scrml_sql_<n>` for
  // nested <program db="..."> contexts) must never reach the client.
  // Detected forms: `_scrml_sql.method(`, `_scrml_sql\``, `_scrml_sql_2.unsafe(`
  clientStage(ctx, "post-sql-leak-scan", () => {
  const SQL_LEAK_PATTERNS: RegExp[] = [
    /_scrml_sql_exec\s*\(/,                 // legacy helper name (defensive)
    /_scrml_db\s*\./,                       // legacy bun:sqlite db var (defensive)
    new RegExp(`\\b${SQL_HANDLE_PATTERN}\\s*[.\`]`), // §44 Bun.SQL tag/method calls — EVERY handle name (sql-handle-name.ts)
    /\bprocess\.env\b/,
    /\bBun\.env\b/,
    /\bbun\.eval\s*\(/,
    /\?\{`/,
  ];
  // S465 r6 (review LOW-1) — a `?{` sigil inside a STRING / template-text literal of
  // the client JS is text the program carries (`const s = "?{\`SELECT pw\`}"`), not a
  // query; the sigil pattern reads the code with literal contents blanked (by acorn's
  // tokenizer — a bundle it cannot tokenize is read raw: fail closed).
  const _sigilCode = blankStringLiteralContents(clientCode);
  for (const pattern of SQL_LEAK_PATTERNS) {
    if (pattern.test(pattern.source === "\\?\\{`" ? _sigilCode : clientCode)) {
      errors.push(new CGError(
        "E-CG-006",
        `E-CG-006: Server-only pattern (${pattern}) detected in client JS output. ` +
        `This is a security violation. Indicates a failure in the server-only node guard.`,
        { file: filePath, start: 0, end: 0, line: 1, col: 1 },
      ));
    }
  }
  });

  // S465 r6 / S466 r7 (MED-C) — an async-coloured function-valued top-level binding
  // (`const persist = (v) => save(v)`) is coloured on the CLIENT too (emit-functions
  // `_clientAsyncBindingEmit`): emitted `async`, and every call site the client emitters
  // see is awaited, exactly as for a `function` declaration (§13.2: it "MAY be called
  // directly (the compiler awaits the call)"). BACKSTOP over the final bundle: any
  // reference to one that is not an awaited call (`await persist(…)`) — a position no
  // emitter awaited, or a use as a value — would hand its reader a Promise (always
  // truthy) and is refused at the binding's own declaration.
  clientStage(ctx, "post-async-binding-scan", () => {
    const _colored = ((ctx as unknown as { _clientAsyncBindingEmit?: { names: Set<string> } })._clientAsyncBindingEmit?.names) ?? new Set<string>();
    const _asyncBindings = new Set<string>([...asyncFnValuedBindingsOfFile(ctx.fileAST as never), ..._colored]);
    if (_asyncBindings.size === 0) return;
    // Scope-aware (module-scope-refs.ts): a parameter or inner declaration named like
    // the binding is not a use. A bundle that does not parse is not proof of absence —
    // every binding counts as used (fail closed).
    const used = moduleScopeReferences(clientCode, _asyncBindings, new Set(), { awaitedCallsAreNotUses: true }) ?? _asyncBindings;
    for (const name of used) {
      let span: unknown = { file: filePath, start: 0, end: 0, line: 1, col: 1 };
      for (const st of collectTopLevelStatements(ctx.fileAST as never) as Array<{ kind?: string; name?: unknown; span?: unknown }>) {
        if ((st.kind === "const-decl" || st.kind === "let-decl") && st.name === name && st.span) { span = st.span; break; }
      }
      errors.push(new CGError(
        "E-ASYNC-FN-ESCAPES-AS-VALUE",
        `E-ASYNC-FN-ESCAPES-AS-VALUE: \`${name}\` calls an async function (a server function or a Promise-returning ` +
          `helper), so the compiler emits it \`async\` and awaits every direct call to it — but client code uses it ` +
          "where the call is not awaited (as a value, or in a position the compiler cannot await). That reader " +
          `would get a Promise, which is always truthy (§13.2). Call \`${name}(…)\` directly where its result is ` +
          "needed (a handler, a function body, a markup value).",
        span as never,
      ));
    }
  });

  // Phase-2 colorless-async — a client-side async-callback collection method
  // (`nums.map(n => safeCallAsync(...))`) lowers to `await _scrml_<method>Async(...)`
  // in the client body. Append the used combinator helpers as a module FOOTER (JS
  // function declarations hoist, so they resolve from the client fns above). On-use
  // + per-method — a bundle that lowers no async callback carries none. The SQL-leak
  // scan above has already run; the combinators contain no server-only pattern.
  clientStage(ctx, "async-combinator-inject", () => {
    const block = asyncCombinatorHelperBlock(clientCode);
    if (block) clientCode = clientCode + block;
  });

  // S461 — LATE reference gate. The runtime was assembled (and spliced into the
  // runtime slot) before the post-assembly rewrites above — the mangle, the
  // auto-await IIFE lift, the import prune, the combinator footer — and those can
  // introduce runtime references of their own (the auto-await lift's
  // `.catch(… _scrml_error_boundary_log …)` is the measured case). Re-run the same
  // gates over the FINAL body; when they add a chunk, re-assemble the runtime in its
  // slot so the embedded runtime and the shared-runtime union (index.ts reads
  // ctx.usedRuntimeChunks) both carry it.
  clientStage(ctx, "late-reference-gate", () => {
    const at = clientCode.indexOf(runtimeSource);
    const body = at >= 0 ? clientCode.slice(0, at) + clientCode.slice(at + runtimeSource.length) : clientCode;
    if (!gateChunksByEmittedReference([body], ctx.usedRuntimeChunks)) return;
    applyChunkDependencies(ctx.usedRuntimeChunks);
    if (at >= 0) {
      clientCode = clientCode.slice(0, at) + assembleRuntime(ctx.usedRuntimeChunks) + clientCode.slice(at + runtimeSource.length);
    }
  });

  // S22 §1a slice 2: release the per-file variant registry.
  // S95 Bug 2: also release the rewriter's mirror.
  // (S469 r3 — the variant registries are restored by generateClientJs on exit, not cleared here.)
  // g-request-ref-nested-in-lift-misroute (CONVERGENCE) — release the per-file
  // registered-request id set so it cannot leak into the next file's emission.
  setCurrentFileRequestIds(null);
  if (_ownsEmitLogicState) endEmitLogicFile();
  // s441 — end of this file's client emission (see setActiveClientAsync above).
  setActiveClientAsync(null);
  // S469 — release this file's lifted-gate declaration tables (lift-gate-scope.js).
  resetLiftGateScopes();

  return clientCode;
}

// ---------------------------------------------------------------------------
// buildVariantFieldsRegistry (S22 §1a slice 2)
//
// Scan fileAST.typeDecls once and produce:
//   - fields: Map<variantName, declaredFieldNames[]>
//   - collisions: Set<variantName> — names that appear in more than one enum,
//     flagging positional-binding ambiguity for emitMatchExpr.
// Uses the same decl.variants / decl.raw fallback logic as emitEnumVariantObjects
// (the type system may not attach .variants back onto the AST node).
//
// g-impl1-match-miscompiles-hit-by-the-bootstrap (F11/F16) — the registry also
// carries every enum the file IMPORTS. The cross-file source is the SAME map the
// type system seeds its registry from (api.js `importedTypesByFile`: alias-aware,
// re-export-chasing, keyed by the importing file), installed once per compile via
// setImportedTypesForCodegen — so exhaustiveness (E-TYPE-020, which already saw
// imported enums) and codegen can no longer disagree about which enums exist.
// Before this, only the CURRENT file's enums were here: a positional binder over
// an imported enum was dropped (F11) and tag-only arms over an imported payload
// enum compared the tagged object to a string and never matched (F16).
//
// Precedence: a file-local enum's variant always wins over an imported one of the
// same name (the pre-fix behaviour for every local match is unchanged). Two
// IMPORTED variants of one name with DIFFERENT field lists are a collision
// (by-name positional binding over it is refused, exactly as for two local
// enums); an identical field list (the same enum reached through two import
// paths) is not. This by-NAME table is the fallback: a match whose subject TS
// resolved binds against that enum's own schema (getMatchSubjectVariantFields,
// emit-control-flow.ts), so neither precedence rule can mis-bind it.
// ---------------------------------------------------------------------------

/** Per-compile cross-file type map: importing file → (local name → ResolvedType). */
type ImportedTypesByFile = { get(filePath: string): Map<string, any> | undefined } | null;
let _importedTypesByFile: ImportedTypesByFile = null;

/**
 * Install (or clear, with null) the per-compile cross-file imported-types map —
 * api.js's `importedTypesByFile`, the one the TS stage seeds from. Set by runCG
 * at the head of each compile and cleared by resetCodegenModuleState.
 */
export function setImportedTypesForCodegen(map: ImportedTypesByFile): void {
  _importedTypesByFile = map ?? null;
}

/**
 * The enums a file imports, as `{ localName, enumType }` (the resolved EnumType
 * carries `variants[].payload` as an ordered Map — declaration order). Includes
 * the base enum of an enum-subset refinement alias. Empty when no cross-file map
 * is installed (single-file compiles) or the file imports no enum.
 */
export function getImportedEnumTypes(fileAST: any): Array<{ localName: string; enumType: any }> {
  const filePath: string | undefined = fileAST?.filePath ?? fileAST?.ast?.filePath;
  if (!_importedTypesByFile || !filePath) return [];
  const imported = _importedTypesByFile.get(filePath);
  if (!imported) return [];
  const out: Array<{ localName: string; enumType: any }> = [];
  for (const [localName, t] of imported) {
    if (t && t.kind === "enum" && Array.isArray(t.variants)) out.push({ localName, enumType: t });
  }
  return out;
}

function sameFieldList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((f, i) => f === b[i]);
}

export function buildVariantFieldsRegistry(fileAST: any): {
  fields: Map<string, string[]>;
  collisions: Set<string>;
  /** Names in `fields` contributed by an IMPORTED enum (no local declaration). */
  imported: Set<string>;
  /** Names a LOCAL enum and an IMPORTED enum both declare with different fields (see setShadowedVariantNames). */
  shadowed: Set<string>;
  /**
   * S469 r2 — ENUM name (as written in this file: a local declaration, or an imported enum's
   * local name) → variant → declared field list (null = unit). The `fail E::V(…)` producer keys
   * its payload by the DECLARING enum's fields through this, so every file — the one declaring
   * the enum and every one importing it — writes one shape.
   */
  byEnum: Map<string, Map<string, string[] | null>>;
} {
  const fields = new Map<string, string[]>();
  const collisions = new Set<string>();
  const imported = new Set<string>();
  const shadowed = new Set<string>();
  const byEnum = new Map<string, Map<string, string[] | null>>();
  const localShape = new Map<string, string[] | null>();
  const typeDecls: TypeDecl[] = fileAST?.typeDecls ?? fileAST?.ast?.typeDecls ?? [];

  // Every variant name a LOCAL enum declares (unit or payload) — local wins.
  const localVariantNames = new Set<string>();
  for (const decl of typeDecls) {
    if (decl.kind !== "type-decl" || decl.typeKind !== "enum") continue;
    const info = getAllVariantInfo(decl);
    if (typeof (decl as { name?: unknown }).name === "string" && !byEnum.has((decl as { name: string }).name)) {
      byEnum.set((decl as { name: string }).name, new Map(info.map((v) => [v.name, v.fieldNames])));
    }
    for (const v of info) {
      localVariantNames.add(v.name);
      if (!localShape.has(v.name)) localShape.set(v.name, v.fieldNames);
      if (v.fieldNames === null) continue; // unit variants have no bindings
      if (fields.has(v.name)) {
        // Same variant name used in a second enum → positional ambiguity.
        collisions.add(v.name);
      } else {
        fields.set(v.name, v.fieldNames);
      }
    }
  }

  // Imported enums (F11/F16). The same enum can arrive under two local names
  // (an alias beside the plain import) — dedupe by the resolved type object.
  // A local variant name is never touched here, so every local match / local
  // constructor resolves exactly as before this registry saw imports; a match
  // whose TS-resolved subject is an imported enum reads that enum's own schema
  // instead (getMatchSubjectVariantFields), so a same-named local variant cannot
  // mis-bind it.
  const seenEnums = new Set<any>();
  for (const { localName, enumType } of getImportedEnumTypes(fileAST)) {
    const info = getAllVariantInfo({ variants: enumType.variants } as unknown as TypeDecl);
    if (typeof localName === "string" && localName && !byEnum.has(localName)) {
      byEnum.set(localName, new Map(info.map((v) => [v.name, v.fieldNames])));
    }
    if (seenEnums.has(enumType)) continue;
    seenEnums.add(enumType);
    for (const v of info) {
      if (localVariantNames.has(v.name)) {
        const mine = localShape.get(v.name) ?? null;
        const same = mine === null || v.fieldNames === null
          ? mine === v.fieldNames
          : sameFieldList(mine, v.fieldNames);
        if (!same) shadowed.add(v.name);
        continue;
      }
      if (v.fieldNames === null) continue; // unit variants have no bindings
      const prev = fields.get(v.name);
      if (prev === undefined) { fields.set(v.name, v.fieldNames); imported.add(v.name); }
      else if (!sameFieldList(prev, v.fieldNames)) collisions.add(v.name);
    }
  }
  return { fields, collisions, imported, shadowed, byEnum };
}

// ---------------------------------------------------------------------------
// emitEnumLookupTables
// ---------------------------------------------------------------------------

/**
 * Generate enum toEnum() lookup table declarations for all enum type
 * declarations in a FileAST.
 *
 * `opts.tableKindByEnum` — ss22 server-side reachability gate. When supplied,
 * it maps an enum NAME to the lookup-table kinds (`"toEnum"` / `"variants"`)
 * actually referenced in the assembled SERVER body, and ONLY those tables are
 * emitted (an enum not present in the map gets no table at all). The client
 * caller omits `opts` and gets the legacy behavior: every enum's `_toEnum` +
 * `_variants` tables (the client bundle holds the full set per §14.4.1). This
 * keeps the server bundle minimal — only the `_toEnum` / `_variants` tables an
 * enum reachable from server code actually uses are injected.
 */
export function emitEnumLookupTables(
  fileAST: any,
  opts?: { tableKindByEnum?: Map<string, Set<"toEnum" | "variants">> },
): string[] {
  const lines: string[] = [];
  const typeDecls: TypeDecl[] = fileAST.typeDecls ?? fileAST.ast?.typeDecls ?? [];
  const filter = opts?.tableKindByEnum ?? null;

  for (const decl of typeDecls) {
    if (decl.kind !== "type-decl" || decl.typeKind !== "enum") continue;

    // Reachability gate (server callers only): skip an enum whose tables are
    // never referenced in the assembled server body; otherwise emit just the
    // kinds requested for this enum.
    const wanted = filter ? filter.get(decl.name) : null;
    if (filter && !wanted) continue;

    const unitVariants = getUnitVariantNames(decl);
    if (unitVariants.length > 0 && (!wanted || wanted.has("toEnum"))) {
      const entries = unitVariants.map((name: string) => `"${name}": "${name}"`).join(", ");
      lines.push(`const ${decl.name}_toEnum = { ${entries} };`);
    }

    // §14.4.2 — variants array (all variant names in declaration order)
    const allVariants = getAllVariantNames(decl);
    if (allVariants.length > 0 && (!wanted || wanted.has("variants"))) {
      const variantsArray = allVariants.map((name: string) => `"${name}"`).join(", ");
      lines.push(`const ${decl.name}_variants = [${variantsArray}];`);
    }
  }

  return lines;
}

// ---------------------------------------------------------------------------
// getUnitVariantNames
// ---------------------------------------------------------------------------

function stripTransitionsBlock(body: string): string {
  // §51.2: Remove `transitions { ... }` block from enum raw body
  const idx = body.indexOf("transitions");
  if (idx < 0) return body;
  const braceStart = body.indexOf("{", idx);
  if (braceStart < 0) return body;
  let depth = 0;
  let i = braceStart;
  while (i < body.length) {
    if (body[i] === "{") depth++;
    else if (body[i] === "}") { depth--; if (depth === 0) { i++; break; } }
    i++;
  }
  return body.slice(0, idx) + body.slice(i);
}

function getUnitVariantNames(decl: TypeDecl): string[] {
  if (Array.isArray(decl.variants)) {
    return decl.variants
      .filter((v: EnumVariant) => v.payload === null || v.payload === undefined)
      .map((v: EnumVariant) => v.name ?? "")
      .filter((name: string) => typeof name === "string" && /^[A-Z]/.test(name));
  }

  const raw: string = decl.raw ?? "";
  let body = raw.trim();
  if (body.startsWith("{")) body = body.slice(1);
  if (body.endsWith("}")) body = body.slice(0, -1);
  body = stripTransitionsBlock(body);
  body = body.trim();

  if (!body) return [];

  const parts = body.split(/[\n,|]+/);
  const names: string[] = [];
  for (const part of parts) {
    let trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith(".")) trimmed = trimmed.slice(1).trim();
    if (!trimmed) continue;
    if (trimmed.includes("(")) continue;
    const name = trimmed.split(/\s+/)[0];
    if (/^[A-Z][A-Za-z0-9_]*$/.test(name)) {
      names.push(name);
    }
  }
  return names;
}

// ---------------------------------------------------------------------------
// getAllVariantNames
// ---------------------------------------------------------------------------

/**
 * Returns ALL variant names (unit and payload) for an enum type declaration,
 * in declaration order. Used by the .variants built-in array (§14.4.2).
 * For payload variants like Found(id: number), only the tag name is returned.
 */
function getAllVariantNames(decl: TypeDecl): string[] {
  if (Array.isArray(decl.variants)) {
    return decl.variants
      .map((v: EnumVariant) => v.name ?? "")
      .filter((name: string) => typeof name === "string" && /^[A-Z]/.test(name));
  }

  const raw: string = decl.raw ?? "";
  let body = raw.trim();
  if (body.startsWith("{")) body = body.slice(1);
  if (body.endsWith("}")) body = body.slice(0, -1);
  body = stripTransitionsBlock(body);
  body = body.trim();

  if (!body) return [];

  const parts = body.split(/[\n,|]+/);
  const names: string[] = [];
  for (const part of parts) {
    let trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith(".")) trimmed = trimmed.slice(1).trim();
    if (!trimmed) continue;
    // For payload variants like Found(id: number), extract the name before '(' or whitespace.
    const name = trimmed.split(/[\s(]/)[0];
    if (/^[A-Z][A-Za-z0-9_]*$/.test(name)) {
      names.push(name);
    }
  }
  return names;
}

// ---------------------------------------------------------------------------
// getAllVariantInfo — name + field ordering per variant (unit vs payload)
// ---------------------------------------------------------------------------

interface VariantInfo {
  name: string;
  fieldNames: string[] | null; // null → unit variant; [] → payload with no fields
}

/**
 * Returns ALL variants for an enum type declaration with their payload field
 * ordering when present. Prefers the structured `decl.variants` array (populated
 * by the type system's parseEnumBody) and falls back to parsing `decl.raw`
 * directly — the type system may not always populate `decl.variants` back onto
 * the AST node (the registry is the canonical store).
 */
function getAllVariantInfo(decl: TypeDecl): VariantInfo[] {
  const out: VariantInfo[] = [];

  if (Array.isArray(decl.variants) && decl.variants.length > 0) {
    for (const v of decl.variants) {
      const name = v.name ?? "";
      if (!/^[A-Z][A-Za-z0-9_]*$/.test(name)) continue;
      if (v.payload == null) {
        out.push({ name, fieldNames: null });
      } else if (v.payload instanceof Map) {
        out.push({ name, fieldNames: Array.from(v.payload.keys()) });
      } else if (typeof v.payload === "object") {
        // Some paths may leave payload as a plain object — keep insertion order.
        out.push({ name, fieldNames: Object.keys(v.payload) });
      } else {
        out.push({ name, fieldNames: null });
      }
    }
    if (out.length > 0) return out;
  }

  // Fallback: parse from decl.raw. Mirrors type-system.ts parseEnumBody:
  //   Name                  → unit variant
  //   Name(f1:T1, f2:T2)    → payload variant with ordered field names
  const raw: string = decl.raw ?? "";
  let body = raw.trim();
  if (body.startsWith("{")) body = body.slice(1);
  if (body.endsWith("}")) body = body.slice(0, -1);
  body = stripTransitionsBlock(body);
  body = body.trim();
  if (!body) return out;

  // Top-level split on newline AND comma AND `|` at depth 0 — matches the
  // looser style accepted by the existing getAllVariantNames helper.
  // Walking char-by-char avoids splitting inside `(... , ...)`.
  const parts: string[] = [];
  let depth = 0;
  let buf = "";
  for (const ch of body) {
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") depth--;
    if (depth === 0 && (ch === "\n" || ch === "," || ch === "|")) {
      if (buf.trim()) parts.push(buf);
      buf = "";
    } else {
      buf += ch;
    }
  }
  if (buf.trim()) parts.push(buf);

  for (const part of parts) {
    let trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith(".")) trimmed = trimmed.slice(1).trim();
    if (!trimmed) continue;

    const parenIdx = trimmed.indexOf("(");
    if (parenIdx === -1) {
      // Unit variant. Strip any trailing `renders ...` so we only keep the name.
      const name = trimmed.split(/\s+/)[0];
      if (/^[A-Z][A-Za-z0-9_]*$/.test(name)) {
        out.push({ name, fieldNames: null });
      }
      continue;
    }

    // Payload variant
    const name = trimmed.slice(0, parenIdx).trim();
    if (!/^[A-Z][A-Za-z0-9_]*$/.test(name)) continue;
    const closeParenIdx = trimmed.lastIndexOf(")");
    if (closeParenIdx <= parenIdx) continue;
    const payloadStr = trimmed.slice(parenIdx + 1, closeParenIdx).trim();
    const fieldNames: string[] = [];
    if (payloadStr) {
      // Split on commas at depth 0 (payload types can contain generics/parens).
      let d = 0;
      let fb = "";
      const pieces: string[] = [];
      for (const ch of payloadStr) {
        if (ch === "(" || ch === "[" || ch === "{" || ch === "<") d++;
        else if (ch === ")" || ch === "]" || ch === "}" || ch === ">") d--;
        if (d === 0 && ch === ",") {
          if (fb.trim()) pieces.push(fb);
          fb = "";
        } else {
          fb += ch;
        }
      }
      if (fb.trim()) pieces.push(fb);
      for (let i = 0; i < pieces.length; i++) {
        const p = pieces[i];
        const colonIdx = p.indexOf(":");
        if (colonIdx === -1) {
          // Bug 68 — positional payload field (a bare type expr, no field
          // name, e.g. `Ok(int)`). Synthesize the index-based key `_<i>`,
          // mirroring type-system.ts parseEnumBody + emit-logic.ts so the
          // raw-fallback path agrees with the structured `decl.variants`
          // path. Without this, a positionally-declared payload variant lost
          // its payload field here (it became a fieldNames:[] "empty payload"
          // entry) and the constructor / schemaFor classification dropped it.
          if (p.trim()) fieldNames.push(`_${i}`);
          continue;
        }
        const fname = p.slice(0, colonIdx).trim();
        if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(fname)) fieldNames.push(fname);
      }
    }
    out.push({ name, fieldNames });
  }

  return out;
}

// ---------------------------------------------------------------------------
// emitEnumVariantObjects (§14.4)
// ---------------------------------------------------------------------------

/**
 * Generate frozen enum objects so developers can write `@status = Status.Loading`
 * for unit variants or `Shape.Circle(10)` for payload variants (§51.3.2).
 *
 * Unit variant   → `Square: "Square"`
 * Payload variant → `Circle: function(radius) { return { variant: "Circle", data: { radius } }; }`
 *
 * The tagged-object shape `{ variant, data }` aligns with §19.3.2 `fail` objects
 * (which add a `__scrml_error` sentinel) so one runtime can dispatch both.
 *
 * The `variants` property (§14.4.2) provides an ordered array of all variant
 * names, enabling iteration: `for (v of Status.variants) { ... }`.
 */
export function emitEnumVariantObjects(fileAST: any): string[] {
  const lines: string[] = [];
  const typeDecls: TypeDecl[] = fileAST.typeDecls ?? fileAST.ast?.typeDecls ?? [];

  // F15 (g-impl1-match-miscompiles-hit-by-the-bootstrap) — a payload FIELD named
  // like a function declared in this file. The whole-buffer fn-name mangle
  // (post-fn-name-mangle) renames that identifier in the constructor's parameter
  // list AND in a SHORTHAND `data: { params }` — the shorthand group sits after
  // `:`, which the mangler's object-literal expansion deliberately does not treat
  // as an object (code-segments.ts BRACE_OPENS_OBJECT_AFTER) — so the KEY became
  // `_scrml_params_N` and every `.params` read was undefined. Emitting the
  // colliding field as an explicit `params: params` pins the KEY (the mangler
  // never rewrites an identifier followed by `:`) while the parameter and the
  // value are renamed together and stay bound. Only colliding fields change, so
  // every other constructor is byte-identical.
  const fnNames = new Set<string>();
  for (const fn of collectFunctions(fileAST)) {
    const n = (fn as { name?: unknown }).name;
    if (typeof n === "string" && n.length > 0) fnNames.add(n);
  }

  for (const decl of typeDecls) {
    if (decl.kind !== "type-decl" || decl.typeKind !== "enum") continue;

    const info = getAllVariantInfo(decl);
    if (info.length === 0) continue;

    const entries: string[] = [];
    for (const v of info) {
      if (v.fieldNames === null) {
        entries.push(`${v.name}: "${v.name}"`);
      } else {
        const params = v.fieldNames.join(", ");
        const dataFields = v.fieldNames.map((f) => (fnNames.has(f) ? `${f}: ${f}` : f)).join(", ");
        const dataInit = v.fieldNames.length === 0 ? "{}" : `{ ${dataFields} }`;
        entries.push(`${v.name}: function(${params}) { return { variant: "${v.name}", data: ${dataInit} }; }`);
      }
    }
    const variantsArray = info.map(v => `"${v.name}"`).join(", ");
    lines.push(`const ${decl.name} = _scrml_g.Object.freeze({ ${entries.join(", ")}, variants: [${variantsArray}] });`);
  }

  return lines;
}


/**
 * S465 r6 — `code` with the CONTENTS of every string literal and template-literal text
 * replaced by spaces (delimiters, `${ … }` substitutions and all other code kept), read
 * with acorn's tokenizer. On a tokenizer error the code is returned unchanged (the
 * caller's scan then reads everything — fail closed).
 */
function blankStringLiteralContents(code: string): string {
  try {
    const chars = code.split("");
    for (const tok of acornTokenizer(code, { ecmaVersion: "latest", sourceType: "module" })) {
      const label = (tok.type as { label?: string }).label;
      if (label === "string") {
        for (let i = tok.start + 1; i < tok.end - 1; i++) if (chars[i] !== "\n") chars[i] = " ";
      } else if (label === "template") {
        for (let i = tok.start; i < tok.end; i++) if (chars[i] !== "\n") chars[i] = " ";
      }
    }
    return chars.join("");
  } catch {
    return code;
  }
}
