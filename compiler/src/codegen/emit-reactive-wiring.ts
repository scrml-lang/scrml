import { commentText } from "./comment-text.ts";
import * as acorn from "acorn";
import { genVar } from "./var-counter.ts";
import { ifChainChildNodes } from "../ast-if-chain.js";
import { emitStringFromTree } from "../expression-parser.ts";
import { emitLogicNode, nodeListContainsTildeRef, beginEmitLogicFile, beginTopLevelLogicEmission } from "./emit-logic.js";
import { withBoundaryCatchSite, boundaryChecksEmittedCount } from "./emit-expr.ts";
import { wrapBoundaryRenderLogic, exprContainsBoundaryCheck, type BoundaryCatchInfo } from "./emit-boundary-logic.ts";
import { pushLiftNonKeyed, popLiftNonKeyed, pushLiftLive, popLiftLive, liftArmDeclaredNames, checkLoopBinderWrites, liftOpenGateCount, setLiftGroupWindow, refuseLiftOpenGatesSince, liftOpenGatesBlockFnHazard } from "./emit-lift.js";
import { liftGroupFnReadsItsBindings } from "./lift-gate-scope.js";
import { pushIfChainCollector, popIfChainCollector, ifChainArmOpen, ifChainArmClose, hostEngineFacts, type IfChainCollector } from "./emit-control-flow.ts";
import { liftScopeDeclaredNames, seedOwnConsts, seededConstFallbackCount, withSeededConstsOff } from "./declared-name-marks.ts";
import { CGError } from "./errors.ts";
import {
  collectTopLevelLogicStatements,
  collectCssVariableBridges,
  getNodes,
  isServerOnlyNode,
  collectServerVarDecls,
  callableServerVarDecls,
  collectServerAuthorityTypes,
  serverVarDeclLoadKind,
} from "./collect.ts";
import { collectDerivedVarNames, buildFunctionBodyRegistry, collectReactiveVarNames, collectStructuralDeclNames, readRequestDepsAttr, requestDepReadLines, type FunctionBodyRegistry } from "./reactive-deps.ts";
import { collectChannelNodes, emitChannelClientJs, parseChannelReconnect } from "./emit-channel.ts";
import { emitInitialLoad, emitUnifiedMountHydrate, emitServerAuthorityLoad, emitDeclRhsSqlLoad } from "./emit-sync.ts";
import { emitParseVariantDecodeIIFE, type ParseVariantEnumLike } from "./emit-parse-variant.ts";
import { liftEmittedStatementAwaits, emittedCodeCallsServerFn, _clientServerFnNames } from "./scheduling.ts";
import type { AsyncNameFacts } from "./async-combinators.ts";
import { colorAsyncStatements, colorAsyncActionBody, activeSseFnNames, analyzeRawJsFragment } from "./js-async-analysis.ts";
import { freeAsyncResolverFromFacts, jsAsyncUsesErrors } from "./emit-library-shared.ts";
import { clientAsyncFactsOf } from "./emit-functions.ts";
import { asyncFnValueDecl } from "./fn-valued-bindings.ts";
import { moduleLevelDeclaredNames } from "./file-async-fns.ts";
import type { EncodingContext } from "./type-encoding.ts";
import type { CompileContext } from "./context.ts";
import type { LogicBinding, NestedLiftGroup } from "./binding-registry.ts";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Bug 5 helper: strip `_scrml_reconcile_list(...)` calls (with balanced parens)
 * from emitted code so we can detect whether the REMAINING code has any
 * reactive reads. Used to recognize pure-keyed-reconcile blocks whose only
 * reactive deps are already inside self-registering `_scrml_effect_static`.
 * For those blocks, wrapping in an outer `_scrml_effect` re-creates the list
 * wrapper per mutation → list accumulation (3 → 8 → 15 on sequential clicks).
 */
function stripReconcileCalls(code: string): string {
  let out = "";
  let i = 0;
  const needle = "_scrml_reconcile_list(";
  while (i < code.length) {
    const idx = code.indexOf(needle, i);
    if (idx === -1) { out += code.slice(i); break; }
    out += code.slice(i, idx);
    let j = idx + needle.length;
    let depth = 1;
    while (j < code.length && depth > 0) {
      const c = code[j];
      if (c === "(") depth++;
      else if (c === ")") depth--;
      j++;
    }
    i = j;
  }
  return out;
}

/**
 * Mixed-case for-lift helper (follow-on to Bug 5): extract the one-time
 * setup lines emitted by `emit-control-flow.ts` for each reactive for-lift
 * in a logic group, so they can be hoisted outside the outer `_scrml_effect`
 * wrap. Leaves the `_scrml_lift(wrapper)` call in place so wrapper mount
 * order is preserved on each effect re-fire (appendChild on an already-
 * created node MOVES it rather than duplicating — wrapper's reconciled
 * children come along).
 *
 * The emit shape produced by emit-control-flow.ts (reactive for-lift branch
 * at line 190-245) is always:
 *   const _scrml_list_wrapper_N = _scrml_g.document.createElement("div");
 *   _scrml_lift(_scrml_list_wrapper_N);                        ← left in place
 *   function _scrml_create_item_M(var, _scrml_idx) { ... }     ← hoisted
 *   function _scrml_render_list_P() {
 *     _scrml_reconcile_list(_scrml_list_wrapper_N, ..., _scrml_create_item_M);
 *   }                                                           ← hoisted
 *   _scrml_render_list_P();                                     ← hoisted
 *   _scrml_effect_static(_scrml_render_list_P);                 ← hoisted
 *
 * The wrapper declaration (line 1) is also hoisted so the effect body
 * references an outer-scope const (closure) that persists across re-fires.
 * With `TARGET.innerHTML = ""` at the top of the effect, the wrapper is
 * temporarily detached from TARGET; `_scrml_lift(wrapper)` re-mounts it
 * with its reconciled children intact.
 */
function hoistForLiftSetup(combinedCode: string): { hoistedSetup: string; remaining: string } {
  const wrapperRegex = /^( *)const (_scrml_list_wrapper_\d+) = _scrml_g\.document\.createElement\("div"\);\s*\n/m;
  const hoisted: string[] = [];
  let remaining = combinedCode;

  while (true) {
    const wrapperMatch = remaining.match(wrapperRegex);
    if (!wrapperMatch) break;

    const wrapperVar = wrapperMatch[2];
    const wrapperStart = wrapperMatch.index!;
    const wrapperEnd = wrapperStart + wrapperMatch[0].length;

    // Immediately after wrapper decl is `_scrml_lift(WRAPPER);` — keep in place.
    const liftLine = `_scrml_lift(${wrapperVar});`;
    const liftIdx = remaining.indexOf(liftLine, wrapperEnd);
    if (liftIdx === -1) break;
    const liftEnd = remaining.indexOf("\n", liftIdx) + 1;
    if (liftEnd === 0) break;

    // Find `function _scrml_create_item_M(...)` — balanced-brace extent.
    const createFnRegex = /function (_scrml_create_item_\d+)\(/;
    const createMatchRel = remaining.slice(liftEnd).match(createFnRegex);
    if (!createMatchRel) break;
    const createStart = liftEnd + createMatchRel.index!;
    const createEnd = _findFunctionBodyEnd(remaining, createStart);
    if (createEnd === -1) break;

    // Find `function _scrml_render_list_P()` — balanced-brace extent.
    const renderFnRegex = /function (_scrml_render_list_\d+)\(/;
    const renderMatchRel = remaining.slice(createEnd).match(renderFnRegex);
    if (!renderMatchRel) break;
    const renderStart = createEnd + renderMatchRel.index!;
    const renderFnName = renderMatchRel[1];
    const renderEnd = _findFunctionBodyEnd(remaining, renderStart);
    if (renderEnd === -1) break;

    // Find `RENDER_FN();` call line. Accept newline OR end-of-string because
    // combinedCode for the last group may lack a trailing newline.
    const callRegex = new RegExp(`^ *${renderFnName}\\(\\);\\s*(?:\\n|$)`, "m");
    const afterRender = remaining.slice(renderEnd);
    const callMatchRel = afterRender.match(callRegex);
    if (!callMatchRel) break;
    const callStart = renderEnd + callMatchRel.index!;
    const callEnd = callStart + callMatchRel[0].length;

    // Find `_scrml_effect_static(RENDER_FN);` line. Accept EOF terminator too.
    const effectRegex = new RegExp(`^ *_scrml_effect_static\\(${renderFnName}\\);\\s*(?:\\n|$)`, "m");
    const effectMatchRel = remaining.slice(callEnd).match(effectRegex);
    if (!effectMatchRel) break;
    const effectStart = callEnd + effectMatchRel.index!;
    const effectEnd = effectStart + effectMatchRel[0].length;

    // Collect hoisted content in emit order.
    hoisted.push(remaining.slice(wrapperStart, wrapperEnd).replace(/\n$/, ""));
    hoisted.push(remaining.slice(createStart, createEnd).replace(/\n$/, ""));
    hoisted.push(remaining.slice(renderStart, renderEnd).replace(/\n$/, ""));
    hoisted.push(remaining.slice(callStart, callEnd).replace(/\n$/, ""));
    hoisted.push(remaining.slice(effectStart, effectEnd).replace(/\n$/, ""));

    // Remove hoisted segments from `remaining`. Work back-to-front so earlier
    // indices remain valid during splicing.
    remaining = remaining.slice(0, effectStart) + remaining.slice(effectEnd);
    remaining = remaining.slice(0, callStart) + remaining.slice(callEnd);
    remaining = remaining.slice(0, renderStart) + remaining.slice(renderEnd);
    remaining = remaining.slice(0, createStart) + remaining.slice(createEnd);
    // wrapper decl line (leave the lift line intact).
    remaining = remaining.slice(0, wrapperStart) + remaining.slice(wrapperEnd);
  }

  return { hoistedSetup: hoisted.join("\n"), remaining };
}

/**
 * Find the index one past the closing `}` (and trailing newline, if present)
 * of a `function NAME(...) { ... }` declaration starting at `start`. Performs
 * balanced-brace matching. Returns -1 if no balanced match found.
 */
function _findFunctionBodyEnd(code: string, start: number): number {
  const openBrace = code.indexOf("{", start);
  if (openBrace === -1) return -1;
  let depth = 1;
  let i = openBrace + 1;
  while (i < code.length && depth > 0) {
    const c = code[i];
    if (c === "{") depth++;
    else if (c === "}") depth--;
    i++;
  }
  if (depth !== 0) return -1;
  // Include trailing newline if present.
  while (i < code.length && code[i] !== "\n") i++;
  return i < code.length ? i + 1 : i;
}

// ---------------------------------------------------------------------------
// s427-lift-body-lowering — the mixed-case hoist must not strand a declaration
// ---------------------------------------------------------------------------

function _parseScript(js: string): any | null {
  try {
    return acorn.parse(js, { ecmaVersion: 2022, sourceType: "script", allowReturnOutsideFunction: true });
  } catch {
    return null;
  }
}

/** Names declared by the TOP-LEVEL statements of `js` (var/let/const — every
 *  binding of a destructuring pattern — and function/class declarations). */
function _topLevelDeclaredNames(js: string): Set<string> | null {
  const ast = _parseScript(js);
  if (!ast) return null;
  const out = new Set<string>();
  const addPattern = (p: any): void => {
    if (!p) return;
    switch (p.type) {
      case "Identifier": out.add(p.name); return;
      case "ObjectPattern": for (const pr of p.properties) addPattern(pr.type === "RestElement" ? pr.argument : pr.value); return;
      case "ArrayPattern": for (const el of p.elements) addPattern(el); return;
      case "RestElement": addPattern(p.argument); return;
      case "AssignmentPattern": addPattern(p.left); return;
    }
  };
  for (const st of ast.body) {
    if (st.type === "VariableDeclaration") for (const d of st.declarations) addPattern(d.id);
    else if ((st.type === "FunctionDeclaration" || st.type === "ClassDeclaration") && st.id) out.add(st.id.name);
  }
  return out;
}

/**
 * s427 round 2 (M1) — the FREE identifier references of `js`: every identifier
 * read or written that no declaration inside `js` itself binds at that point.
 *
 * Round 1 collected EVERY identifier and intersected it with the group's
 * top-level declarations, with no scope analysis — so a row-local
 * `const name = item.name` inside the keyed factory, sharing a name with the
 * block's `const name = @user`, read as a reference to the block-level binding
 * and demoted a working keyed list to a plain loop (row identity lost on push /
 * reverse). A name bound by a nearer declaration — a factory-local `let`/`const`,
 * a function or arrow parameter, a nested block, a nested function, a catch
 * binding, a for-loop head — is not a reference to the block-level one.
 *
 * Standard ESTree lexical scoping: `var` and function declarations hoist to the
 * nearest function scope, `let`/`const`/`class` to the nearest block; every
 * binding of a scope is visible throughout that scope (hoisting / TDZ), so
 * declarations are collected before the scope's references are resolved.
 */
function _freeNames(js: string): Set<string> | null {
  const ast = _parseScript(js);
  if (!ast) return null;
  const free = new Set<string>();
  type Scope = { names: Set<string>; parent: Scope | null };

  const patternNames = (p: any, out: Set<string>): void => {
    if (!p) return;
    switch (p.type) {
      case "Identifier": out.add(p.name); return;
      case "ObjectPattern": for (const pr of p.properties) patternNames(pr.type === "RestElement" ? pr.argument : pr.value, out); return;
      case "ArrayPattern": for (const el of p.elements) patternNames(el, out); return;
      case "RestElement": patternNames(p.argument, out); return;
      case "AssignmentPattern": patternNames(p.left, out); return;
    }
  };
  /** `var` declarations and (sloppy-mode) nested function declarations of a function
   *  body, found through nested blocks but not nested functions. */
  const hoistedVarNames = (n: any, out: Set<string>): void => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { for (const c of n) hoistedVarNames(c, out); return; }
    if (typeof n.type !== "string") return;
    if (n.type === "FunctionDeclaration" || n.type === "FunctionExpression" || n.type === "ArrowFunctionExpression" || n.type === "ClassDeclaration" || n.type === "ClassExpression") return;
    if (n.type === "VariableDeclaration" && n.kind === "var") for (const d of n.declarations) patternNames(d.id, out);
    for (const k of Object.keys(n)) {
      if (k === "type" || k === "start" || k === "end" || k === "loc" || k === "range") continue;
      const v = n[k];
      if (v && typeof v === "object") hoistedVarNames(v, out);
    }
  };
  /** Block-scoped declarations DIRECTLY in a statement list. */
  const lexicalNames = (stmts: any[], out: Set<string>): void => {
    for (const st of stmts ?? []) {
      if (!st) continue;
      if (st.type === "VariableDeclaration" && st.kind !== "var") for (const d of st.declarations) patternNames(d.id, out);
      else if ((st.type === "FunctionDeclaration" || st.type === "ClassDeclaration") && st.id) out.add(st.id.name);
    }
  };
  const resolves = (name: string, s: Scope | null): boolean => {
    for (let c = s; c; c = c.parent) if (c.names.has(name)) return true;
    return false;
  };
  const ref = (name: string, s: Scope): void => { if (!resolves(name, s)) free.add(name); };

  /** A binding pattern: its names are bound elsewhere; only defaults and computed
   *  keys are references. */
  const visitPattern = (p: any, s: Scope): void => {
    if (!p) return;
    switch (p.type) {
      case "Identifier": return;
      case "ObjectPattern":
        for (const pr of p.properties) {
          if (pr.type === "RestElement") visitPattern(pr.argument, s);
          else { if (pr.computed) visit(pr.key, s); visitPattern(pr.value, s); }
        }
        return;
      case "ArrayPattern": for (const el of p.elements) visitPattern(el, s); return;
      case "RestElement": visitPattern(p.argument, s); return;
      case "AssignmentPattern": visitPattern(p.left, s); visit(p.right, s); return;
      default: visit(p, s); // a member-expression target in an assignment pattern
    }
  };
  /** An assignment target: identifiers in it are REFERENCES (writes). */
  const visitTarget = (p: any, s: Scope): void => {
    if (!p) return;
    switch (p.type) {
      case "Identifier": ref(p.name, s); return;
      case "ObjectPattern":
        for (const pr of p.properties) {
          if (pr.type === "RestElement") visitTarget(pr.argument, s);
          else { if (pr.computed) visit(pr.key, s); visitTarget(pr.value, s); }
        }
        return;
      case "ArrayPattern": for (const el of p.elements) visitTarget(el, s); return;
      case "RestElement": visitTarget(p.argument, s); return;
      case "AssignmentPattern": visitTarget(p.left, s); visit(p.right, s); return;
      default: visit(p, s);
    }
  };
  const blockScope = (stmts: any[], parent: Scope): Scope => {
    const names = new Set<string>();
    lexicalNames(stmts, names);
    return { names, parent };
  };
  const visitFunction = (fn: any, s: Scope): void => {
    const names = new Set<string>();
    // A named function EXPRESSION binds its own name inside itself.
    if (fn.type === "FunctionExpression" && fn.id) names.add(fn.id.name);
    for (const p of fn.params) patternNames(p, names);
    if (fn.type !== "ArrowFunctionExpression") names.add("arguments");
    const fs: Scope = { names, parent: s };
    for (const p of fn.params) visitPattern(p, fs);
    if (fn.body && fn.body.type === "BlockStatement") {
      hoistedVarNames(fn.body.body, names);
      lexicalNames(fn.body.body, names);
      for (const st of fn.body.body) visit(st, fs);
    } else {
      visit(fn.body, fs);
    }
  };
  const visitClass = (c: any, s: Scope): void => {
    const cs: Scope = { names: new Set(c.id ? [c.id.name] : []), parent: s };
    if (c.superClass) visit(c.superClass, s);
    for (const m of c.body.body) {
      if (m.computed) visit(m.key, cs);
      if (m.value) visit(m.value, cs);
      if (m.type === "StaticBlock") { const bs = blockScope(m.body, cs); for (const st of m.body) visit(st, bs); }
    }
  };

  const visit = (n: any, s: Scope): void => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { for (const c of n) visit(c, s); return; }
    if (typeof n.type !== "string") return;
    switch (n.type) {
      case "Identifier": ref(n.name, s); return;
      case "MemberExpression": visit(n.object, s); if (n.computed) visit(n.property, s); return;
      case "Property":
        if (n.computed) visit(n.key, s);
        visit(n.value, s);
        return;
      case "LabeledStatement": visit(n.body, s); return;
      case "BreakStatement": case "ContinueStatement": return;
      case "MetaProperty": return;
      case "FunctionDeclaration": case "FunctionExpression": case "ArrowFunctionExpression":
        visitFunction(n, s); return;
      case "ClassDeclaration": case "ClassExpression": visitClass(n, s); return;
      case "VariableDeclaration":
        for (const d of n.declarations) { visitPattern(d.id, s); visit(d.init, s); }
        return;
      case "AssignmentExpression": visitTarget(n.left, s); visit(n.right, s); return;
      case "UpdateExpression": visitTarget(n.argument, s); return;
      case "BlockStatement": { const bs = blockScope(n.body, s); for (const st of n.body) visit(st, bs); return; }
      case "StaticBlock": { const bs = blockScope(n.body, s); for (const st of n.body) visit(st, bs); return; }
      case "ForStatement": {
        const fs: Scope = { names: new Set(), parent: s };
        if (n.init && n.init.type === "VariableDeclaration" && n.init.kind !== "var") for (const d of n.init.declarations) patternNames(d.id, fs.names);
        visit(n.init, fs); visit(n.test, fs); visit(n.update, fs); visit(n.body, fs);
        return;
      }
      case "ForInStatement": case "ForOfStatement": {
        const fs: Scope = { names: new Set(), parent: s };
        if (n.left.type === "VariableDeclaration") {
          if (n.left.kind !== "var") for (const d of n.left.declarations) patternNames(d.id, fs.names);
          for (const d of n.left.declarations) visitPattern(d.id, fs);
        } else {
          visitTarget(n.left, s);
        }
        visit(n.right, s);
        visit(n.body, fs);
        return;
      }
      case "SwitchStatement": {
        visit(n.discriminant, s);
        const all = n.cases.flatMap((c: any) => c.consequent);
        const ss = blockScope(all, s);
        for (const c of n.cases) { visit(c.test, ss); for (const st of c.consequent) visit(st, ss); }
        return;
      }
      case "CatchClause": {
        const cs: Scope = { names: new Set(), parent: s };
        if (n.param) { patternNames(n.param, cs.names); visitPattern(n.param, cs); }
        visit(n.body, cs);
        return;
      }
    }
    for (const k of Object.keys(n)) {
      if (k === "type" || k === "start" || k === "end" || k === "loc" || k === "range") continue;
      const v = n[k];
      if (v && typeof v === "object") visit(v, s);
    }
  };

  // The program's own top-level declarations bind within it too (a hoisted
  // factory's `function _scrml_create_item_N(…)` is not a free reference).
  const top: Scope = { names: new Set(), parent: null };
  hoistedVarNames(ast.body, top.names);
  lexicalNames(ast.body, top.names);
  for (const st of ast.body) visit(st, top);
  return free;
}

/**
 * The mixed-case hoist (`hoistForLiftSetup`) moves a keyed for-lift's item
 * factory and render function OUT of the group's re-render `_scrml_effect`, while
 * the group's own declarations stay INSIDE it (they must re-evaluate on every
 * run). A factory that reads such a declaration —
 * `const { prefix, suffix } = @cfg; for (it of @items) { lift <li>${prefix}…</li> }`,
 * or any plain `const pre = @cfg.prefix` — then runs where that name does not
 * exist: `ReferenceError: prefix is not defined` at boot, whole page dead, compile
 * at exit 0. Returns true when the hoist would strand such a reference.
 *
 * Not reachable by keeping the setup inside the effect either: the list would be
 * rebuilt (and its static effect re-registered) on every run. Keying cannot
 * express "rows depend on a block-local that re-evaluates" at all — the rows must
 * re-render when it changes — so the caller lowers that loop plain instead, and
 * the group's effect re-runs the whole block exactly as the source reads.
 * Unparseable code (never observed) keeps the prior lowering.
 */
function mixedHoistStrandsADeclaration(combinedCode: string): boolean {
  const { hoistedSetup, remaining } = hoistForLiftSetup(combinedCode);
  if (!hoistedSetup) return false;
  const declared = _topLevelDeclaredNames(remaining);
  if (!declared || declared.size === 0) return false;
  const refs = _freeNames(hoistedSetup);
  if (!refs) return false;
  for (const n of refs) if (declared.has(n)) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Lift-group emission (Step 4b)
// ---------------------------------------------------------------------------

/**
 * The parameter name a mount-deferred lift group's function receives its host
 * through. Occupies the exact position the eager
 * `document.querySelector('[data-scrml-logic="<pid>"]')` holds for an SSR-body
 * host, so both shapes come out of the one `emitLiftGroup` body.
 */
const LIFT_MOUNT_HOST_PARAM = "_scrml_lift_host";

/** The function a mount-deferred lift group is emitted as (pid is a genVar identifier). */
export function liftMountFnName(pid: string): string {
  return `_scrml_lift_mount_${pid}`;
}

/**
 * File-local driver for a mount-deferred lift group, emitted once per file that
 * has one. `host` is the freshly mounted `<span data-scrml-logic>`; `body` is the
 * group's `_scrml_lift_mount_<pid>` function.
 *
 *   - Once per host node (defensive): re-running the group on a host would lift
 *     every row a second time. Today no path reaches a host twice — the host's
 *     `_scrml_nav_rewire` block is registered BEFORE the controller of any
 *     template enclosing it (a controller's binding is added after its template
 *     body), so an outer mount pass looks for the host before an inner `if=`
 *     inserts it, and the inner pass binds it (measured: the nested-if case binds
 *     once with or without this mark). The mark keeps a later re-ordering of the
 *     rehydrator from silently duplicating rows. A re-mount clones the template
 *     afresh, so a new host never carries it.
 *   - Effect ownership, for the mount's WHOLE lifetime: the group runs with
 *     tracking wrappers in place of the two effect constructors (lexically
 *     shadowed — see the emitted function's parameters), so they apply to every
 *     effect the group's code creates, whenever it creates it — during the mount
 *     pass AND later (a keyed list builds per-row effects each time a row is
 *     added). The mount's teardown — `_scrml_region_track`, which inside a mount
 *     registers against the mount's scope, drained by `_scrml_unmount_scope` on
 *     the true→false transition — does two things:
 *       · marks the mount dead: every wrapped effect body is gated on it, so any
 *         such effect (whenever created) never runs its body again; an ordinary
 *         `_scrml_effect` that re-runs gated reads nothing and so drops all its
 *         subscriptions on that run;
 *       · disposes, immediately, every effect created during the mount pass and
 *         every `_scrml_effect_static` created at any time (a static effect keeps
 *         its first-run subscriptions forever, so the gate alone cannot release
 *         it). A plain `_scrml_effect` created AFTER the mount pass is not kept
 *         in a list — holding every per-row effect's disposer for the mount's
 *         lifetime would retain removed rows — it is released by the gate on its
 *         next trigger instead.
 *     Without this each re-mount would leave the previous mount's effects live,
 *     re-rendering into a detached subtree.
 *   - The lift target is SAVED and RESTORED around the group: a mount can happen
 *     synchronously in the middle of another lift group (that group writes a
 *     cell an `if=` condition reads), and that outer group's remaining lifts must
 *     still land in its own target.
 */
const LIFT_MOUNT_RUN_HELPER: readonly string[] = [
  "function _scrml_lift_mount_run(host, body) {",
  "  if (!host || host._scrml_lift_mounted) return;",
  "  host._scrml_lift_mounted = true;",
  "  const disposers = [];",
  "  let collecting = true;",
  "  let alive = true;",
  "  const own = (make, keepAlways) => function(fn, gate) {",
  "    const d = make(function() { if (alive) fn(); }, gate);",
  "    if ((collecting || keepAlways) && typeof d === \"function\") disposers.push(d);",
  "    return d;",
  "  };",
  "  const prevTarget = _scrml_lift_target;",
  "  try {",
  "    body(host, own(_scrml_effect, false), own(_scrml_effect_static, true));",
  "  } finally {",
  "    collecting = false;",
  "    _scrml_lift_target = prevTarget;",
  "  }",
  "  _scrml_region_track(host, function() { alive = false; for (let i = disposers.length - 1; i >= 0; i--) disposers[i](); disposers.length = 0; });",
  "}",
];

/**
 * g-lift-inside-each-row-or-match-arm-silently-dropped — file-local drivers for
 * a NESTED lift group (see `NestedLiftGroup` in binding-registry.ts), emitted
 * once per file that has one.
 *
 * `_scrml_lift_scoped_run(host, body, args)` is `_scrml_lift_mount_run` with the
 * teardown handed back to the caller instead of registered on a mount scope:
 * an arm is torn down by its dispatcher (the wire function's `_disposers`), a
 * row by its own effect — neither is an `if=` mount. Same ownership contract:
 * the group's two effect constructors are shadowed so every effect it creates
 * is alive-gated to this run, the mount-pass effects and every static effect
 * are disposed by the returned function, and the lift target is saved/restored.
 * It is a separate helper (not a refactor of `_scrml_lift_mount_run`) so the
 * `if=` lift output stays byte-identical.
 *
 * `_scrml_lift_item_run(host, body, args)` wraps one scoped run in an effect so
 * the group RE-RUNS against the same host when what it read synchronously
 * changes — for a row, the item's own fields (`g.items.push(…)` re-renders that
 * row, and only that row). Each re-run disposes the previous run first, so a
 * keyed list or per-element effect inside the block never accumulates. The
 * returned function disposes the effect and the current run.
 */
const NESTED_LIFT_RUN_HELPERS: readonly string[] = [
  "function _scrml_lift_scoped_run(host, body, args) {",
  "  const disposers = [];",
  "  let collecting = true;",
  "  let alive = true;",
  "  const own = (make, keepAlways) => function(fn, gate) {",
  "    const d = make(function() { if (alive) fn(); }, gate);",
  "    if ((collecting || keepAlways) && typeof d === \"function\") disposers.push(d);",
  "    return d;",
  "  };",
  "  const prevTarget = _scrml_lift_target;",
  "  try {",
  "    body(host, own(_scrml_effect, false), own(_scrml_effect_static, true), ...args);",
  "  } finally {",
  "    collecting = false;",
  "    _scrml_lift_target = prevTarget;",
  "  }",
  "  return function() { alive = false; for (let i = disposers.length - 1; i >= 0; i--) disposers[i](); disposers.length = 0; };",
  "}",
  "function _scrml_lift_item_run(host, body, args) {",
  "  let stop = null;",
  "  const d = _scrml_effect(function() {",
  "    if (stop) { stop(); stop = null; }",
  "    host.replaceChildren();",
  "    stop = _scrml_lift_scoped_run(host, body, args);",
  "  });",
  "  return function() { d(); if (stop) { stop(); stop = null; } };",
  "}",
];

/**
 * True when `emitLiftGroup` wraps the group in an outer re-render
 * `_scrml_effect` (the whole block re-runs on every reactive change), false for
 * the two run-once shapes (non-reactive, and keyed-reconcile-only whose list
 * re-renders through its own static effect). Mirrors emitLiftGroup's decision.
 */
function liftGroupWrapsOuterEffect(combinedCode: string, groupHasReactiveDeps: boolean): boolean {
  if (!groupHasReactiveDeps) return false;
  const hasKeyedReconcile = combinedCode.includes("_scrml_reconcile_list(");
  const hasOtherReactiveReads = hasKeyedReconcile
    ? _liftGroupForceRerender || stripReconcileCalls(combinedCode).includes("_scrml_reactive_get(")
    : true;
  return !(hasKeyedReconcile && !hasOtherReactiveReads);
}

/**
 * g-todomvc-benchmark-app-dead-on-arrival-lift-target-inside-template — emit a
 * lift group whose host is inside a mount-deferred `<template>`.
 *
 * `chunkOut` receives code that stays at CHUNK (file) scope, at the group's
 * source position; `mountOut` receives the body of the group's
 * `_scrml_lift_mount_<pid>(host, …)` function, run once per mount.
 *
 * Declarations keep the scope and evaluation time the SSR-body twin gives them —
 * nothing about WHERE a declaration lives changes; only render work moves:
 *
 *   - RUN-ONCE shapes (non-reactive, keyed-reconcile-only). The SSR-body twin
 *     runs every statement once, at module init, at chunk scope (so, per SPEC
 *     §7.6, its `const`/`let` are file-scope). Every statement that does NOT
 *     contain a `lift` — `const`/`let`, reactive declarations and writes,
 *     expression statements, lift-free control flow — is emitted to `chunkOut`
 *     unchanged, so it evaluates exactly when and where the twin evaluates it.
 *     Only the statements that contain a `lift` go to `mountOut`, run per mount
 *     against the mounted host.
 *
 *     ⚑ ORDER — CURRENT, KNOWN, RULING PENDING (see the S427 inbox question to
 *     bryan: §7.6 file scope vs §6.7.2.1 memoryless remount). Splitting the block
 *     changes the relative order of its statements; two consequences are pinned
 *     by tests as the current behaviour, NOT as correct:
 *       (a) a lift-free statement that reads a value WRITTEN by a lift-containing
 *           statement of the same block sees the pre-mount value (it ran at
 *           init; the lift statement runs at mount);
 *       (b) a lift-free statement placed AFTER a lift-containing statement runs
 *           BEFORE it (init precedes mount), so a lift that reads state the
 *           later statement writes sees the later value on its first render.
 *     Do not "fix" either without that ruling.
 *
 *   - OUTER-EFFECT shape (the block reads reactive state outside a keyed list).
 *     The whole block — declarations included — stays inside its re-render
 *     `_scrml_effect`, exactly as the SSR-body twin emits it (declarations are
 *     effect-local there too); the effect lives in the mount function. No
 *     declaration is hoisted: a chunk-scope `let` shared across renders turned
 *     the twin's loud failures (TDZ, duplicate-declaration codegen error) into
 *     silently wrong output, and collided with file-level imports/functions.
 */
function emitMountDeferredLiftGroup(
  chunkOut: string[],
  mountOut: string[],
  stmts: any[],
  codes: string[],
  codeStmts: any[],
  combinedCode: string,
  groupHasReactiveDeps: boolean,
  ifChain: LiftIfChain | null = null,
): void {
  if (!liftGroupWrapsOuterEffect(combinedCode, groupHasReactiveDeps)) {
    const liftCodes: string[] = [];
    const liftStmts: any[] = [];
    for (let i = 0; i < codes.length; i++) {
      if (stmtContainsLift(codeStmts[i])) {
        liftCodes.push(codes[i]);
        liftStmts.push(codeStmts[i]);
      } else {
        chunkOut.push(codes[i]);
      }
    }
    if (liftCodes.length === 0) return;
    emitLiftGroup(mountOut, LIFT_MOUNT_HOST_PARAM, liftStmts, liftCodes.join("\n"), groupHasReactiveDeps);
    return;
  }
  emitLiftGroup(mountOut, LIFT_MOUNT_HOST_PARAM, stmts, combinedCode, groupHasReactiveDeps, ifChain);
}

/**
 * g-impl1-markup-if-branch-memo-stale-render-s462 — the arm split of a
 * lift-bearing `if` chain, recorded while the chain was emitted (see
 * `IfChainCollector` in emit-control-flow.ts).
 *
 *   - `code`    — the chain as emitted (what `codes` holds for it);
 *   - `conds`   — each conditional arm's lowered condition, in chain order;
 *   - `hasElse` — the chain ends in a plain `else`, which is arm `conds.length`;
 *   - `armCode` — `code` with arm i's condition replaced by `_scrml_arm === i`.
 */
export interface LiftIfChain {
  code: string;
  conds: string[];
  hasElse: boolean;
  armCode: string;
}

let _ifChainSeq = 0;

/**
 * The side-channel lists a statement's emission appends to (the nested lift
 * groups it registers, the diagnostics it reports), and — per statement node —
 * the entries its CURRENT emission appended. A statement emitted again must
 * withdraw exactly its own earlier entries: a nested group's function name is
 * referenced by the code that registered it, so keeping the first emission's
 * entry beside the second's would leave a function nothing calls (or, the other
 * way round, a call to a function nothing defines).
 */
interface StmtSideLists {
  nested: any[] | null;
  errors: any[];
  owned: Map<any, { nested: any[]; errs: any[] }>;
}

/**
 * Run `emit` for `stmt`, first withdrawing (by identity) the side-channel
 * entries a previous emission of the same statement appended, then recording
 * the entries this one appends.
 */
function emitStmtRecorded(stmt: any, side: StmtSideLists, emit: () => string): string {
  const prev = side.owned.get(stmt);
  if (prev) {
    if (side.nested) {
      for (const e of prev.nested) {
        const i = side.nested.indexOf(e);
        if (i !== -1) side.nested.splice(i, 1);
      }
    }
    for (const e of prev.errs) {
      const i = side.errors.indexOf(e);
      if (i !== -1) side.errors.splice(i, 1);
    }
  }
  const nestedBefore = side.nested ? side.nested.length : 0;
  const errsBefore = side.errors.length;
  const code = emit();
  side.owned.set(stmt, {
    nested: side.nested ? side.nested.slice(nestedBefore) : [],
    errs: side.errors.slice(errsBefore),
  });
  return code;
}

/**
 * g-impl1-markup-if-branch-memo-stale-render-s462 — emit a group's one
 * lift-bearing `if-stmt` for the arm-selector shape (emitLiftIfChainGroup), in
 * place of its plain emission.
 *
 * The statement is emitted with an `IfChainCollector` active, so each chain
 * condition is recorded and bracketed by markers, and in emit-lift's LIVE mode
 * (`pushLiftLive`), because its arms render inside an arm run whose markup
 * bindings must be their own effects. From the one emission come `code` (markers
 * stripped) and `armCode` (each bracketed condition replaced by its arm test).
 *
 * The split is trusted only when every marker survived intact — a pass that
 * reprinted the code would have dropped them. Otherwise the statement is emitted
 * plainly again and `chain` is null: the group keeps the plain re-render shape.
 * Either way the earlier emission's side-channel entries are withdrawn
 * (emitStmtRecorded).
 */
function emitIfChainForArms(
  stmt: any,
  side: StmtSideLists,
  emitPlain: () => string,
): { code: string; chain: LiftIfChain | null } {
  const collector: IfChainCollector = { id: String(++_ifChainSeq), target: stmt, conds: [], hasElse: false };
  const marked = emitStmtRecorded(stmt, side, () => {
    pushIfChainCollector(collector);
    pushLiftLive(liftArmDeclaredNames(stmt));
    try {
      return emitPlain();
    } finally {
      popLiftLive();
      popIfChainCollector();
    }
  });
  let code = marked ?? "";
  let armCode = code;
  let intact = !!marked && collector.conds.length > 0;
  for (let i = 0; i < collector.conds.length; i++) {
    const open = ifChainArmOpen(collector, i);
    const close = ifChainArmClose(collector, i);
    const bracketed = `${open}${collector.conds[i]}${close}`;
    if (code.split(bracketed).length !== 2) intact = false;
    armCode = armCode.split(bracketed).join(`_scrml_arm === ${i}`);
  }
  for (let i = 0; i < collector.conds.length; i++) {
    code = code.split(ifChainArmOpen(collector, i)).join("").split(ifChainArmClose(collector, i)).join("");
  }
  if (!intact || armCode.includes(`/*scrml-arm-${collector.id}-`) || armCode.includes(`/*scrml-arm-end-${collector.id}-`)) {
    return { code: emitStmtRecorded(stmt, side, emitPlain), chain: null };
  }
  return { code, chain: { code, conds: collector.conds.slice(), hasElse: collector.hasElse, armCode } };
}

/**
 * g-impl1-markup-if-branch-memo-stale-render-s462 — file-local drivers for the
 * arm-selector shape of a `${ if … }` lift group (see emitLiftIfChainGroup),
 * emitted once per file that uses it.
 *
 * `_scrml_lift_if_group(host, armOf, body, mkEffect, mkStatic)` — the group.
 *   Its SELECTOR effect is the group's RENDER GATE (`mkEffect(select, true)`):
 *   on a write it runs before every other effect of that write (the runtime's
 *   '_scrml_write_fx'), so an arm's effects never run for a write that
 *   de-selects their arm — the selector has already stopped them. It is the
 *   ONLY place the chain's conditions are evaluated: `armOf()` once per run. It
 *   owns the selected arm; when the index changes it stops the current arm run,
 *   clears the host and starts the new arm's run (`-1`: no arm, the host stays
 *   empty). An arm run started during a write's gate pass renders on creation,
 *   with the state of that write; the runtime then skips its effects for the
 *   rest of the write (they were born in the gate pass).
 *
 * `_scrml_lift_arm_run(host, arm, isCurrent, body, mkEffect, mkStatic)` — one
 *   arm. It renders the arm's body in its own effect, so the arm RE-RENDERS when
 *   a value the body reads directly changes, and only then; the markup bindings
 *   the lift emitter wires as their own effects (emit-lift.js LIVE mode) update
 *   in place, so listeners and input state survive.
 *     · Every effect of the run is guarded by `isCurrent()`, which compares the
 *       selector's OWN arm — no condition is re-evaluated.
 *     · Errors are never hidden. While the group is being created (init) an
 *       error throws out of it, exactly as the plain group's first render does.
 *       After init, an effect of the group (the selector included) that throws
 *       is reported AT ONCE with the runtime's own "scrml effect error:" line —
 *       and it stays subscribed, so the next write it depends on runs it again
 *       (a runtime effect whose run throws loses its subscriptions for good: the
 *       plain group stays blank after one error).
 *     · Ownership: the body receives tracking wrappers as `_scrml_effect` /
 *       `_scrml_effect_static` (lexically shadowed; a render-gate flag is
 *       passed through). Every effect a render creates — during the render or
 *       later (a keyed list's rows added after the first render) — is owned by
 *       that render and disposed when the arm re-renders or the run stops.
 *     · Re-entrancy: the body renders into a fragment that reaches the host
 *       only if the run is still alive when the body returns. A body that
 *       writes its own condition makes the selector stop this run in the
 *       middle of its render; the rest of that render is discarded, the effects
 *       it goes on to create are disposed at once, and the render effect —
 *       disposed while running, which the runtime re-subscribes when the run
 *       returns — is disposed again once the write has settled.
 *   `mkEffect` / `mkStatic` are the constructors in scope where the group is
 *   emitted — inside a mount-deferred or nested group they are that group's own
 *   tracking wrappers (which pass the render-gate flag through), so the group is
 *   torn down with its host.
 */
// Exported (with the banner) for `scrml fix` given-presence's verify compile
// (commands/fix-given-presence.js), which recognises this appendix exactly.
export const LIFT_BRANCH_RUN_BANNER =
  "// --- arm runs of `${ if … }` lift groups (re-render an arm only when its own reads change) ---";
export const LIFT_BRANCH_RUN_HELPER: readonly string[] = [
  "function _scrml_lift_if_group(host, armOf, body, mkEffect, mkStatic) {",
  "  let arm = null;",
  "  let stopRun = null;",
  "  let initing = true;",
  "  const safe = (fn) => function() {",
  "    if (initing) return fn();",
  "    try { return fn(); } catch (e) { _scrml_g.console.error(\"scrml effect error:\", e); }",
  "  };",
  "  const select = safe(function() {",
  "    const next = armOf();",
  "    if (next === arm) return;",
  "    arm = next;",
  "    if (stopRun) { const stop = stopRun; stopRun = null; stop(); }",
  "    host.replaceChildren();",
  "    if (next !== -1) stopRun = _scrml_lift_arm_run(host, next, () => arm === next, body, mkEffect, mkStatic, safe);",
  "  });",
  "  // The group's render gate: it runs first on a write (see above).",
  "  let d;",
  "  try { d = mkEffect(select, true); } finally { initing = false; }",
  "  return function() { if (typeof d === \"function\") d(); if (stopRun) { const stop = stopRun; stopRun = null; stop(); } };",
  "}",
  "function _scrml_lift_arm_run(host, arm, isCurrent, body, mkEffect, mkStatic, safe) {",
  "  let alive = true;",
  "  let rendering = false;",
  "  let owned = new _scrml_g.Set();",
  "  const guard = (fn) => safe(function() { if (alive && isCurrent()) fn(); });",
  "  const own = (make) => function(fn, gate) {",
  "    const set = owned;",
  "    const d = make(guard(fn), gate);",
  "    if (typeof d === \"function\") { if (alive) set.add(d); else d(); }",
  "    return d;",
  "  };",
  "  const disposeOwned = () => { const set = owned; owned = new _scrml_g.Set(); for (const d of set) d(); };",
  "  const render = mkEffect(guard(function() {",
  "    disposeOwned();",
  "    const frag = host.ownerDocument.createDocumentFragment();",
  "    const prevTarget = _scrml_lift_target;",
  "    rendering = true;",
  "    try {",
  "      body(frag, own(mkEffect), own(mkStatic), arm);",
  "    } finally {",
  "      rendering = false;",
  "      _scrml_lift_target = prevTarget;",
  "      if (alive) host.replaceChildren(frag);",
  "    }",
  "  }));",
  "  return function() {",
  "    if (!alive) return;",
  "    alive = false;",
  "    if (typeof render === \"function\") {",
  "      render();",
  "      if (rendering) _scrml_g.queueMicrotask(render);",
  "    }",
  "    disposeOwned();",
  "  };",
  "}",
];

/**
 * S469 — the arm-run helper when the file has owner-tracked content (a list's rows, an
 * owner-registered release): each render of the arm is an owner scope (§6.7.2 tree), so a
 * re-render or the arm's end destroys the rows it rendered and what they registered. Each
 * tree call is behind a typeof guard (an arm never pulls the 'owner' chunk in). A file
 * with none of that content gets LIFT_BRANCH_RUN_HELPER, byte-identical to before.
 */
export const LIFT_BRANCH_RUN_HELPER_SCOPED: readonly string[] = (() => {
  const out: string[] = [];
  for (const l of LIFT_BRANCH_RUN_HELPER) {
    if (l === "  const render = mkEffect(guard(function() {") {
      out.push(
        "  let sid = null;",
        "  const endScope = () => {",
        "    const s = sid;",
        "    sid = null;",
        "    if (s === null) return;",
        "    if (host._scrml_arm_sid === s) host._scrml_arm_sid = null;",
        "    if (typeof _scrml_owner_destroy === \"function\") _scrml_owner_destroy(s);",
        "  };",
        l,
      );
    } else if (l === "    disposeOwned();" && out[out.length - 1] === "  const render = mkEffect(guard(function() {") {
      out.push(l, "    endScope();",
        "    if (typeof _scrml_scope_open === \"function\" && typeof _scrml_mount_owner === \"function\") { sid = _scrml_scope_open(\"as\", _scrml_mount_owner(host)); host._scrml_arm_sid = sid; }");
    } else if (l === "      body(frag, own(mkEffect), own(mkStatic), arm);") {
      out.push("      if (sid !== null && typeof _scrml_in_scope === \"function\") _scrml_in_scope(sid, () => body(frag, own(mkEffect), own(mkStatic), arm));",
        "      else body(frag, own(mkEffect), own(mkStatic), arm);");
    } else if (l === "    disposeOwned();") {
      out.push(l, "    endScope();");
    } else {
      out.push(l);
    }
  }
  return out;
})();
/** Owner-tracked content in a file's emitted client code: the arm-run helper gets the scope. */
const OWNER_TRACKED_MARKERS = ["_scrml_reconcile_list(", "_scrml_mount_track(", "_scrml_arm_scope(", "_scrml_region_track("];

/** Set by emitLiftGroup when it emits the arm-selector shape; reset per file. */
let _liftBranchRunUsed = false;

/**
 * S469 — set while one group is emitted: its statements built an OPEN lifted gate
 * (emit-lift.js), so the group must re-render through its outer effect.
 */
let _liftGroupForceRerender = false;

/**
 * Emit one lift group — the statements of a single `${ … lift … }` block whose
 * placeholder is `pid` — onto `out`, binding its target through `hostExpr`.
 *
 * `hostExpr` is the eager `document.querySelector(...)` for a host in the SSR
 * body, or `LIFT_MOUNT_HOST_PARAM` for a host inside a mount-deferred
 * `<template>` (the caller then wraps `out` in the group's mount function).
 * Everything else about the group's shape is identical between the two.
 *
 * `ifChain` is the arm split of the group's code when the group is exactly one
 * lift-bearing `if` chain (see emitIfChainForArms); it selects the
 * arm-selector shape below.
 */
function emitLiftGroup(
  out: string[],
  hostExpr: string,
  stmts: any[],
  combinedCode: string,
  groupHasReactiveDeps: boolean,
  ifChain: LiftIfChain | null = null,
): void {
  if (groupHasReactiveDeps) {
    // Wrap in _scrml_effect: clear the placeholder, re-run the block.
    // Keyed reconcile: if the emitted code uses `_scrml_reconcile_list`,
    //   the list wrapper is mounted once and reconciled in place. An
    //   innerHTML clear would destroy the wrapper every time the effect
    //   re-runs, breaking keyed diffing.
    // Bug 5: if the ONLY reactive reads in the block are inside keyed
    //   reconcile calls, the `_scrml_effect_static(renderFn)` inside the
    //   for-lift emit already handles re-reconciliation. An outer
    //   _scrml_effect wrap would re-create the list wrapper per mutation,
    //   causing list accumulation (3 → 8 → 15 on sequential clicks).
    //   Skip the outer effect wrap for this case. Mixed case (keyed
    //   reconcile + other reactive reads) falls through to the general
    //   wrap — preserves existing behavior (known issues there are
    //   separate from Bug 5 and addressed in a follow-on).
    const hasKeyedReconcile = combinedCode.includes("_scrml_reconcile_list(");
    const hasOtherReactiveReads = hasKeyedReconcile
      ? _liftGroupForceRerender || stripReconcileCalls(combinedCode).includes("_scrml_reactive_get(")
      : true;
    const canSkipOuterEffect = hasKeyedReconcile && !hasOtherReactiveReads;

    if (ifChain) {
      // The caller passes a chain only for a group that re-renders through an
      // effect (liftGroupWrapsOuterEffect), and emitted its code for the arms.
      emitLiftIfChainGroup(out, hostExpr, ifChain);
    } else if (canSkipOuterEffect) {
      out.push(`_scrml_lift_target = ${hostExpr};`);
      out.push(combinedCode);
      out.push(`_scrml_lift_target = null;`);
    } else {
      const targetVar = genVar("lift_tgt");
      out.push(`const ${targetVar} = ${hostExpr};`);

      // Mixed-case follow-on to Bug 5: if the block combines a keyed-
      // reconcile for-lift with OTHER reactive content (e.g. a sibling
      // `if (@cond) { lift ... }`), hoist the for-lift's one-time setup
      // (wrapper creation, createFn, renderFn, first render call, static
      // effect registration) OUTSIDE the outer _scrml_effect. Inside the
      // effect we retain `_scrml_lift(wrapper)` which re-mounts the same
      // wrapper node (appendChild MOVES rather than duplicates; the
      // wrapper's reconciled children persist). With this hoist we can
      // safely re-enable `targetVar.innerHTML = ""` — it clears other
      // content but the hoisted wrapper is re-mounted right after,
      // fixing both (a) wrapper accumulation and (b) conditional-lift
      // accumulation in one pass.
      let effectBodyCode = combinedCode;
      if (hasKeyedReconcile && hasOtherReactiveReads) {
        const { hoistedSetup, remaining } = hoistForLiftSetup(combinedCode);
        if (hoistedSetup) {
          out.push(hoistedSetup);
          effectBodyCode = remaining;
        }
      }

      out.push(`_scrml_effect(function() {`);
      // With the mixed-case hoist in place, innerHTML clear is now safe
      // even when hasKeyedReconcile (the wrapper is outer-scope; it
      // re-mounts via the retained _scrml_lift(wrapper) in the body).
      const hoisted = hasKeyedReconcile && hasOtherReactiveReads;
      if (!hasKeyedReconcile || hoisted) {
        out.push(`  ${targetVar}.innerHTML = "";`);
      }
      out.push(`  _scrml_lift_target = ${targetVar};`);
      out.push(`  ${effectBodyCode}`);
      out.push(`  _scrml_lift_target = null;`);
      out.push(`});`);
    }
  } else {
    out.push(`_scrml_lift_target = ${hostExpr};`);
    out.push(combinedCode);
    out.push(`_scrml_lift_target = null;`);
  }
}

/**
 * g-impl1-markup-if-branch-memo-stale-render-s462 — the arm-selector shape of a
 * `${ if (c0) { … } else if (c1) { … } else { … } }` lift group.
 *
 * SPEC §7.4.2: "When `expr` references one or more reactive cells (`@x`
 * access), the interpolation site SHALL re-render whenever any referenced cell
 * changes". The earlier shape re-ran the whole block in one effect behind a
 * guard that returned early while the first condition's truthiness was
 * unchanged (to keep listeners and input state); the early return also skipped
 * every read in the arm, so `${ if (@on) { lift <p>${@n}</p> } }` never showed
 * a new `@n`, and an `else if` arm never replaced the `else` arm.
 *
 * Two effects now split the two jobs:
 *
 *   1. The selector effect evaluates the chain's conditions (exactly as the if
 *      emitter lowered them) to an arm index, and does nothing else. It re-runs
 *      on the conditions' reads only; when the index is unchanged it returns,
 *      and when it changes it disposes the current arm run, clears the host and
 *      starts the new arm's run (`-1`: no arm taken, the host stays empty).
 *   2. The arm run (`_scrml_lift_arm_run`) renders the arm's body — the
 *      chain's own code, with each condition replaced by an arm-index test — in
 *      its own effect. Markup reads update in place through the per-binding
 *      effects the lift emitter creates for them (emit-lift.js "live" mode,
 *      active while the arm code was emitted); any other read the body makes
 *      re-renders the arm.
 */
function emitLiftIfChainGroup(out: string[], hostExpr: string, chain: LiftIfChain): void {
  _liftBranchRunUsed = true;
  const armOfVar = genVar("lift_arm_of");
  const noArm = chain.hasElse ? String(chain.conds.length) : "-1";
  const selector = chain.conds.map((c, i) => `(${c}) ? ${i} : `).join("") + noArm;
  out.push(`_scrml_lift_if_group(${hostExpr}, function ${armOfVar}() { return ${selector}; }, function(${LIFT_MOUNT_HOST_PARAM}, _scrml_effect, _scrml_effect_static, _scrml_arm) {`);
  out.push(`  _scrml_lift_target = ${LIFT_MOUNT_HOST_PARAM};`);
  out.push(`  ${chain.armCode}`);
  out.push(`  _scrml_lift_target = null;`);
  out.push(`}, _scrml_effect, _scrml_effect_static);`);
}

/** Check if an AST statement contains a lift-expr anywhere in its tree. */
export function stmtContainsLift(node: any): boolean {
  if (!node || typeof node !== "object") return false;
  if (node.kind === "lift-expr") return true;
  for (const key of ["body", "consequent", "alternate"]) {
    if (Array.isArray(node[key])) {
      for (const child of node[key]) {
        if (stmtContainsLift(child)) return true;
      }
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Main export
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// §51.5 — Build machine bindings map for transition guard emission
// ---------------------------------------------------------------------------

/**
 * Walk the fileAST and build a Map from reactive var name → machine binding info.
 * Returns null if no machine bindings are found.
 *
 * The map is used by rewriteBlockBody to emit emitTransitionGuard instead of
 * plain _scrml_reactive_set for machine-governed reactive variable assignments.
 */
export function buildMachineBindingsMap(fileAST: any): Map<string, { engineName: string; tableName: string; rules: any[]; auditTarget: string | null }> | null {
  const machineRegistry = (fileAST as any).machineRegistry as Map<string, any> | undefined;
  if (!machineRegistry || machineRegistry.size === 0) return null;

  const result = new Map<string, { engineName: string; tableName: string; rules: any[]; auditTarget: string | null }>();

  // Walk the AST to find state-decl nodes with machineBinding annotation
  const nodes: any[] = fileAST.nodes ?? fileAST.ast?.nodes ?? [];
  function walk(nodeList: any[]): void {
    for (const node of nodeList) {
      if (!node || typeof node !== "object") continue;
      if (node.kind === "logic" && Array.isArray(node.body)) {
        for (const child of node.body) {
          if (child && child.kind === "state-decl" && child.machineBinding) {
            const engineName: string = child.machineBinding;
            const machine = machineRegistry.get(engineName);
            // engine-name-dual-table-fix (2026-06-20) — a machine-typed cell `@x: N`
            // whose bound machine `N` is a MODERN engine (state-child body) is
            // governed by the §51.0 engine path, NOT the §51.3 arrow-rule write-guard.
            // A modern engine registers EMPTY `machine.rules` (type-system.ts
            // buildMachineRegistry — the rules live in engineMeta.stateChildren and
            // feed `emit-engine.ts`'s POPULATED `__scrml_engine_<var>_transitions`).
            // Emitting a §51.3 binding here would point the write-guard at an EMPTY
            // `__scrml_transitions_N` table → every legal transition throws
            // E-ENGINE-001-RT at runtime. SKIP it: SYM unified the engine's variable
            // to `@x` (registerEngineDecl), so the cell is in `engineBindings` and
            // `_emitReactiveSet` routes `@x = .V` through `emitEngineWriteGuard`
            // against the populated table. The LEGACY arrow-body named machine keeps
            // a non-empty `machine.rules`, so it still gets its §51.3 binding here.
            const isModernEngine = machine != null
              && Array.isArray(machine.rules) && machine.rules.length === 0
              && machine.isDerived !== true;
            if (machine && child.name && !isModernEngine) {
              result.set(child.name as string, {
                engineName,
                tableName: `__scrml_transitions_${engineName}`,
                rules: machine.rules ?? [],
                auditTarget: (machine.auditTarget as string | null | undefined) ?? null,
              });
            }
          }
        }
      }
      if (Array.isArray(node.children)) walk(node.children);
    }
  }
  walk(nodes);

  return result.size > 0 ? result : null;
}

/**
 * Emit top-level logic statements and CSS variable bridge wiring.
 */
export function emitReactiveWiring(ctx: CompileContext): string[] {
  const { fileAST, errors, encodingCtx } = ctx;
  const lines: string[] = [];
  _liftBranchRunUsed = false;

  // s427 round 4 — a write to a rendering loop's non-`let` binder fails the compile
  // (checkLoopBinderWrites, emit-lift.js). One whole-file walk covers every host.
  checkLoopBinderWrites(fileAST, errors);

  const derivedNames = collectDerivedVarNames(fileAST);
  // g-assignment-emits-init-set-inverting-reset (§6.8) — structurally-declared
  // (`<name>`) cell names, so _emitInitThunkSidecar can skip a reset init-thunk
  // for a `@name =` REASSIGNMENT of such a cell (see emit-logic.ts).
  const structuralDeclNames = collectStructuralDeclNames(fileAST);
  // Publish to the module-level fallback so _emitInitThunkSidecar's reassignment
  // guard fires for a reassignment nested in a top-level control-flow body (whose
  // hand-picked opts do not carry structuralDeclNames — S239 F1). File-immutable.
  // s430-emit-state-leak — idempotent per file: the codegen driver has already
  // installed this file's state BEFORE function-body emission (which reads it);
  // this call only covers a direct emitReactiveWiring caller (unit harnesses).
  beginEmitLogicFile(fileAST, structuralDeclNames);
  // The implicit-cell first-write tracker counts TOP-LEVEL writes only; restart
  // it here so a function body lowered earlier cannot claim a top-level slot.
  beginTopLevelLogicEmission();
  // Bug 61 — dotted synth-cell keys for compound parents in this file. Read
  // from the CompileContext (populated in index.ts via collectSynthCellKeys);
  // threaded into emitOpts so `@<compound>.<synthProp>` reads in top-level logic
  // / derived-init / validator-arg expressions route to the dotted synth cell.
  const synthCellKeys: Set<string> = ctx.synthCellKeys ?? new Set();
  const machineBindings = buildMachineBindingsMap(fileAST);
  // C13 (§51.0.F + §51.0.G) — sibling map for new `<engine>`-form direct-write
  // hook + `.advance()` dispatch. Forked from `machineBindings` per C13 SURVEY
  // q1 (the new C12 table format and legacy TransitionRule[] do not merge cleanly).
  const { buildEngineBindingsMap, collectEngineVarNames, collectEnginesWithHooks, collectEnginesWithOnTimeout, collectEnginesWithIdleWatchdog, collectEnginesWithInternalRules, collectEnginesWithHistory, collectEnginesWithMessageArms, collectEngineMessageVariants } = require("./emit-engine.ts");
  const engineBindings = buildEngineBindingsMap(fileAST);
  const engineVarNames: Set<string> = collectEngineVarNames(fileAST);
  // §59 (D4) — value-native MAP variable names in the file's scope. Threaded
  // into `emit-logic` via `EmitLogicOpts.mapVarNames` so emit-expr intercepts
  // `@m[k]` reads / `@m.<method>(…)` calls / `@m.size`. Sibling to engineVarNames.
  const { collectMapVarNames, collectOrderedMapVarNames, collectRequestIds, collectSetVarNames } = require("./reactive-deps.ts");
  const mapVarNames: Set<string> = collectMapVarNames(fileAST);
  // §59.12 (D4) — value-native SET cell names (strict subset of mapVarNames).
  // Threaded into `emit-logic` via `EmitLogicOpts.setVarNames` so emit-expr
  // intercepts the set-native vocabulary in interpolations / derived cells.
  const setVarNames: Set<string> = collectSetVarNames(fileAST);
  // §6.7.7 / §60.4 — `<request>` id set. Threaded into `emit-logic` via
  // `EmitLogicOpts.requestIds` so emit-expr routes a `<#id>` request ref to the
  // reactive `_scrml_request_<id>` object (not the §36 input-state registry).
  const requestIds: Set<string> = collectRequestIds(fileAST);
  // §59.8 (S169) — the STRICT `@ordered`-typed subset of `mapVarNames`. Threaded
  // into `emit-logic` via `EmitLogicOpts.orderedMapVarNames` so emit-expr lowers
  // a reassignment `@m = [...]` to an ordered cell ordered. Sibling to mapVarNames.
  const orderedMapVarNames: Set<string> = collectOrderedMapVarNames(fileAST);
  // B17.4 (§51.0.H) — engines with hooks gate the wrap on `.advance()` /
  // direct-write call sites; threaded into `emit-logic` via
  // `EmitLogicOpts.enginesWithHooks`.
  const enginesWithHooks: Set<string> = collectEnginesWithHooks(fileAST);
  // A5-4 (§51.0.M) — engines with at least one `<onTimeout>` element gate
  // the timer-table arg insertion at write sites; sibling to enginesWithHooks.
  const enginesWithOnTimeout: Set<string> = collectEnginesWithOnTimeout(fileAST);
  // A5-6 (§51.0.R, S77) — engines that declare `<onIdle>` gate the watchdog-
  // config arg insertion at write sites; sibling to enginesWithOnTimeout.
  const enginesWithIdleWatchdog: Set<string> = collectEnginesWithIdleWatchdog(fileAST);
  // A5-7 Wave 2.2 (§51.0.O, Bug #4 fix) — engines with at least one state-
  // child carrying `internal:rule=` gate the internal-table arg insertion at
  // write sites; sibling to enginesWithIdleWatchdog.
  const enginesWithInternalRules: Set<string> = collectEnginesWithInternalRules(fileAST);
  // A5-7 Wave 2.3 (§51.0.N, Bug #3) — engines with at least one composite
  // state-child carrying `history` (with a discoverable inner-engine var)
  // gate the history-map arg insertion at write sites; sibling to
  // enginesWithInternalRules.
  const enginesWithHistory: Set<string> = collectEnginesWithHistory(fileAST);
  // §51.0.S (S155 batch 3) — engines that declare `(state × message)` arms
  // gate the `.advance` message-plane routing; the message-variant map
  // stamps the plane at codegen (sibling to enginesWithHistory).
  const enginesWithMessageArms: Set<string> = collectEnginesWithMessageArms(fileAST);
  const engineMessageVariants: Map<string, Set<string>> = collectEngineMessageVariants(fileAST);
  // C2: build function-body registry once per file for transitive reactive-dep
  // extraction in derived-cell inits (closes SPEC §6.6.3 line 2470-2482
  // normative — deps tracked through fn calls). Mirrors the
  // `extractReactiveDepsTransitive` usage in `emit-html.ts:891` for markup
  // interpolations. Threaded into `emit-logic` via `EmitLogicOpts.fnBodyRegistry`.
  const fnBodyRegistry: FunctionBodyRegistry = buildFunctionBodyRegistry(fileAST as Record<string, unknown>);
  // C21 (§14.11 / M10) — Build the file-level typeRegistry once and thread
  // through emitOpts so the state-decl arm can resolve typeAnnotation strings
  // to StructType records for Tier 3 positional sugar lowering. Reused by the
  // transition-table emitter below (replaces the prior local rebuild).
  const typeDeclsForRegistry = (fileAST as any).typeDecls as any[] | undefined;
  let typeRegistry: Map<string, any> | null = null;
  if (typeDeclsForRegistry) {
    const { buildTypeRegistry } = require("../type-system.ts");
    typeRegistry = buildTypeRegistry(typeDeclsForRegistry, [], { file: fileAST.filePath ?? "", start: 0, end: 0, line: 1, col: 1 });
  }
  // Bug 61 — synthCellKeys is added in BOTH ternary branches (NOT gated on
  // derivedNames.size): a compound form may have zero top-level derived cells
  // yet still declare synth cells, and the `@<compound>.<synthProp>` read must
  // still route. Only spread when non-empty to keep emitOpts lean.
  const synthCellKeysSpread = synthCellKeys.size > 0 ? { synthCellKeys } : {};
  const emitOpts: { derivedNames?: Set<string>; synthCellKeys?: Set<string>; encodingCtx?: typeof encodingCtx; machineBindings?: typeof machineBindings; engineBindings?: typeof engineBindings; mapVarNames?: Set<string>; setVarNames?: Set<string>; requestIds?: Set<string>; orderedMapVarNames?: Set<string>; engineVarNames?: Set<string>; enginesWithHooks?: Set<string>; enginesWithOnTimeout?: Set<string>; enginesWithIdleWatchdog?: Set<string>; enginesWithInternalRules?: Set<string>; enginesWithHistory?: Set<string>; enginesWithMessageArms?: Set<string>; engineMessageVariants?: Map<string, Set<string>>; fnBodyRegistry?: FunctionBodyRegistry; typeRegistry?: Map<string, any> | null; errors?: typeof errors } = derivedNames.size > 0
    ? { derivedNames, ...(structuralDeclNames.size > 0 ? { structuralDeclNames } : {}), ...synthCellKeysSpread, encodingCtx, fnBodyRegistry, errors, ...(typeRegistry ? { typeRegistry } : {}), ...(machineBindings ? { machineBindings } : {}), ...(engineBindings ? { engineBindings } : {}), ...(mapVarNames.size > 0 ? { mapVarNames } : {}), ...(setVarNames.size > 0 ? { setVarNames } : {}), ...(requestIds.size > 0 ? { requestIds } : {}), ...(orderedMapVarNames.size > 0 ? { orderedMapVarNames } : {}), ...(engineVarNames.size > 0 ? { engineVarNames } : {}), ...(enginesWithHooks.size > 0 ? { enginesWithHooks } : {}), ...(enginesWithOnTimeout.size > 0 ? { enginesWithOnTimeout } : {}), ...(enginesWithIdleWatchdog.size > 0 ? { enginesWithIdleWatchdog } : {}), ...(enginesWithInternalRules.size > 0 ? { enginesWithInternalRules } : {}), ...(enginesWithHistory.size > 0 ? { enginesWithHistory } : {}), ...(enginesWithMessageArms.size > 0 ? { enginesWithMessageArms } : {}), ...(engineMessageVariants.size > 0 ? { engineMessageVariants } : {}) }
    : { ...(structuralDeclNames.size > 0 ? { structuralDeclNames } : {}), ...synthCellKeysSpread, encodingCtx, fnBodyRegistry, errors, ...(typeRegistry ? { typeRegistry } : {}), ...(machineBindings ? { machineBindings } : {}), ...(engineBindings ? { engineBindings } : {}), ...(mapVarNames.size > 0 ? { mapVarNames } : {}), ...(setVarNames.size > 0 ? { setVarNames } : {}), ...(requestIds.size > 0 ? { requestIds } : {}), ...(orderedMapVarNames.size > 0 ? { orderedMapVarNames } : {}), ...(engineVarNames.size > 0 ? { engineVarNames } : {}), ...(enginesWithHooks.size > 0 ? { enginesWithHooks } : {}), ...(enginesWithOnTimeout.size > 0 ? { enginesWithOnTimeout } : {}), ...(enginesWithIdleWatchdog.size > 0 ? { enginesWithIdleWatchdog } : {}), ...(enginesWithInternalRules.size > 0 ? { enginesWithInternalRules } : {}), ...(enginesWithHistory.size > 0 ? { enginesWithHistory } : {}), ...(enginesWithMessageArms.size > 0 ? { enginesWithMessageArms } : {}), ...(engineMessageVariants.size > 0 ? { engineMessageVariants } : {}) };

  // Step 4a: Generate transition lookup tables for enums with transitions{} and machines (§51.5).
  // These must be emitted BEFORE top-level logic statements because state-decl
  // initializers with machine bindings emit transition guard IIFEs that reference
  // the table variables.
  const machineRegistry = (fileAST as any).machineRegistry as Map<string, any> | undefined;
  const typeDecls = (fileAST as any).typeDecls as any[] | undefined;
  if (typeDecls || machineRegistry) {
    const { emitTransitionTable } = require("./emit-machines.ts");
    // Emit tables for enums with type-level transitions
    if (typeDecls && typeRegistry) {
      const { BUILTIN_TYPES } = require("../type-system.ts");
      for (const [name, type] of typeRegistry) {
        if (type === BUILTIN_TYPES.get(name)) continue; // identity: a user enum named like a built-in still gets its table (S443)
        if (type.kind === "enum" && type.transitionRules && type.transitionRules.length > 0) {
          lines.push("");
          for (const l of emitTransitionTable(`__scrml_transitions_${name}`, type.transitionRules)) {
            lines.push(l);
          }
        }
      }
    }
    // Emit tables for machines. Derived/projection machines (§51.9) skip
    // the transition-table emission — they don't enforce transitions; they
    // project a source enum into a different enum at read time.
    if (machineRegistry && machineRegistry.size > 0) {
      const { emitProjectionFunction, emitDerivedDeclaration } = require("./emit-machines.ts");
      for (const [name, machine] of machineRegistry) {
        if (machine.isDerived) {
          lines.push("");
          for (const l of emitProjectionFunction(machine)) lines.push(l);
          for (const l of emitDerivedDeclaration(machine)) lines.push(l);
          continue;
        }
        // engine-name-dual-table-fix (2026-06-20) — a MODERN engine (state-child
        // body) registers EMPTY `machine.rules`; its transitions live in the §51.0
        // engine table `__scrml_engine_<var>_transitions` (emit-engine.ts). Emitting
        // an empty `__scrml_transitions_<name>` here is dead output (no write-guard
        // reads it post-fix — see buildMachineBindingsMap modern-engine skip). Skip
        // it for output minimality. The LEGACY arrow-body named machine keeps a
        // non-empty `machine.rules`, so its keyed §51.3 table is still emitted.
        if (Array.isArray(machine.rules) && machine.rules.length === 0) continue;
        lines.push("");
        for (const l of emitTransitionTable(`__scrml_transitions_${name}`, machine.rules)) {
          lines.push(l);
        }
      }
    }
  }

  // Step 4b: Generate top-level logic statements
  // Always re-collect (don't use pre-computed analysis.topLevelLogic) because
  // generateHtml annotates logic nodes with _placeholderId which must be propagated
  // to children for lift-target routing.
  // §6.7.7 — HOIST the `<request>` state-object declarations to BEFORE top-level
  // logic. The render bridge routes a file-scope `const <x> = <#id>.data` (and
  // interpolation/match/if reads) to `_scrml_request_<id>`, but the full request
  // init (Step 5c) is emitted AFTER top-level logic. Since `var` hoists only the
  // binding (not the assignment), a module-init read of `_scrml_request_<id>.data`
  // before its assignment would throw `undefined.data`. Emit the deep-reactive
  // state object early so the binding is initialized before any file-scope read.
  // The fetch fn + invocation + seq/mounted vars stay in Step 5c (they are only
  // read by the late-emitted fetch fn, and the deps=/args= effect must run after
  // the cells it reads are set by top-level logic).
  const _hoistRequestNodes = classifyMarkupNodes(getNodes(fileAST)).requestNodes;
  if (_hoistRequestNodes.length > 0) {
    const hoistedIds = new Set<string>();
    for (const rqNode of _hoistRequestNodes) {
      const rqId = extractRequestId(rqNode);
      if (rqId && !hoistedIds.has(rqId)) {
        hoistedIds.add(rqId);
        if (hoistedIds.size === 1) {
          lines.push("");
          lines.push("// --- request state objects (§6.7.7, hoisted for module-init reads) ---");
        }
        lines.push(`var _scrml_request_${rqId} = _scrml_deep_reactive({ loading: true, data: null, error: null, stale: false });`);
      }
    }
  }

  const topLevel = collectTopLevelLogicStatements(fileAST);

  // Lift hosts inside a mount-deferred `<template>` (emit-html registers a
  // `lift-host` binding for each, and only for those) → their group is emitted
  // as a mount function instead of an eager module-init bind. See the lift-group
  // emission below.
  const liftHostBindings = new Map<string, LogicBinding>();
  for (const b of ((ctx.registry?.logicBindings ?? []) as LogicBinding[])) {
    if (b.kind === "lift-host" && b.placeholderId) liftHostBindings.set(b.placeholderId, b);
  }
  const liftMountFnLines = new Map<string, string[]>();

  // Group statements by placeholder ID so sibling statements from the same logic
  // block are emitted together. This is critical for reactive lift blocks: the
  // reactive dep (@query) may be in a sibling statement (const q = @query...) while
  // the lift-expr is in the for-stmt. Both must be inside the same _scrml_effect.
  const groups: Array<{ pid: string | null; stmts: any[] }> = [];
  let currentGroup: { pid: string | null; stmts: any[] } | null = null;

  for (const stmt of topLevel) {
    const pid = stmt._placeholderId ?? null;
    // S468 (§19.6.6) — a statement inside an `<errorBoundary>` runs inside that
    // boundary's catch, so a group never spans two boundary chains (the chain
    // array is shared by every statement of one `${}` block — emit-html.ts).
    if (currentGroup && currentGroup.pid === pid && (currentGroup.stmts[0]?._errorBoundaryChain ?? null) === (stmt._errorBoundaryChain ?? null)) {
      currentGroup.stmts.push(stmt);
    } else {
      currentGroup = { pid, stmts: [stmt] };
      groups.push(currentGroup);
    }
  }

  // g-lift-inside-each-row-or-match-arm-silently-dropped — NESTED lift groups.
  // A `${ … lift … }` block inside an `<each>` row or a match/engine arm is
  // rendered per instance by emit-each / emit-variant-guard, which registered it
  // (BindingRegistry.addNestedLiftGroup) and emitted a call to its function. It
  // is lowered HERE, through the very same per-group statement loop below, so
  // it cannot drift from its top-level twin. Drained as a queue AFTER the
  // top-level groups: lowering a group can itself register one (an `<each>`
  // inside Tier-0 lifted markup emits its rows while Step 4b lowers the lift).
  const nestedLiftGroups: NestedLiftGroup[] = (ctx.registry?.nestedLiftGroups ?? []) as NestedLiftGroup[];
  const nestedLiftFnLines = new Map<string, string[]>();
  function* drainGroups(): Generator<{ pid: string | null; stmts: any[]; nested?: NestedLiftGroup }> {
    for (const g of groups) yield g;
    for (let i = 0; i < nestedLiftGroups.length; i++) {
      const ng = nestedLiftGroups[i];
      nestedLiftFnLines.set(ng.fnName, []);
      yield { pid: ng.pid, stmts: ng.stmts, nested: ng };
    }
  }

  // An `<each>` inside Tier-0 lifted markup emits its rows from inside this
  // loop (emit-lift → emit-each); give its per-row lift path the registry.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { setEachLiftRegistry, setEachIfGateEnv, setEachMapSetNames } = require("./emit-each.ts") as {
    setEachLiftRegistry: (r: any) => any;
    setEachIfGateEnv: (e: any) => any;
    setEachMapSetNames: (n: any) => any;
  };
  const prevEachLiftRegistry = setEachLiftRegistry(ctx.registry ?? null);
  // §17.1.2 (S469) — and the inputs its `<each if=…>` gate lowers the condition with:
  // the SAME ones the top-level mount controller gets (if-gate-condition.ts).
  const prevEachIfGateEnv = setEachIfGateEnv({
    derivedNames: ctx.derivedNames,
    synthCellKeys: ctx.synthCellKeys,
    encodingCtx: ctx.encodingCtx,
    requestIds,
  });
  // §59.8 / §59.12 — and the map / set cell names its `in=` lowers against.
  const prevEachMapSetNames = setEachMapSetNames({ maps: mapVarNames, sets: setVarNames });

  // s427-lift-body-lowering — names declared at chunk scope by the groups emitted
  // so far (SPEC §7.6 file scope). See `groupNames` below.
  const fileScopeNames = new Set<string>();

  // §6.7.4 / §13.2 (S429) — a `when … changes` body is a CPS host: its server
  // calls are awaited inside an async wrapper (emit-logic.ts `when-effect`). The
  // file-filtered server-fn names reach it under a key ONLY that branch reads, so
  // no other top-level statement's lowering changes.
  const whenServerFnNames = ctx.routeMap ? _clientServerFnNames(ctx.routeMap, ctx.filePath ?? "") : null;
  // s470-action-body-await — and the file's async-coloured client helpers (awaited the same way).
  const whenClientAsyncFnNames = ctx.routeMap ? (clientAsyncFactsOf(ctx).asyncFnNames ?? null) : null;
  const whenEmitSpread = {
    ...(whenServerFnNames && whenServerFnNames.size > 0 ? { whenServerFnNames } : {}),
    ...(whenClientAsyncFnNames && whenClientAsyncFnNames.size > 0 ? { whenClientAsyncFnNames } : {}),
  };

  for (const group of drainGroups()) {
    const { pid, stmts } = group;
    const codes: string[] = [];
    // The source statement each `codes` entry came from (same index). The
    // mount-deferred lift split (below) classifies per statement.
    const codeStmts: any[] = [];
    let groupHasLift = false;
    let groupHasReactiveDeps = false;
    let skipGroup = false;
    // S469 — this group's statements are a re-renderable render: an OPEN lifted gate
    // (emit-lift.js) emitted while the window is set is counted against it.
    setLiftGroupWindow(true);
    _liftGroupForceRerender = false;
    const groupOpenGatesBefore = liftOpenGateCount();

    // §32 tilde codegen: pre-scan each group (a contiguous run of statements
    // within a `${}` body — sharing _placeholderId) for `~` references. When
    // any statement in the group references `~` (including structural ExprNode
    // form), set up a per-group tildeContext so bare-expr / value-lift nodes
    // capture results to a generated `_scrml_tilde_N` and consume sites lower
    // `~` to that var. Each group is an independent `${}` boundary per
    // SPEC §32.4. `let` shadowing in JS handles nested scopes naturally —
    // see emitIfExprDecl / emitForExprDecl for the as-expression-decl
    // counterpart.
    const groupTildeUsed = nodeListContainsTildeRef(stmts);
    const groupTildeCtx = groupTildeUsed
      ? { var: null as string | null, mode: "single" as "single" | "array" }
      : null;
    // s427-lift-body-lowering — the group's declared-name scope. Every top-level
    // statement used to be emitted with NO set, and the set is exactly what tells a
    // keywordless `n = n + 1` (a `tilde-decl`) after `let n = 0` from a fresh
    // declaration (emit-logic.ts, the `tilde-decl` arm). Without it the rebind
    // lowered to `const n = n + 1`: at the block's own top level a duplicate
    // declaration (E-CODEGEN-INVALID-LOGIC), and one block deeper — a `for` body,
    // the running counter of a lift loop — a shadowing `const` read in its own TDZ,
    // `ReferenceError: Cannot access 'n' before initialization` at boot, exit 0.
    // Seeded from the names earlier groups declared at chunk scope (SPEC §7.6: a
    // top-level `let`/`const` of a file-level `${}` block is in scope for every
    // later block); merged back below only when THIS group's declarations land at
    // chunk scope too.
    const groupNames = liftScopeDeclaredNames(fileScopeNames);
    seedOwnConsts(fileScopeNames, groupNames, true); // chunk scope, if the group lands there (declared-name-marks.ts)
    // boundary: top-level `${}` logic is client module-init code (this file IS the
    // client wiring) — "client" by construction. It was previously left unset and
    // defaulted to "client" by emitLogicNode's _ensureBoundary.
    const groupEmitOpts = groupTildeCtx
      ? { ...emitOpts, ...whenEmitSpread, boundary: "client" as const, tildeContext: groupTildeCtx, declaredNames: groupNames }
      : { ...emitOpts, ...whenEmitSpread, boundary: "client" as const, declaredNames: groupNames };
    // S466 r7 (MED-C) — an async-coloured function-valued binding (`const persist = (v) =>
    // save(v)`, emit-functions `_clientAsyncBindingEmit`) is emitted `async` on the client
    // with the async-body facts, so its own calls are awaited; every client call site
    // awaits it (the peer-await set), exactly as for a `function` declaration.
    const _asyncBindingEmit = (ctx as unknown as {
      _clientAsyncBindingEmit?: { names: Set<string>; opts: Record<string, unknown> };
    })._clientAsyncBindingEmit;
    // S468 (§19.6.6) — a group whose statements sit inside an `<errorBoundary>`
    // and whose code runs at module init (a plain group, or an eagerly bound lift
    // group) is emitted as a boundary CATCH SITE: its render-time `!` calls lower
    // to `_scrml_error_boundary_check(…)`, and the emitted code is wrapped in the
    // boundary's run below (emit-boundary-logic.ts). A nested (per-row / per-arm)
    // group and a mount-deferred lift group are not: a `!` call there is refused.
    const groupBoundaryChain: BoundaryCatchInfo[] | null =
      !group.nested && !(pid && liftHostBindings.has(pid) && stmts.some((st: any) => stmtContainsLift(st)))
        ? ((stmts[0] as any)?._errorBoundaryChain ?? null)
        : null;
    const groupChecksBefore = boundaryChecksEmittedCount();
    const emitTopStmt = (st: any, o: any): string =>
      groupBoundaryChain ? withBoundaryCatchSite(() => emitTopStmtPlain(st, o)) : emitTopStmtPlain(st, o);
    const emitTopStmtPlain = (st: any, o: any): string => {
      if (_asyncBindingEmit && st && (st.kind === "const-decl" || st.kind === "let-decl") &&
          typeof st.name === "string" && _asyncBindingEmit.names.has(st.name)) {
        // The group's declared-name set holds every top-level binding; an async one named
        // there would read as a shadowing local and its call would not be awaited.
        // S466 r8 — the ONE module-level rule, shared with the server D-5 closure.
        const _dn = o.declaredNames instanceof Set
          ? moduleLevelDeclaredNames(o.declaredNames, _asyncBindingEmit.names)
          : o.declaredNames;
        const _code = emitLogicNode(asyncFnValueDecl(st), { ...o, ..._asyncBindingEmit.opts, declaredNames: _dn });
        if (o.declaredNames instanceof Set) o.declaredNames.add(st.name);
        return _code;
      }
      return emitLogicNode(st, o);
    };
    // Per-statement ranges of the side-channel lists a statement's emission appends
    // to, so a statement re-emitted by the mixed-hoist guard below leaves no
    // duplicate behind.
    const stmtSideRanges: Array<{ nested: [number, number]; errs: [number, number] }> = [];
    const nestedListRef: any[] | null = (ctx.registry?.nestedLiftGroups ?? null) as any[] | null;
    // g-impl1-markup-if-branch-memo-stale-render-s462 — the entries each
    // statement's current emission appended to the side channels, so a
    // statement re-emitted for the arm-selector shape withdraws exactly its own.
    const sideLists: StmtSideLists = { nested: nestedListRef, errors, owned: new Map() };

    for (const stmt of stmts) {
      // S108 Bug 5 Phase 3 — Skip statements from constant-folded logic wrappers.
      // emit-html.ts inlines the folded value directly into the HTML body; the
      // bare-expr (literal / ident / arithmetic) that produced the fold has
      // nothing to emit at file scope. Without this skip, `${"hello"}` produces
      // an orphan `"hello";` no-op statement at file scope (visible noise).
      if ((stmt as any)._constantFolded === true) {
        continue;
      }
      // inline-value-form-interp (§18.0 / §17.6) — Skip the control-flow body of
      // a value-form `${ match … }` / `${ if … }` interpolation. emit-html.ts
      // allocated its render slot + registered a `value-control-flow` logic-
      // binding; emit-event-wiring.ts renders the SELECTED VALUE into the slot
      // (and wires the reactive re-render). Without this skip the body would ALSO
      // emit at file scope as a value-DISCARDING statement (the dead
      // `(function(){…})()` for match / `if(){…}else{…}` for if) — the very
      // pre-fix bug. (Marker set on the wrapper by emit-html.ts; propagated to
      // this inner child stmt by collect.ts, mirroring `_constantFolded`.)
      if ((stmt as any)._valueControlFlowRendered === true) {
        continue;
      }
      // S468 (§19.6.6) — a `${…}` interpolation inside an `<errorBoundary>` that holds a
      // boundary-handled `!` call is evaluated by its render function, under the slot's
      // catch (emit-event-wiring.ts). Its module-init re-evaluation (the Anomaly-B
      // side-effect copy below) would run the call a second time OUTSIDE that catch.
      if (pid && (stmt as any)._boundaryRendered === true && stmt.kind === "bare-expr" &&
          exprContainsBoundaryCheck((stmt as any).exprNode)) {
        continue;
      }
      if (isServerOnlyNode(stmt)) {
        errors.push(new CGError(
          "W-CG-001",
          `W-CG-001: Top-level ${stmt.kind} block suppressed from client output. ` +
          `Server-only constructs (SQL, transactions, server-context meta) must be ` +
          `inside server-boundary functions. This block will not execute.`,
          stmt.span ?? { file: fileAST.filePath ?? "", start: 0, end: 0, line: 1, col: 1 },
          "warning",
        ));
        continue;
      }
      const _nestedBefore = nestedListRef ? nestedListRef.length : 0;
      const _errsBefore = errors.length;
      const _seededBefore = seededConstFallbackCount();
      const code = emitStmtRecorded(stmt, sideLists, () => emitTopStmt(stmt, groupEmitOpts));
      // s441 (S440 F4) — a top-level logic statement is module-init code, outside
      // every function body the lexical escape check walks: `${ const checks =
      // [isOk] }` then `checks[0](x)` in a fn handed out a Promise-returning server
      // fn as a plain value. Report every async-colored fn this statement uses as a
      // value (calls here are owned by the module-init await paths, unchanged).
      // Only the user's own declarations / expression statements: a `lift` (or any
      // other markup-lowering node) emits compiler-built DOM code — a component's
      // callback prop lowered to `el.setAttribute("onX", fn)` is not the user's
      // value flow, and the recognizer must not read compiler text as user intent.
      const _tlKind = (stmt as any).kind as string | undefined;
      const _tlUserStmt = _tlKind === "let-decl" || _tlKind === "const-decl" || _tlKind === "tilde-decl" ||
        _tlKind === "lin-decl" || _tlKind === "state-decl" || _tlKind === "bare-expr";
      if (code && _tlUserStmt && (stmt as any)._onMountEffect !== true) {
        const _tlUses = analyzeRawJsFragment(code, freeAsyncResolverFromFacts(clientAsyncFactsOf(ctx)));
        if (_tlUses && _tlUses.escapes.length > 0) {
          for (const err of jsAsyncUsesErrors({ calls: [], escapes: _tlUses.escapes }, (stmt as any).span, ctx.filePath)) errors.push(err);
        }
      }
      const _sideRange = {
        nested: [_nestedBefore, nestedListRef ? nestedListRef.length : 0] as [number, number],
        errs: [_errsBefore, errors.length] as [number, number],
        seededConst: seededConstFallbackCount() !== _seededBefore,
      };

      // GH #237 (fail-open, S293) — `on mount { … }` calling a server function.
      //
      // SPEC §13.2: "The compiler SHALL insert `await` at every call site where a
      // server-generated fetch call is made." Inside a scrml `function` body that
      // already holds: `emit-functions` colours the fn `async` and
      // `scheduleStatements` -> `injectPromiseAwait` inserts the `await`. A
      // desugared `on mount { … }` body (§6.7.1a) had NEITHER — it is emitted at
      // MODULE scope, and the chunk body is a SYNC IIFE where `await` is illegal,
      // so every server call in a mount block landed as a bare, unawaited Promise:
      //
      //     const u = _scrml_fetch_loadMe_2(1);          // a PENDING Promise
      //     if (u === null || u === undefined) { … }     // ALWAYS false
      //
      // That is fail-OPEN: an `if (u is not) { redirect("/login") }` sign-in guard
      // can never take its deny branch, and `u.type` is `undefined` so every role
      // test downstream silently fails. (The sibling reactive-cell destination
      // `@you = loadMe(1)` was already correct — emit-client.ts lifts it into its
      // own `(async () => _scrml_reactive_set(…, await …))()`.)
      //
      // Fix: give the mount block the async scope §13.2 requires. The body runs
      // inside a self-contained `(async () => { … })()` — the same shape, and the
      // same `injectPromiseAwait` await policy, the two already-correct paths use.
      // `on mount { … }` is a fire-and-forget lifecycle effect (§6.7.1a), and its
      // locals are BLOCK-scoped in source, so nothing outside the block can
      // reference them: the wrap changes no visible binding. Gated on the body
      // actually calling a server fn — a mount block without one emits
      // byte-identically to before.
      // s441 (g-server-call-in-inline-handler-condition-unawaited) — the lift above
      // awaited only DIRECT server-fn calls in statement positions: a server call
      // in a `.some` callback, a nested helper wrapping one (`function inner(x) {
      // return isOk(x) }` then `if (inner(1))`), and a call to a transitively-async
      // CLIENT fn all stayed bare — a Promise tested as a boolean, true for every
      // input. The body is now analysed with acorn against the SAME async facts the
      // client function bodies use: every async call in an await-legal position is
      // awaited (the block becomes async), a nested helper that reaches one is
      // emitted `async`, a clean-family callback is lifted to its awaited
      // combinator, and what cannot be awaited — or an async fn used as a value
      // (S440 F4) — fails closed. A body that does not parse keeps the old lift.
      if (code && (stmt as any)._onMountEffect === true) {
        const _mountFacts = clientAsyncFactsOf(ctx);
        // s470-await-residue (§13.8 (i)) — the handler-root policy: a write is awaited in place
        // unless it is the block's sole root statement, so a later statement of the block reads
        // the settled cell (it read the pre-call value under the detached lift).
        const colored = colorAsyncStatements(code, freeAsyncResolverFromFacts(_mountFacts),
          { handlerRoot: true, reactiveArg1SkipKeep: activeSseFnNames() });
        if (colored) {
          for (const err of jsAsyncUsesErrors(colored, (stmt as any).span, ctx.filePath)) errors.push(err);
          if (colored.rootAsync) {
            const indented = colored.code
              .split("\n")
              .map((l) => (l.length ? "  " + l : l))
              .join("\n");
            codes.push(
              `// §6.7.1a \`on mount\` — async scope for the server calls in this block (§13.2).\n` +
              `(async () => {\n${indented}\n})().catch(_scrml_async_err => _scrml_error_boundary_log("on mount", _scrml_async_err));`,
            );
            codeStmts.push(stmt);
            stmtSideRanges.push({ ..._sideRange, onMount: true } as any);
            continue;
          }
          if (colored.code !== code) {
            codes.push(colored.code);
            codeStmts.push(stmt);
            stmtSideRanges.push({ ..._sideRange, onMount: true } as any);
            continue;
          }
        }
      }
      if (code && (stmt as any)._onMountEffect === true && ctx.routeMap && emittedCodeCallsServerFn(code, ctx.routeMap)) {
        const awaited = liftEmittedStatementAwaits(code, ctx.routeMap, ctx.filePath ?? "");
        const indented = awaited
          .split("\n")
          .map((l) => (l.length ? "  " + l : l))
          .join("\n");
        codes.push(
          `// §6.7.1a \`on mount\` — async scope for the server calls in this block (§13.2).\n` +
          `(async () => {\n${indented}\n})().catch(_scrml_async_err => _scrml_error_boundary_log("on mount", _scrml_async_err));`,
        );
        codeStmts.push(stmt);
        stmtSideRanges.push({ ..._sideRange, onMount: true } as any);
        continue;
      }

      // Bug 5 Phase 2 (S107, 2026-05-19) — Anomaly B fix.
      //
      // For pid-tagged groups (interpolation-in-markup `${...}`), bare-expr
      // bodies are CONSUMED by binding wiring at DOMContentLoaded via
      // emit-event-wiring.ts. Pre-S107 also emitted them at file-scope as
      // standalone expression statements — producing orphan no-ops like
      // `VERSION;` (from `${VERSION}`) or `_scrml_reactive_get("count");`
      // (from `${@count}`). Harmless but adopter-visible noise in inspected
      // client.js.
      //
      // Skip the file-scope emission when:
      //   - pid is set (this is an interpolation, not a file-level ${...} block)
      //   - !groupTildeCtx (tilde groups emit `let _scrml_tilde_N = ...`
      //     statements that MUST live at file-scope for the wiring closure to
      //     read them — Phase 3 will thread tilde context properly)
      //   - stmt.kind === "bare-expr" (declarations + assignments + side-
      //     effecting calls always emit; only pure read-shape statements skip)
      //   - the emitted code matches a "pure read orphan" shape: a bare
      //     identifier, dotted-path member access, or a `_scrml_reactive_get`
      //     / `_scrml_derived_get` call followed by `;`. Anything else
      //     (function calls, assignments, blocks, multi-statement output)
      //     keeps emitting to preserve side effects.
      //
      // Pure-read regex matches `IDENT;`, `IDENT.path;`, `_scrml_reactive_get("x");`,
      // `_scrml_derived_get("x");`. Doesn't match: `foo();` (call), `@x = 1;`
      // (assignment), `{ ... }` (block), multi-line output.
      //
      // S144 (6nz Bug AC) — also suppress the §36 input-state registry read
      // shape `_scrml_input_state_registry.get("id").member.chain;`. Like the
      // `_scrml_reactive_get` orphan beside it, an input-state read in an
      // interpolation `${<#cursor>.x}` is CONSUMED by the binding wiring at
      // DOMContentLoaded (emit-event-wiring.ts) and must NOT also leak as a
      // file-scope statement. It would not only be visible no-op noise — it
      // would EXECUTE before `_scrml_input_*_create` registers the state
      // (file-scope runs top-down, registration follows), so the empty
      // registry returns `undefined` and `.member` throws a fresh file-scope
      // `TypeError`. (Before S144 this shape never reached here: the read
      // compiled to the dead bare `_scrml_input_<id>_.member` form, which the
      // first regex alternative already matched and suppressed.)
      //
      // ss3 item7 (giti-006, 2026-06-19) — extend the `_scrml_(reactive|derived)_get`
      // alternative with the SAME trailing member-access / index chain the input-state
      // alternative already carries. Pre-fix it matched only the bare-cell read
      // `_scrml_reactive_get("data")` (from `${@data}`) but NOT the path read
      // `_scrml_reactive_get("data").name` (from `${@data.name}`), so a markup
      // interpolation of a dotted path leaked a spurious file-scope statement. That
      // statement is dead (its value is unused — the render wiring at DOMContentLoaded
      // is the sole consumer) AND harmful: for an async-initialized reactive whose cell
      // holds the `null` placeholder until a server fetch resolves, the file-scope
      // `null.name` THROWS at module-init, crashing the page before the fetch lands.
      // The trailing chain is member (`.path`) + index (`[k]`) ONLY — NO call
      // alternative — because a trailing call (`_scrml_reactive_get("x").map(...)`) is
      // a method invocation with side effects and MUST keep emitting at file-scope.
      if (
        pid &&
        !groupTildeCtx &&
        stmt.kind === "bare-expr" &&
        code &&
        (isVariantReadOrphanChain((stmt as { exprNode?: unknown }).exprNode) ||
        /^(?:[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*|_scrml_(?:reactive|derived)_get\([^)]*\)(?:\.[A-Za-z_$][A-Za-z0-9_$]*|\[[^\]]*\])*|_scrml_input_state_registry\.get\([^)]*\)(?:\.[A-Za-z_$][A-Za-z0-9_$]*|\[[^\]]*\]|\([^)]*\))*)\s*;?\s*$/.test(code.trim()))
      ) {
        continue;
      }

      if (code) { codes.push(code); codeStmts.push(stmt); stmtSideRanges.push(_sideRange); }
      if (stmtContainsLift(stmt)) groupHasLift = true;
      // Check for reactive deps in the emitted code (after @var rewriting)
      if (code && code.includes("_scrml_reactive_get(")) groupHasReactiveDeps = true;
      // ss21 item 1 (g-request-lift-bare-if-condition) — a `<#id>` request ref in
      // a `${ if (...) { lift } }` CONDITION lowers (Seam 2) to a deep-reactive
      // `_scrml_request_<id>` member read, NOT `_scrml_reactive_get(...)`, so the
      // detector above missed it and the lift group fell into the non-reactive
      // `else` branch below: the `if` ran ONCE at module-init and never
      // re-evaluated on fetch-resolve (loading->data) — the gated lift was frozen.
      // Treat such a read as a reactive dep so the group is `_scrml_effect`-wrapped
      // (the wrap re-runs the if on resolve and toggles the gated content, matching
      // the ${@cell}-gated lift path). Whole-token boundary guard keeps the match
      // off the `_scrml_request_<id>_fetch`/`_seq`/`_mounted` sidecars (which never
      // appear in a logic-group body anyway).
      if (code && !groupHasReactiveDeps && requestIds && requestIds.size > 0 && code.includes("_scrml_request_")) {
        for (const _rqId of requestIds) {
          const _re = new RegExp("_scrml_request_" + _rqId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![A-Za-z0-9_$])");
          if (_re.test(code)) { groupHasReactiveDeps = true; break; }
        }
      }
    }

    // S469 (g-lift-gate-placement-inherits-main-staleness-s469) — a lifted if= / show= the
    // group's statements built OPEN (its condition reads a value of this render, emit-lift.js
    // emitLiftGate) is re-evaluated only by re-running the group: the group re-renders
    // through its outer effect even when its text names no cell (the cell may be read inside
    // a called function), and even when its only other reads are inside a keyed list.
    // A group that would otherwise run ONCE at chunk scope cannot be made a re-render effect when a
    // function it declares reads its bindings (the hoisted function would read them at chunk scope,
    // where they no longer are — a ReferenceError): those gates are refused instead (fail closed).
    if (liftOpenGateCount() !== groupOpenGatesBefore) {
      if (!liftGroupWrapsOuterEffect(codes.join("\n"), groupHasReactiveDeps) && (liftGroupFnReadsItsBindings(stmts) || liftOpenGatesBlockFnHazard(groupOpenGatesBefore))) {
        refuseLiftOpenGatesSince(groupOpenGatesBefore, "the `${}` block that builds it runs once: making it re-render would move its bindings away from a function it declares");
      } else {
        _liftGroupForceRerender = true;
        groupHasReactiveDeps = true;
      }
    }

    if (codes.length === 0) continue;
    let combinedCode = codes.join("\n");

    // s427-lift-body-lowering — the mixed-case hoist guard (see
    // mixedHoistStrandsADeclaration). When the group re-renders through an outer
    // effect AND the hoisted keyed setup would read a declaration that stays inside
    // that effect, every statement that keys a list is re-emitted with its loops
    // lowered plain; the side-channel entries its first emission appended are
    // withdrawn first (reverse order keeps the earlier ranges valid).
    if (
      groupHasLift &&
      combinedCode.includes("_scrml_reconcile_list(") &&
      liftGroupWrapsOuterEffect(combinedCode, groupHasReactiveDeps) &&
      mixedHoistStrandsADeclaration(combinedCode)
    ) {
      for (let i = codes.length - 1; i >= 0; i--) {
        const r = stmtSideRanges[i] as any;
        if (!r || r.onMount || !codes[i].includes("_scrml_reconcile_list(")) continue;
        if (nestedListRef && r.nested[1] > r.nested[0]) nestedListRef.splice(r.nested[0], r.nested[1] - r.nested[0]);
        if (r.errs[1] > r.errs[0]) errors.splice(r.errs[0], r.errs[1] - r.errs[0]);
        pushLiftNonKeyed();
        try {
          const st = codeStmts[i];
          codes[i] = emitStmtRecorded(st, sideLists, () => emitTopStmt(st, groupEmitOpts));
        } finally {
          popLiftNonKeyed();
        }
      }
      combinedCode = codes.join("\n");
    }

    // The group's declarations are file scope (SPEC §7.6) exactly when its code
    // runs at chunk scope: a plain logic group, or a run-once lift group (its
    // lift-free statements stay at chunk scope in the mount-deferred split too). An
    // outer-effect group keeps them effect-local, and a nested group's live in its
    // per-instance function.
    const groupAtChunkScope = !group.nested && (!(pid && groupHasLift) || !liftGroupWrapsOuterEffect(combinedCode, groupHasReactiveDeps));
    if (groupAtChunkScope) {
      for (const n of groupNames) fileScopeNames.add(n);
      seedOwnConsts(groupNames, fileScopeNames);
    } else if (stmtSideRanges.some((r: any) => r && r.seededConst)) {
      // s427 round 2 (H1) — a keywordless write to an earlier group's `const` was
      // lowered as base's duplicate `const` on the assumption that this group's code
      // shares the chunk scope — where the duplicate fails the compile, as it did on
      // base. It does not: it runs inside the group's effect / per-instance function,
      // where that `const` would be a silent SHADOW that drops the write. The write
      // is re-emitted as the assignment it is, which throws if it ever runs.
      //
      // No codegen diagnostic is added: every statement that reaches here is a
      // keywordless write at a `${}` block's TOP level to a name an earlier block
      // bound `const` — exactly the position the type system's §50.8.5 check
      // (E-ASSIGN-004, statement form) sees across blocks, so the compile has
      // already failed on it. A second report of the same write here was a
      // duplicate (round-3 review F3). A top-level keywordless assignment appends
      // nothing to the side channels, so nothing is withdrawn.
      for (let i = 0; i < codes.length; i++) {
        const r = stmtSideRanges[i] as any;
        if (!r || !r.seededConst || r.onMount) continue;
        const st = codeStmts[i];
        codes[i] = withSeededConstsOff(groupNames, () => emitStmtRecorded(st, sideLists, () => emitTopStmt(st, groupEmitOpts)));
      }
      combinedCode = codes.join("\n");
    }

    // g-impl1-markup-if-branch-memo-stale-render-s462 — a lift group that is
    // exactly one lift-bearing `if` chain and re-renders through an effect takes
    // the arm-selector shape (emitLiftIfChainGroup): its one statement is emitted
    // again, for the arms, in place of the plain emission above. Every other
    // group keeps its plain emission, byte for byte.
    let groupIfChain: LiftIfChain | null = null;
    if (
      codes.length === 1 &&
      groupHasLift &&
      (pid || group.nested) &&
      liftGroupWrapsOuterEffect(combinedCode, groupHasReactiveDeps) &&
      codeStmts[0]?.kind === "if-stmt" &&
      stmtContainsLift(codeStmts[0]) &&
      !(stmtSideRanges[0] as any)?.onMount
    ) {
      const st = codeStmts[0];
      const seededOff = !!(stmtSideRanges[0] as any)?.seededConst && !groupAtChunkScope;
      const emitPlain = (): string => (seededOff
        ? withSeededConstsOff(groupNames, () => emitTopStmt(st, groupEmitOpts))
        : emitTopStmt(st, groupEmitOpts));
      const r = emitIfChainForArms(st, sideLists, emitPlain);
      codes[0] = r.code;
      combinedCode = r.code;
      groupIfChain = r.chain;
    }

    // A nested group NEVER reaches file scope: its statements read the row's
    // iteration names / the arm's payload bindings, which exist only as the
    // parameters of its function. The whole block (declarations included) runs
    // per instance — each row and each arm entry is its own `${}` evaluation.
    if (group.nested) {
      const fnLines = nestedLiftFnLines.get(group.nested.fnName)!;
      if (groupHasLift) emitLiftGroup(fnLines, LIFT_MOUNT_HOST_PARAM, stmts, combinedCode, groupHasReactiveDeps, groupIfChain);
      else fnLines.push(combinedCode);
      continue;
    }

    const groupLinesBefore = lines.length;
    if (pid && groupHasLift) {
      // g-todomvc-benchmark-app-dead-on-arrival-lift-target-inside-template —
      // where the lift target comes from. A host in the SSR body is in the
      // document at module init, so the group binds it eagerly (unchanged,
      // byte-identical). A host inside a mount-deferred `<template>` (emit-html
      // registered a `lift-host` binding for it) does NOT exist until the
      // template is cloned and inserted — `document.querySelector` never
      // descends into template content, so the eager bind was `null` and the
      // group either threw (`null.innerHTML`) or `_scrml_lift` fell back to
      // `document.body`, rendering the rows OUTSIDE their host. Such a group is
      // emitted as a function of the host instead; emit-event-wiring calls it
      // from `_scrml_nav_rewire` against each freshly mounted host (§17.1: every
      // false→true transition mounts a fresh clone).
      const mountHostBinding = liftHostBindings.get(pid);
      if (mountHostBinding) {
        let fnLines = liftMountFnLines.get(pid);
        if (!fnLines) {
          fnLines = [];
          liftMountFnLines.set(pid, fnLines);
          mountHostBinding.liftMountFn = liftMountFnName(pid);
        }
        // Only the RENDER work moves into the mount function; the block's
        // declarations keep file scope (SPEC §7.6) — see emitMountDeferredLiftGroup.
        const chunkLines: string[] = [];
        emitMountDeferredLiftGroup(chunkLines, fnLines, stmts, codes, codeStmts, combinedCode, groupHasReactiveDeps, groupIfChain);
        lines.push(...chunkLines);
      } else {
        emitLiftGroup(lines, `_scrml_g.document.querySelector('[data-scrml-logic="${pid}"]')`, stmts, combinedCode, groupHasReactiveDeps, groupIfChain);
      }
    } else {
      lines.push(combinedCode);
    }
    // S468 (§19.6.6) — run this boundary block's module-init code inside the
    // catch of every enclosing boundary (only when it lowered a boundary check —
    // any other group's emission is unchanged).
    if (groupBoundaryChain && boundaryChecksEmittedCount() !== groupChecksBefore) {
      const emitted = lines.splice(groupLinesBefore).join("\n");
      const wrapped = wrapBoundaryRenderLogic(emitted, groupBoundaryChain);
      if (!wrapped.ok) {
        errors.push(new CGError(
          "E-ERROR-002",
          wrapped.reason === "deferred"
            ? "E-ERROR-002: a failable call made inside an '<errorBoundary>' is evaluated later than the render " +
              "(a derived value's formula, an initializer re-run on reset, or a block re-run by a reactive effect), " +
              "outside the boundary's catch, so the boundary cannot handle it. Handle it in place with '!{}' or " +
              "'match', or bind it in a plain statement (`const v = f(…)`) of the boundary's content."
            : "E-ERROR-002: a failable call made while rendering inside an '<errorBoundary>' could not be placed " +
              "inside the boundary's catch, so the boundary cannot handle it. Handle it in place with '!{}' or 'match'.",
          (stmts[0] as any)?.span ?? { file: fileAST.filePath ?? "", start: 0, end: 0, line: 1, col: 1 },
        ));
      } else {
        lines.push(wrapped.code);
      }
    }
  }
  setLiftGroupWindow(false);
  _liftGroupForceRerender = false;
  setEachLiftRegistry(prevEachLiftRegistry);
  setEachIfGateEnv(prevEachIfGateEnv);
  setEachMapSetNames(prevEachMapSetNames);

  // Emit each mount-deferred lift group as `function _scrml_lift_mount_<pid>(host, _scrml_effect, _scrml_effect_static)`.
  // The two effect constructors are PARAMETERS so every effect the group's code
  // creates — lexically, at any depth (the outer re-render effect, the keyed
  // list's static effect, per-item effects) — goes through the tracking pair
  // `_scrml_lift_mount_run` passes in, and is disposed when the mount that
  // created it is torn down. Effects elsewhere in the file are untouched. The
  // declaration hoists within the chunk scope, so its position is immaterial.
  // The group's lines are NOT re-indented: they may carry multi-line string
  // literals whose content indentation would change.
  if (liftMountFnLines.size > 0) {
    lines.push("");
    lines.push("// --- lift groups whose host is inside a mount-deferred <template> (§17.1); bound per mount from _scrml_nav_rewire ---");
    lines.push(...LIFT_MOUNT_RUN_HELPER);
    for (const [pid, fnLines] of liftMountFnLines) {
      lines.push(`function ${liftMountFnName(pid)}(${LIFT_MOUNT_HOST_PARAM}, _scrml_effect, _scrml_effect_static) {`);
      lines.push(...fnLines);
      lines.push("}");
    }
  }

  // Nested lift groups (an `<each>` row / a match or engine arm): same
  // host-parameterised shape as the mount groups above, plus the instance scope
  // as trailing parameters. Every registered group gets its function even if it
  // lowered to nothing — its caller was already emitted.
  if (nestedLiftGroups.length > 0) {
    lines.push("");
    lines.push("// --- lift groups whose host is created per instance (<each> row, match/engine arm); run from the row factory / arm wire fn ---");
    lines.push(...NESTED_LIFT_RUN_HELPERS);
    for (const ng of nestedLiftGroups) {
      lines.push(`function ${ng.fnName}(${[LIFT_MOUNT_HOST_PARAM, "_scrml_effect", "_scrml_effect_static", ...ng.params].join(", ")}) {`);
      lines.push(...ng.prologue);
      lines.push(...(nestedLiftFnLines.get(ng.fnName) ?? []));
      lines.push("}");
    }
  }

  // g-impl1-markup-if-branch-memo-stale-render-s462 — the arm-run driver of a
  // `${ if … }` lift group's arm-selector shape (emitLiftIfChainGroup). A
  // function declaration, so it hoists to every group that calls it.
  if (_liftBranchRunUsed) {
    const _sofar = lines.join("\n");
    const _scoped = OWNER_TRACKED_MARKERS.some((m) => _sofar.includes(m));
    lines.push("");
    lines.push(LIFT_BRANCH_RUN_BANNER);
    lines.push(...(_scoped ? LIFT_BRANCH_RUN_HELPER_SCOPED : LIFT_BRANCH_RUN_HELPER));
  }

  // Step 4c: Generate <var server> READ-authority sync infrastructure (§52.6).
  // Under the Q1=C / Q2=WF ruling §52 generates the READ path only (initial
  // load + SSR + E-AUTH). The WRITE is the developer's own `?{}` server fn
  // (§52.6.2 / §52.6.6) — NO `_scrml_server_sync_<var>` stub and NO optimistic
  // subscriber are emitted. An assignment lands locally via the ordinary
  // reactive set (that IS the immediate-local property); errors surface at the
  // dev's awaited server-fn call site.
  //
  // §52.8 (ssr-b-substrate) — SSR pre-render seed application. The compiler-
  // emitted SSR HTML-composition route (emit-server.ts) injects
  // window.__scrml_ssr_state={…} with the server-authoritative cell values
  // (redacted at the §14.8.9 egress sink). _scrml_ssr_seed_apply() applies them
  // HERE — after the top-level cell-init (Step 4b, placeholders) so it OVERRIDES
  // the placeholder, and BEFORE the fetch IIFEs below (which then skip the RTT
  // per _scrml_ssr_seeded) AND before the engine A-leg/E-leg hydration (emitted
  // after emitReactiveWiring) so a server=@cell engine reads a real value at
  // construction. Gated on having ≥1 server-authority cell — a non-server-
  // authority page emits no seed-apply (byte-identical; the 'ssr' runtime chunk
  // tree-shakes out). Absent SSR at request time, the helper is a runtime no-op.
  const serverVarDecls = collectServerVarDecls(fileAST);
  const serverAuthorityTypesForSeed = collectServerAuthorityTypes(fileAST);
  if (serverVarDecls.length > 0 || serverAuthorityTypesForSeed.length > 0) {
    lines.push("");
    lines.push("// --- §52.8 SSR pre-render seed application (ssr-b-substrate) ---");
    // navigate-wave1b #5 — when this page is a <program> shell (has an <outlet>),
    // emit the compile-time set of program-top-level (shell) cell names so the
    // soft-nav REHYDRATE seed-apply (_scrml_ssr_seed_apply(true)) can skip them: a
    // mutated shell cell (nav counter, sidebar toggle) MUST survive a soft nav, not
    // reset to the fetched route's SSR-initial value. The INITIAL page load seeds
    // everything (the bare _scrml_ssr_seed_apply() below). Only a shell that has ≥1
    // shell cell overlapping the seed needs the set — gate on that intersection so
    // a route-only-seed page emits nothing (byte-identical to before).
    if (fileHasOutlet(fileAST)) {
      const shellCells = collectShellCellNames(fileAST);
      const seedShellCells: string[] = [];
      for (const decl of serverVarDecls) {
        const n = decl.name as string;
        if (shellCells.has(n)) seedShellCells.push(n);
      }
      for (const decl of serverAuthorityTypesForSeed) {
        const n = decl.name as string;
        if (shellCells.has(n)) seedShellCells.push(n);
      }
      if (seedShellCells.length > 0) {
        const entries = seedShellCells.map((n) => `${JSON.stringify(n)}: true`).join(", ");
        lines.push(`// navigate-wave1b #5 — shell cells skipped by the soft-nav rehydrate seed-apply.`);
        // Published on globalThis as well as declared: the chunk body is wrapped
        // in a per-chunk IIFE (chunk-namespacing N3), and `_scrml_ssr_seed_apply`
        // in the RUNTIME probes this by bare name (`typeof _scrml_shell_cells
        // !== "undefined"`). A bare `var` inside the wrap is invisible to it, so
        // the soft-nav shell-skip would silently stop working. This is the ONLY
        // chunk-declared global the runtime reads by name — audited, not assumed.
        lines.push(`var _scrml_shell_cells = { ${entries} };`);
        lines.push(`if (typeof _scrml_g !== "undefined") _scrml_g._scrml_shell_cells = _scrml_shell_cells;`);
      }
    }
    lines.push("_scrml_ssr_seed_apply();");
  }
  if (serverVarDecls.length > 0) {
    lines.push("");
    lines.push("// --- <var server> read-authority sync (§52.6, compiler-generated) ---");
    // §8.11: if ≥2 callable initExprs share this page, coalesce their initial
    // loads into one /__mountHydrate fetch instead of N per-var async IIFEs.
    // There is no write route to coalesce (§8.11.3) — writes are the dev's `?{}`.
    const callableDecls = callableServerVarDecls(serverVarDecls);
    const coalesceMount = callableDecls.length >= 2;
    for (const decl of serverVarDecls) {
      const varName: string = decl.name as string;
      // §52.6.5 Pattern C (S216 disposition A): a `<var server> = ?{…}` decl
      // carries a structured `sqlNode` (ss1 item-3 leak-stop) — the inline `?{}`
      // IS the cell's mount load. A PARAM-FREE query loads via the
      // `/__serverLoad/<var>` route (POST empty body, mirror of Tier-1). A
      // PARAM-BEARING query (`?{ … ${@cell} … }`) needs POST-body param-passing
      // (bounded follow-on) — it emits NO load here; the type system surfaces
      // W-AUTH-004 so the dev sees the cell will not hydrate.
      // §52 (S233) — pass the ambient-active flag so a Fork-3 row-scope query
      // (`?{ … ${@currentUser.id} … }`) classifies as sql-load (server-resolvable),
      // not param-bearing, when no user `<currentUser>` cell shadows the name.
      const loadKind = serverVarDeclLoadKind(decl, !collectReactiveVarNames(fileAST).has("currentUser"));
      if (loadKind === "sql-load") {
        for (const l of emitDeclRhsSqlLoad(varName)) lines.push(l);
        continue;
      }
      if (loadKind === "param-bearing") {
        // No load emitted (W-AUTH-004 diagnostic owns the dev-facing nudge).
        continue;
      }
      // Phase 4d: ExprNode-first, string fallback
      const initExpr: string = (decl as any).initExpr ? emitStringFromTree((decl as any).initExpr) : (typeof decl.init === "string" ? decl.init : "");
      // Emit per-var initial-load IIFE only when NOT coalescing OR when this var
      // is not callable (callable subset is handled by the unified fetch below).
      const isCallable = !!initExpr && initExpr.includes("(");
      if (!coalesceMount || !isCallable) {
        for (const l of emitInitialLoad(varName, initExpr)) lines.push(l);
      }
    }
    if (coalesceMount) {
      const coalescedNames = callableDecls.map((d) => d.name as string);
      for (const l of emitUnifiedMountHydrate(coalescedNames)) lines.push(l);
    }
  }

  // Step 4c.1: §52.3.5 Tier-1 server-authority TYPE read-authority load.
  // For each `< Type authority="server" table="…">` instance, emit the
  // `SELECT * FROM <table>` initial load on mount (§52.6.1). The query runs
  // server-side via the compiler-generated `/__serverLoad/<var>` route
  // (emitted by generateServerJs); the client fetches it and lands the rows.
  // The WRITE is the developer's own `?{}` server fn (§52.6.2, Q1=C).
  const serverAuthorityTypes = collectServerAuthorityTypes(fileAST);
  if (serverAuthorityTypes.length > 0) {
    lines.push("");
    lines.push("// --- Tier-1 server-authority type read-authority load (§52.3.5/§52.6.1) ---");
    for (const decl of serverAuthorityTypes) {
      const varName: string = decl.name as string;
      const table: string = (decl as any).serverAuthorityTable as string;
      for (const l of emitServerAuthorityLoad(varName, table)) lines.push(l);
    }
  }

  // Single-pass classification of markup nodes (replaces 5 independent AST walks)
  const { lifecycleNodes, inputStateNodes, requestNodes, apiDeclNodes, timeoutNodes, regionOrderedNodes } =
    classifyMarkupNodes(getNodes(fileAST));

  // Steps 5 + 5c are ONE source-ordered pass — §20.8.8 step 3.
  //
  // "Bodies associated with the region run in declaration order." `<timer>`,
  // `<poll>` and `<request>` are three of the six construct kinds §6.7.2.1
  // associates with an element scope or route region, so their EMITTED order
  // must follow their DECLARED order. Emitting them as two sequential bucket
  // passes could not express that: every `<timer>` preceded every `<request>`
  // regardless of authoring, so a `<timer>` declared SECOND ran before a
  // `<request>` declared FIRST. (§20.8.8(6) makes the first rendering of route
  // content a `route-enter`, so this clause binds a page that never navigates —
  // at module init the emitted order IS the run order.)
  //
  // DELIBERATELY NOT WIDENED: `<keyboard>`/`<mouse>`/`<gamepad>` (Step 5b),
  // `<channel>` (Step 5.5) and `<timeout>` (Step 5d) are NOT in §6.7.2.1's set.
  // They keep their own passes, their own relative order, and their own emitted
  // text. Reordering them would be a semantics change with no clause behind it.
  //
  // WHERE the merged block lands: at the slot of whichever in-set bucket emitted
  // FIRST under the legacy bucket ordering — the lifecycle slot when the file
  // declares any `<timer>`/`<poll>`, the request slot otherwise. SPEC constrains
  // the in-set bodies relative to EACH OTHER and says nothing about their
  // position relative to the out-of-set kinds, so this rule is chosen to hold
  // the out-of-set neighbours still: a file declaring only ONE of the two in-set
  // kinds emits byte-identically to the pre-fix output, and only a file that
  // actually interleaves them moves.
  const regionWiringAtLifecycleSlot = lifecycleNodes.length > 0;
  // Deep-walked api-decl set (classifyMarkupNodes descends into <program>/
  // <page>/engine bodies) — getNodes() top-level-only missed a wrapped <api>.
  // §60.4 — `<request api="endpointName">` (typed external API) resolves here.
  const apiEndpoints: Map<string, ApiEndpointForEmit> =
    requestNodes.length > 0 ? buildApiEndpointRegistry(apiDeclNodes) : new Map();
  const emitRegionOrderedWiring = (): void => {
    let previousKind: RegionBodyKind | null = null;
    for (const { kind, node } of regionOrderedNodes) {
      // One section header per contiguous RUN of the same kind, so a file that
      // declares only timers or only requests reads exactly as it did before.
      if (kind !== previousKind) {
        lines.push("");
        lines.push(
          kind === "lifecycle"
            // Step 5: <timer> / <poll> lifecycle initialization (§6.7.5, §6.7.6)
            ? "// --- lifecycle initialization (compiler-generated) ---"
            // Step 5c: <request> single-shot async fetch initialization (§6.7.7)
            : "// --- request async fetch initialization (§6.7.7, compiler-generated) ---",
        );
        previousKind = kind;
      }
      const emitted = kind === "lifecycle"
        ? emitLifecycleNode(node, errors, fileAST.filePath ?? "", hostEngineFacts(emitOpts))
        : emitRequestNode(node, errors, fileAST.filePath ?? "", apiEndpoints, collectDerivedVarNames(fileAST));
      for (const l of emitted) lines.push(l);
    }
  };

  if (regionWiringAtLifecycleSlot) emitRegionOrderedWiring();

  // Step 5b: Generate <keyboard>, <mouse>, <gamepad> input state initialization (§35)
  if (inputStateNodes.length > 0) {
    lines.push("");
    lines.push("// --- input state initialization (compiler-generated) ---");
    for (const isNode of inputStateNodes) {
      const isLines = emitInputStateNode(isNode, errors, fileAST.filePath ?? "");
      for (const l of isLines) lines.push(l);
    }
  }

  // Step 5.5: Generate <channel> client-side WebSocket initialization (§35)
  const channelNodes = ctx.analysis?.channelNodes ?? collectChannelNodes(getNodes(fileAST));
  if (channelNodes.length > 0) {
    // S81 audit fix F.2 (§38.3.1): parse project-level <program channel-reconnect=>
    // default once and thread to every channel's client-side emitter. Per-channel
    // <channel reconnect=> wins over the project default; both absent → 2000ms.
    const mwConfig = (fileAST as any)?.middlewareConfig ?? null;
    const channelReconnectRaw = mwConfig?.channelReconnect ?? null;
    const projectReconnectDefault = parseChannelReconnect(channelReconnectRaw);
    lines.push("");
    lines.push("// --- channel WebSocket client initialization (§35, compiler-generated) ---");
    for (const chNode of channelNodes) {
      const chLines = emitChannelClientJs(chNode, errors, fileAST.filePath ?? "", projectReconnectDefault);
      for (const l of chLines) lines.push(l);
    }
  }

  // Step 5c: <request> initialization is emitted by the merged source-ordered
  // pass above (see the §20.8.8 step 3 note at Step 5). It runs HERE — after
  // input-state and channel — when the file declares no `<timer>`/`<poll>`,
  // which reproduces the legacy bucket position exactly.
  if (!regionWiringAtLifecycleSlot) emitRegionOrderedWiring();

  // Step 5d: Generate <timeout> single-shot timer initialization (§6.7.8)
  if (timeoutNodes.length > 0) {
    lines.push("");
    lines.push("// --- timeout single-shot timer initialization (§6.7.8, compiler-generated) ---");
    for (const toNode of timeoutNodes) {
      const toLines = emitTimeoutNode(toNode, errors, fileAST.filePath ?? "", hostEngineFacts(emitOpts));
      for (const l of toLines) lines.push(l);
    }
  }

  // Step 6: Generate CSS variable bridge
  const cssBridges = ctx.analysis?.cssBridges ?? collectCssVariableBridges(getNodes(fileAST));
  if (cssBridges.length > 0) {
    lines.push("");
    lines.push("// --- CSS variable bridge (compiler-generated) ---");

    for (const bridge of cssBridges) {
      // A reactive CSS custom property is ALWAYS set on `document.documentElement`
      // (`:root`). Components are compile-time INLINED — there is no per-instance
      // runtime element, and every cell reaching this path is a global reactive
      // cell. The custom property set on :root inherits into the component's inline
      // `style="… var(--scrml-name)"` (§65.3.1 @scope bounds matching not
      // inheritance; §25.5 custom-prop inheritance). A prior `bridge.scoped`
      // ternary targeted an undefined `_scrml_el` stub for a per-instance runtime
      // that does not exist → `ReferenceError: _scrml_el is not defined` on load.
      const target = `_scrml_g.document.documentElement`;

      if (bridge.isExpression) {
        const exprJs: string = bridge.expr.replace(
          /@([A-Za-z_$][A-Za-z0-9_$]*)/g,
          `_scrml_reactive_get("$1")`
        );
        const evalFn = genVar("css_expr");
        lines.push(`function ${evalFn}() { return ${exprJs}; }`);
        lines.push(`${target}.style.setProperty(${JSON.stringify(bridge.customProp)}, ${evalFn}());`);
        if (bridge.refs.length > 0) {
          lines.push(`_scrml_effect(() => ${target}.style.setProperty(${JSON.stringify(bridge.customProp)}, ${evalFn}()));`);
        }
      } else {
        lines.push(`${target}.style.setProperty(${JSON.stringify(bridge.customProp)}, _scrml_reactive_get(${JSON.stringify(bridge.varName)}));`);
        lines.push(`_scrml_effect(() => ${target}.style.setProperty(${JSON.stringify(bridge.customProp)}, _scrml_reactive_get(${JSON.stringify(bridge.varName)})));`);
      }
    }
  }

  // §20.8.3 link-boost (i27) NOTE: the delegated `_scrml_link_ensure_click()`
  // boot call is NOT emitted here. It MUST register its document-level click
  // listener AFTER the author's delegated onclick handlers so an author
  // `event.preventDefault()` is visible to link-boost's `if (e.defaultPrevented)`
  // top-guard (S239 HIGH — reactiveLines land at client-body top level, BEFORE
  // the author delegation which registers inside DOMContentLoaded). The boot
  // call is emitted by generateClientJs AFTER `eventLines`, wrapped in its own
  // DOMContentLoaded handler, so its registration follows the author's.
  return lines;
}

// ---------------------------------------------------------------------------
// navigate-wave1b #5 — persistent-shell cell membership
// ---------------------------------------------------------------------------

/**
 * Collect the names of PROGRAM-TOP-LEVEL (shell) cells — `state-decl`s declared
 * OUTSIDE any `<outlet>`/`<page>` region — so the soft-nav rehydrate seed-apply
 * can SKIP re-seeding them (finding #5). A shell cell (a nav counter, a sidebar
 * toggle) belongs to the persistent `<program>` shell that survives a soft nav;
 * re-applying the fetched route's SSR-initial value would RESET a value the user
 * mutated. A cell declared INSIDE the outlet/page IS route-scoped and re-seeds
 * with the new route's values on every swap.
 *
 * The walk mirrors `classifyMarkupNodes`'s `insideOutlet` region tracking, but
 * (a) descends into `logic` bodies (where `state-decl`s live — the classifier
 * SKIPS them) and (b) treats `<outlet>` AND `<page>` as region boundaries.
 * Membership is COMPILE-TIME only — no runtime shortcut (per the finding).
 */
function collectShellCellNames(fileAST: any): Set<string> {
  const shell = new Set<string>();
  function visit(nodeList: any[], insideRegion: boolean): void {
    if (!Array.isArray(nodeList)) return;
    for (const node of nodeList) {
      if (!node || typeof node !== "object") continue;
      // A cell declared OUTSIDE any outlet/page region is a shell cell.
      if (node.kind === "state-decl" && node.name && !insideRegion) {
        shell.add(node.name as string);
      }
      // An <outlet>/<page> subtree is route-scoped: descend with the region bit set.
      let childRegion = insideRegion;
      if (node.kind === "markup") {
        const tag: string = node.tag ?? "";
        if (tag === "outlet" || tag === "page") childRegion = true;
      }
      if (node.kind === "logic" && Array.isArray(node.body)) visit(node.body, insideRegion);
      if (Array.isArray(node.children)) visit(node.children, childRegion);
      if (node.kind === "engine-decl" && Array.isArray((node as any).bodyChildren)) {
        visit((node as any).bodyChildren, insideRegion);
      }
      // Control-flow bodies carry the region bit unchanged.
      if (node.kind === "match-stmt" && Array.isArray((node as any).body)) visit((node as any).body, insideRegion);
      if (node.kind === "if-stmt") {
        if (Array.isArray((node as any).consequent)) visit((node as any).consequent, insideRegion);
        if (Array.isArray((node as any).alternate)) visit((node as any).alternate, insideRegion);
      }
    }
  }
  visit(getNodes(fileAST), false);
  return shell;
}

/**
 * Does the file contain an `<outlet>` anywhere in its markup? Soft-nav (and thus
 * the `_scrml_shell_cells` skip) is only applicable to a `<program>` shell with a
 * swap region, so `_scrml_shell_cells` is emitted only when an outlet is present.
 */
export function fileHasOutlet(fileAST: any): boolean {
  let found = false;
  function visit(nodeList: any[]): void {
    if (found || !Array.isArray(nodeList)) return;
    for (const node of nodeList) {
      if (found) return;
      if (!node || typeof node !== "object") continue;
      if (node.kind === "markup" && node.tag === "outlet") { found = true; return; }
      if (Array.isArray(node.children)) visit(node.children);
      if (node.kind === "engine-decl" && Array.isArray((node as any).bodyChildren)) visit((node as any).bodyChildren);
    }
  }
  visit(getNodes(fileAST));
  return found;
}

// ---------------------------------------------------------------------------
// Single-pass markup classification (replaces 5 independent AST walks)
// ---------------------------------------------------------------------------

/**
 * §6.7.2.1 associates six construct kinds with the nearest enclosing element
 * scope OR route region: `${}` logic blocks, `on mount` bodies, `<request>`,
 * `<timer>`, `<poll>` and `cleanup()` registrations. THREE of those six are
 * classified by this walk — `<timer>`/`<poll>` (`"lifecycle"`) and `<request>`
 * (`"request"`) — and §20.8.8 step 3 requires them to run in DECLARATION order.
 *
 * `<keyboard>`/`<mouse>`/`<gamepad>`, `<channel>` and `<timeout>` are NOT in
 * §6.7.2.1's set and are deliberately absent from this ordering.
 */
type RegionBodyKind = "lifecycle" | "request";

interface RegionOrderedWiring {
  kind: RegionBodyKind;
  node: any;
}

interface WiringCollections {
  lifecycleNodes: any[];
  inputStateNodes: any[];
  requestNodes: any[];
  apiDeclNodes: any[];
  timeoutNodes: any[];
  /**
   * The §6.7.2.1 region-associated bodies this walk classifies, in SOURCE
   * (declaration) order — the interleaving of `lifecycleNodes` and
   * `requestNodes` that the per-bucket arrays cannot express. The walk below is
   * a pre-order DFS, and a markup node is pushed BEFORE its children are
   * visited, so push order is source order.
   */
  regionOrderedNodes: RegionOrderedWiring[];
}

/**
 * Walk the AST once and classify markup nodes into all 5 wiring buckets.
 *
 * Behavioral notes:
 * - Skips kind === "logic" block children (matches collectLifecycleNodes and
 *   collectInputStateNodes, the dominant behavior of 4/5 original collectors).
 * - Valid scrml does not place timer/poll/request/timeout inside logic blocks,
 *   so the logic-block skip is safe for all well-formed AST.
 */
function classifyMarkupNodes(nodes: any[]): WiringCollections {
  const result: WiringCollections = {
    lifecycleNodes: [],
    inputStateNodes: [],
    requestNodes: [],
    apiDeclNodes: [],
    timeoutNodes: [],
    regionOrderedNodes: [],
  };

  function visit(nodeList: any[], insideOutlet = false): void {
    for (const node of nodeList) {
      if (!node || typeof node !== "object") continue;

      if (node.kind === "markup") {
        const tag: string = node.tag ?? "";
        // navigate-wave1b M1 Phase 4 — an <outlet> descendant is region-resident:
        // a <timer>/<poll> lexically inside the outlet belongs to the swappable
        // region, so its cleanup routes into _scrml_region_cleanups (torn down on
        // soft nav), not the boot-once beforeunload path. A shell-level timer
        // (outside the outlet) keeps the module-init path untouched.
        //
        // SCOPE OF THIS PREDICATE — read before "fixing" it (S314, traced by
        // execution). `insideOutlet` means "a lexical descendant of an <outlet>
        // node in THIS file's AST". Real route content is never that: the
        // <outlet> is a slot in the SHELL file and the route body lives in its
        // own `pages/*.scrml`, which the router fills at navigation time. So
        // this flag covers a degenerate authoring shape and MISSES the case that
        // actually occurs — that is `g-route-timer-poll-not-stopped-on-soft-nav`
        // (HIGH, open).
        //
        // Note the divergence from `collectShellCellNames` above, which decides
        // the SAME shell-vs-region question for cells and treats BOTH <outlet>
        // and <page> as region boundaries. The two walks disagree, and the
        // cell walk is the one that matches §6.7.2.1.
        //
        // Widening this predicate to `|| tag === "page"` is NOT sufficient on its
        // own and MUST NOT be landed alone — measured S314, three ways:
        //   1. A route chunk's module-init runs INSIDE the injection window of
        //      the same navigation that is about to tear down the OUTGOING
        //      region (`_scrml_nav_load_chunks` -> onDone -> swap ->
        //      `_scrml_teardown_region`), so the INCOMING route's timer is
        //      registered and then immediately drained. Route timers become dead
        //      on arrival.
        //   2. A chunk that is already loaded is never re-injected
        //      (`_scrml_nav_missing_chunks` keys on the live document's script
        //      set), so nothing restarts a route timer on RE-ENTRY. §20.8.8
        //      step 3 is unbuilt.
        //   3. In the single-file <page> form every page's timer starts at the
        //      same module-init in ONE chunk, so the first navigation drains the
        //      timers of every page including the one being entered.
        // See `docs/changes/route-region-teardown/SCOPING.md` for the traces.
        const childInsideOutlet = insideOutlet || tag === "outlet";

        if (tag === "timer" || tag === "poll") {
          if (insideOutlet) node._outletResident = true;
          result.lifecycleNodes.push(node);
          result.regionOrderedNodes.push({ kind: "lifecycle", node });
        } else if (tag === "keyboard" || tag === "mouse" || tag === "gamepad") {
          // navigate-wave1b #7 — an <keyboard>/<mouse>/<gamepad> lexically inside the
          // outlet is region-resident: its GLOBAL document/window listeners must be
          // torn down on a soft-nav swap (else they leak, double-firing against the
          // old route's cells). Route its destroy into _scrml_region_cleanups, the
          // same treatment <timer>/<poll> get. A SHELL-level input handler keeps the
          // boot-once cleanup path so it survives navigation.
          if (insideOutlet) node._outletResident = true;
          result.inputStateNodes.push(node);
        } else if (tag === "request") {
          result.requestNodes.push(node);
          result.regionOrderedNodes.push({ kind: "request", node });
        } else if (tag === "timeout") {
          result.timeoutNodes.push(node);
        }

        // Recurse into markup children (carry the outlet-residence flag).
        if (Array.isArray(node.children)) {
          visit(node.children, childInsideOutlet);
        }
        continue;
      }

      // §60.4 'api-decl' nodes are NOT kind==="markup" (they are their own
      // top-level kind), and they nest inside the '<program>'/'<page>' markup
      // subtree in the canonical app shape. Collect them here so emitRequestNode's
      // api= mode can build its endpoint registry from the DEEP-walked set
      // (getNodes() returns only top-level nodes, so a wrapped <api> was missed).
      if (node.kind === "api-decl") {
        result.apiDeclNodes.push(node);
        continue;
      }

      // Skip logic block children — reactive-wiring nodes are not inside logic blocks
      if (node.kind === "logic" && Array.isArray(node.body)) {
        continue;
      }

      // Phase A10 (S78, 2026-05-10) — descend into engine-decl.bodyChildren
      // so reactive-wiring nodes (lifecycle <timer>/<poll>, input-state
      // <keyboard>/<mouse>/<gamepad>, <request>, <timeout>)
      // INSIDE engine state-child bodies are discovered. Without this
      // branch, non-renderable wiring elements declared inside arm bodies
      // would be silently dropped.
      //
      // Per PHASE-0-SURVEY §3 walker-affected list: this is the
      // recursive descent for emit-reactive-wiring's `classifyMarkupNodes`
      // pass. Body-render itself is emitted via the dispatcher in
      // emit-engine.ts; this branch is only for OTHER reactive surfaces
      // that may incidentally appear inside arm bodies.
      if (node.kind === "engine-decl" && Array.isArray((node as any).bodyChildren)) {
        visit((node as any).bodyChildren, insideOutlet);
        continue;
      }

      // §17.1.1 if-chain — an `if=`/`else-if=`/`else` chain WITH an else arm is
      // collapsed into `{kind:"if-chain", branches:[{condition, element}],
      // elseBranch}`, whose branch bodies live under `branches[].element` +
      // `elseBranch`, NOT `children` — so the generic recurse below misses them
      // and a `<timer>`/`<poll>` (or any reactive-wiring node) declared inside a
      // chain branch is silently dropped (`_scrml_timer_start` never emitted).
      // Descend via the shared enumerator, the same fact every sibling walk uses.
      // g-timer-in-if-chain-branch-never-starts. `ifChainChildNodes` returns [] for
      // any non-if-chain node, so this is a no-op elsewhere.
      for (const branchBody of ifChainChildNodes(node)) {
        visit([branchBody], insideOutlet);
      }

      // Recurse into all other node kinds
      if (Array.isArray(node.children)) {
        visit(node.children, insideOutlet);
      }
    }
  }

  visit(nodes);
  return result;
}

// ---------------------------------------------------------------------------
// Lifecycle node emission
// ---------------------------------------------------------------------------

function emitLifecycleNode(node: any, errors: CGError[], filePath: string, engineFacts: Record<string, unknown> = {}): string[] {
  const lines: string[] = [];
  const tag: string = node.tag ?? "timer";
  const attrs: any[] = node.attrs ?? node.attributes ?? [];
  const children: any[] = node.children ?? [];
  const span = node.span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 };

  const attrMap = new Map<string, any>(attrs.map((a: any) => [a.name, a]));

  const intervalAttr = attrMap.get("interval");
  let intervalMs: number | null = null;
  if (intervalAttr) {
    const v = intervalAttr.value;
    if (v?.kind === "string-literal") {
      intervalMs = parseInt(v.value, 10);
    } else if (v?.kind === "variable-ref") {
      const raw: string = (v.name ?? "").replace(/^@/, "");
      intervalMs = parseInt(raw, 10);
    }
  }

  if (intervalMs === null || isNaN(intervalMs) || intervalMs <= 0) {
    intervalMs = 1000;
  }

  const idAttr = attrMap.get("id");
  let timerId: string | null = null;
  if (idAttr) {
    const v = idAttr.value;
    if (v?.kind === "string-literal") timerId = v.value;
    else if (v?.kind === "variable-ref") timerId = (v.name ?? "").replace(/^@/, "");
  }

  const timerVar = timerId ? `"${timerId}"` : JSON.stringify(genVar("timer"));
  const scopeVar = JSON.stringify(genVar("scope"));

  const runningAttr = attrMap.get("running");
  let runningVarName: string | null = null;
  let runningIsAlwaysTrue = true;
  if (runningAttr) {
    const v = runningAttr.value;
    if (v?.kind === "variable-ref") {
      const raw: string = v.name ?? "";
      if (raw.startsWith("@")) {
        runningVarName = raw.slice(1);
        runningIsAlwaysTrue = false;
      } else if (raw === "true") {
        runningIsAlwaysTrue = true;
      } else if (raw === "false") {
        runningIsAlwaysTrue = false;
      }
    }
  }

  let bodyCode = "/* empty */";
  const logicChild = children.find((c: any) => c?.kind === "logic");
  if (logicChild && Array.isArray(logicChild.body) && logicChild.body.length > 0) {
    const bodyLines: string[] = [];
    for (const stmt of logicChild.body) {
      // s491 (§51.0.F) — a tick that writes an engine cell takes the engine's `rule=` check.
      const code = emitLogicNode(stmt, { boundary: "client", ...engineFacts });
      if (code) bodyLines.push(code);
    }
    // s470-await-residue (§13.8 (i)) — the tick is an action body: its async calls are awaited
    // in place, in statement order (`colorAsyncActionBody`), not left to the detached lift.
    bodyCode = colorAsyncActionBody(bodyLines.join("\n"), `<${tag}>`, span).split("\n").join("\n  ");
  }

  // §6.7.6 — a `<poll>` fires an immediate first tick on arming; a `<timer>` never does
  // (§6.7.5). The immediate tick is gated by `running=`: a `<poll running=false>` has not
  // armed, so it fires no immediate tick; a reactive `running=@cell` fires only if the cell
  // is true at arming. `<timer>` and a static `running=false` poll pass no `immediate` arg.
  let immediateArg = "";
  if (tag === "poll") {
    if (runningIsAlwaysTrue) {
      immediateArg = ", true";
    } else if (runningVarName) {
      immediateArg = `, _scrml_reactive_get(${JSON.stringify(runningVarName)})`;
    }
  }

  lines.push(`// <${tag}${timerId ? ` id="${commentText(timerId)}"` : ""}> interval=${commentText(intervalMs)}ms`);
  lines.push(`_scrml_timer_start(${scopeVar}, ${timerVar}, ${intervalMs}, function() {`);
  lines.push(`  ${bodyCode}`);
  lines.push(`}${immediateArg});`);

  if (!runningIsAlwaysTrue && !runningVarName) {
    lines.push(`_scrml_timer_pause(${scopeVar}, ${timerVar});`);
  }

  if (runningVarName) {
    const varJs = JSON.stringify(runningVarName);
    lines.push(`if (!_scrml_reactive_get(${varJs})) { _scrml_timer_pause(${scopeVar}, ${timerVar}); }`);
    lines.push(`_scrml_effect(function() {`);
    lines.push(`  if (_scrml_reactive_get(${varJs})) { _scrml_timer_resume(${scopeVar}, ${timerVar}); } else { _scrml_timer_pause(${scopeVar}, ${timerVar}); }`);
    lines.push(`});`);
  }

  // navigate-wave1b M1 Phase 4 — an OUTLET-RESIDENT <timer>/<poll> belongs to the
  // swappable region: route its stop into `_scrml_region_cleanups` so a soft nav
  // AWAY tears it down (`_scrml_teardown_region` drains it). A SHELL-level timer
  // keeps the boot-once `_scrml_register_cleanup` (beforeunload) path so it
  // survives navigation.
  //
  // SCOPE (corrected S314 — the previous wording said "the leak is closed", which
  // is true of THIS BRANCH and over-claims the CLASS). What is closed is the leak
  // for a <timer>/<poll> written LEXICALLY INSIDE `<outlet>`, which is a
  // degenerate authoring shape. Route content lives in a different file from the
  // shell that owns the <outlet>, so `_outletResident` is essentially never set
  // for it and a real route timer still takes the `else` branch below and leaks
  // across a soft nav — `g-route-timer-poll-not-stopped-on-soft-nav` (HIGH, open).
  // See the SCOPE note on `classifyMarkupNodes`'s `insideOutlet` for why widening
  // the predicate alone does not fix it.
  //
  // Restart-on-return is likewise NOT covered here. The start above runs at chunk
  // MODULE-INIT and nothing re-runs it on a later navigation, so §20.8.8 step 3
  // (route-enter re-runs region-associated bodies) is unbuilt even for the
  // outlet-resident subset.
  if (node && node._outletResident) {
    lines.push(`if (typeof _scrml_region_cleanups !== "undefined") { _scrml_region_cleanups.push(() => _scrml_timer_stop(${scopeVar}, ${timerVar})); } else { _scrml_register_cleanup(() => _scrml_timer_stop(${scopeVar}, ${timerVar})); }`);
  } else {
    lines.push(`_scrml_register_cleanup(() => _scrml_timer_stop(${scopeVar}, ${timerVar}));`);
  }

  return lines;
}

// ---------------------------------------------------------------------------
// Input state node emission
// ---------------------------------------------------------------------------

function emitInputStateNode(node: any, errors: CGError[], filePath: string): string[] {
  const lines: string[] = [];
  const tag: string = node.tag ?? "keyboard";
  const attrs: any[] = node.attrs ?? node.attributes ?? [];
  const span = node.span ?? { file: filePath, start: 0, end: 0, line: 1, col: 1 };

  const attrMap = new Map<string, any>(attrs.map((a: any) => [a.name, a]));

  const idAttr = attrMap.get("id");
  let inputId: string | null = null;
  if (idAttr) {
    const v = idAttr.value;
    if (v?.kind === "string-literal") inputId = v.value;
    else if (v?.kind === "variable-ref") inputId = (v.name ?? "").replace(/^@/, "");
  }

  const inputIdJs = inputId ? JSON.stringify(inputId) : JSON.stringify(genVar("input"));
  const scopeVar = JSON.stringify(genVar("scope"));

  // navigate-wave1b #7 — an OUTLET-RESIDENT input handler routes its destroy into
  // `_scrml_region_cleanups` (drained by _scrml_teardown_region on a soft-nav swap)
  // so its global document/window listeners are removed, not leaked; a SHELL-level
  // handler keeps the boot-once `_scrml_register_cleanup` (beforeunload) path.
  // Same SCOPE caveat as the <timer> branch above (S314): `_outletResident` means
  // LEXICALLY inside `<outlet>`, so a handler declared in a `pages/*.scrml` route
  // file is not covered and still leaks its global listeners across a soft nav.
  const registerDestroy = (destroyCall: string): string =>
    (node && node._outletResident)
      ? `if (typeof _scrml_region_cleanups !== "undefined") { _scrml_region_cleanups.push(() => ${destroyCall}); } else { _scrml_register_cleanup(() => ${destroyCall}); }`
      : `_scrml_register_cleanup(() => ${destroyCall});`;

  if (tag === "keyboard") {
    lines.push(`// <keyboard${inputId ? ` id="${commentText(inputId)}"` : ""}>`);
    lines.push(`_scrml_input_keyboard_create(${inputIdJs}, ${scopeVar});`);
    lines.push(registerDestroy(`_scrml_input_keyboard_destroy(${inputIdJs}, ${scopeVar})`));
  } else if (tag === "mouse") {
    const targetAttr = attrMap.get("target");
    let targetExpr = "null";
    if (targetAttr) {
      const v = targetAttr.value;
      if (v?.kind === "variable-ref") {
        const raw: string = (v.name ?? "").replace(/^@/, "");
        targetExpr = `() => _scrml_reactive_get(${JSON.stringify(raw)})`;
      }
    }
    lines.push(`// <mouse${inputId ? ` id="${commentText(inputId)}"` : ""}${targetAttr ? " target=..." : ""}>`);
    lines.push(`_scrml_input_mouse_create(${inputIdJs}, ${scopeVar}, ${targetExpr});`);
    lines.push(registerDestroy(`_scrml_input_mouse_destroy(${inputIdJs}, ${scopeVar})`));
  } else if (tag === "gamepad") {
    const indexAttr = attrMap.get("index");
    let gamepadIndex = 0;
    if (indexAttr) {
      const v = indexAttr.value;
      if (v?.kind === "string-literal") {
        const n = parseInt(v.value, 10);
        if (!isNaN(n) && n >= 0 && n <= 3) gamepadIndex = n;
      } else if (v?.kind === "variable-ref") {
        const n = parseInt((v.name ?? "").replace(/^@/, ""), 10);
        if (!isNaN(n) && n >= 0 && n <= 3) gamepadIndex = n;
      }
    }
    lines.push(`// <gamepad${inputId ? ` id="${commentText(inputId)}"` : ""} index=${commentText(gamepadIndex)}>`);
    lines.push(`_scrml_input_gamepad_create(${inputIdJs}, ${scopeVar}, ${gamepadIndex});`);
    lines.push(registerDestroy(`_scrml_input_gamepad_destroy(${inputIdJs}, ${scopeVar})`));
  }

  return lines;
}

// ---------------------------------------------------------------------------
// <api> endpoint registry (§60.2 / §60.4) — read by emitRequestNode's api= mode
// ---------------------------------------------------------------------------

/**
 * A single `<api>` endpoint, flattened for codegen: the base URL it inherits
 * from its enclosing `<api base=>` block plus the endpoint's own method / path /
 * request-shape / resolved response enum (the W3 typer annotation, §60.5).
 */
interface ApiEndpointForEmit {
  base: string;
  method: string;
  path: string;            // verbatim path template; `${param}` substituted at runtime
  reqShape: string | null;
  responseEnum: ParseVariantEnumLike | null; // null -> no parseVariant decode (raw body)
}

/**
 * Build the file's `<api>` endpoint registry (§60.4 "in-scope `<api>` endpoints").
 * Endpoints across every top-level `api-decl` node share one name space; the
 * first declaration of a name wins (matching the W3 typer's endpointRegistry).
 * `base` is carried down from the endpoint's `<api>` block opener.
 */
function buildApiEndpointRegistry(topNodes: any[]): Map<string, ApiEndpointForEmit> {
  const registry = new Map<string, ApiEndpointForEmit>();
  for (const node of topNodes) {
    if (!node || typeof node !== "object" || node.kind !== "api-decl") continue;
    const base: string | null = typeof node.base === "string" ? node.base : null;
    if (base === null) continue; // E-API-BASE-MISSING already fired (W2); skip
    const eps: any[] = Array.isArray(node.endpoints) ? node.endpoints : [];
    for (const ep of eps) {
      if (!ep || typeof ep.name !== "string" || ep.name.length === 0) continue;
      if (registry.has(ep.name)) continue;
      const responseEnum =
        ep.responseEnum && ep.responseEnum.kind === "enum"
          ? (ep.responseEnum as ParseVariantEnumLike)
          : null;
      registry.set(ep.name, {
        base,
        method: typeof ep.method === "string" ? ep.method : "GET",
        path: typeof ep.path === "string" ? ep.path : "",
        reqShape: typeof ep.reqShape === "string" ? ep.reqShape : null,
        responseEnum,
      });
    }
  }
  return registry;
}

/**
 * Lower a §60.2 endpoint path template (verbatim `${param}` markers) into a JS
 * string expression that concatenates `base` with the path, substituting each
 * `${param}` for the corresponding field of the args object.
 *
 * Each `${id}` references a field of the endpoint's request shape (§60.2 — the
 * value substituted into the URL at the call boundary; W3's
 * E-API-PATH-PARAM-UNBOUND already verified each param is a declared field).
 * `argsVar` is the local holding the runtime args object bound by
 * `<request args=@cell>`. The field value is URL-encoded so a path segment
 * cannot break the URL.
 */
function emitApiUrlExpr(base: string, path: string, argsVar: string): string {
  const parts: string[] = [];
  const re = /\$\{\s*([^}]*?)\s*\}/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(path)) !== null) {
    const literal = path.slice(last, m.index);
    parts.push(JSON.stringify(literal));
    const inner = (m[1] ?? "").trim();
    // A path param keys on the leading identifier of the `${...}` (e.g.
    // `${user.id}` -> field `user`), mirroring the W3 pathParamNames rule.
    const lead = inner.match(/^[A-Za-z_$][A-Za-z0-9_$]*/);
    const field = lead ? lead[0] : inner;
    parts.push(`_scrml_g.encodeURIComponent(_scrml_g.String(${argsVar}[${JSON.stringify(field)}]))`);
    last = m.index + m[0].length;
  }
  parts.push(JSON.stringify(path.slice(last)));
  return `${JSON.stringify(base)} + ${parts.join(" + ")}`;
}

// ---------------------------------------------------------------------------
// Request node emission (§6.7.7)
// ---------------------------------------------------------------------------

function extractRequestId(node: any): string | null {
  const attrs: any[] = node.attrs ?? node.attributes ?? [];
  for (const a of attrs) {
    if (a?.name !== "id") continue;
    const v = a.value;
    if (v?.kind === "string-literal" && typeof v.value === "string") return v.value;
    if (v?.kind === "variable-ref") return (v.name ?? "").replace(/^@/, "");
    if (typeof v === "string") return v;
    if (typeof v?.value === "string") return v.value;
  }
  return null;
}

function emitRequestNode(node: any, errors: CGError[], filePath: string, apiEndpoints: Map<string, ApiEndpointForEmit>, derivedNames: ReadonlySet<string> = new Set()): string[] {
  const lines: string[] = [];
  const attrs: any[] = node.attrs ?? node.attributes ?? [];

  const attrMap = new Map<string, any>(attrs.map((a: any) => [a.name, a]));

  const idAttr = attrMap.get("id");
  let requestId: string | null = null;
  if (idAttr) {
    const v = idAttr.value;
    if (v?.kind === "string-literal") requestId = v.value;
    else if (v?.kind === "variable-ref") requestId = (v.name ?? "").replace(/^@/, "");
    else if (typeof v === "string") requestId = v;
  }

  if (!requestId) return lines;

  // ----------------------------------------------------------------------
  // §60.4 — `<request api="endpointName" args=@cell>` mode. The endpoint's
  // declared base/method/path/responseType drive a thin typed fetch + an
  // automatic parseVariant decode (§60.5). This is a PURE-CLIENT fetch
  // (§60.6) — no server bundle, no .server.js. LIMIT-PRIMITIVES (§60.7): a
  // single fetch + decode, NO retry / cache / pagination / interceptors.
  // ----------------------------------------------------------------------
  const apiAttr = attrMap.get("api");
  if (apiAttr) {
    const av = apiAttr.value;
    const endpointName =
      av?.kind === "string-literal" ? av.value
      : typeof av === "string" ? av
      : typeof av?.value === "string" ? av.value
      : null;
    const endpoint = endpointName ? apiEndpoints.get(endpointName) : null;
    // An unknown endpoint already fired E-API-ENDPOINT-UNKNOWN (W3); emit
    // nothing rather than a broken fetch.
    if (!endpoint) return lines;

    // args=@cell — the request shape value. Bound by reference to a reactive
    // cell so the URL path-params + (body-method) request body read its
    // fields at call time.
    const argsAttr = attrMap.get("args");
    let argsVarName: string | null = null;
    if (argsAttr) {
      const va = argsAttr.value;
      if (va?.kind === "variable-ref") argsVarName = (va.name ?? "").replace(/^@/, "");
      else if (typeof va === "string") argsVarName = va.replace(/^@/, "");
    }

    const stateVar = `_scrml_request_${requestId}`;
    const fetchFn = `_scrml_request_${requestId}_fetch`;
    const seqVar = `_scrml_request_${requestId}_seq`;
    const mountedVar = `_scrml_request_${requestId}_mounted`;
    const method = endpoint.method;
    const carriesBody = method === "POST" || method === "PUT" || method === "PATCH";

    lines.push(`// <request id="${commentText(requestId)}" api="${commentText(endpointName)}"> (§60.4 — typed external API)`);
    lines.push(`// ${stateVar} declared+initialized in the hoisted request-state pass above (§6.7.7).`);
    lines.push(`var ${seqVar} = 0;`);
    lines.push(`var ${mountedVar} = true;`);
    lines.push(`async function ${fetchFn}() {`);
    lines.push(`  var _seq = ++${seqVar};`);
    // Read the args object once per call (the path-param / body source).
    if (argsVarName !== null) {
      lines.push(`  var _args = _scrml_reactive_get(${JSON.stringify(argsVarName)});`);
    } else {
      lines.push(`  var _args = {};`);
    }
    const urlExpr = emitApiUrlExpr(endpoint.base, endpoint.path, "_args");
    lines.push(`  ${stateVar}.loading = true;`);
    lines.push(`  ${stateVar}.error = null;`);
    lines.push(`  if (${stateVar}.data !== null) { ${stateVar}.stale = true; }`);
    lines.push(`  try {`);
    // Request init: method always; body for body-carrying methods (the args
    // object serialized as JSON, §60.4 — the args value IS the request shape).
    if (carriesBody) {
      lines.push(`    var _res = await _scrml_g.fetch(${urlExpr}, {`);
      lines.push(`      method: ${JSON.stringify(method)},`);
      lines.push(`      headers: { "Content-Type": "application/json" },`);
      lines.push(`      body: _scrml_g.JSON.stringify(_args),`);
      lines.push(`    });`);
    } else {
      lines.push(`    var _res = await _scrml_g.fetch(${urlExpr}, { method: ${JSON.stringify(method)} });`);
    }
    lines.push(`    if (!_res.ok) throw new _scrml_g.Error("HTTP " + _res.status);`);
    lines.push(`    var _body = await _res.json();`);
    lines.push(`    if (!${mountedVar} || _seq !== ${seqVar}) return;`);
    if (endpoint.responseEnum) {
      // §60.5 — decode the wire body via parseVariant against the endpoint's
      // declared `: ResponseT`. A decode failure is a `::ParseError` fail
      // object; route it to `.error` so a consuming `::ParseError` arm sees it.
      const decoded = emitParseVariantDecodeIIFE(endpoint.responseEnum, "_body");
      lines.push(`    var _decoded = ${decoded};`);
      lines.push(`    if (_decoded && _decoded.__scrml_error === true) {`);
      lines.push(`      ${stateVar}.error = _decoded;`);
      lines.push(`    } else {`);
      lines.push(`      ${stateVar}.data = _decoded;`);
      lines.push(`    }`);
    } else {
      // Non-enum response type (or none resolved): land the raw JSON body. A
      // struct/refinement response is decoded by the §53.4 SPARK boundary at
      // the consuming assignment, not here (§60.5).
      lines.push(`    ${stateVar}.data = _body;`);
    }
    lines.push(`  } catch (_e) {`);
    lines.push(`    if (!${mountedVar} || _seq !== ${seqVar}) return;`);
    lines.push(`    ${stateVar}.error = _e;`);
    lines.push(`  }`);
    lines.push(`  ${stateVar}.loading = false;`);
    lines.push(`  ${stateVar}.stale = false;`);
    lines.push(`}`);
    lines.push(`${stateVar}.refetch = ${fetchFn};`);
    lines.push(`_scrml_register_cleanup(function() { ${mountedVar} = false; });`);
    // Re-fetch when the args cell changes (the request's reactive dependency,
    // §6.7.7 — mirrors the url-mode deps= effect, but the dep is the args cell).
    // The fetch runs UNTRACKED: see the url-mode effect below.
    if (argsVarName !== null) {
      lines.push(`_scrml_effect(function() {`);
      lines.push(`  var _d = _scrml_reactive_get(${JSON.stringify(argsVarName)});`);
      lines.push(`  if (${mountedVar}) _scrml_untracked(${fetchFn});`);
      lines.push(`});`);
    } else {
      lines.push(`${fetchFn}();`);
    }
    return lines;
  }

  const urlAttr = attrMap.get("url");
  let urlExpr = '""';
  let hasUrl = false;
  if (urlAttr) {
    const v = urlAttr.value;
    if (v?.kind === "string-literal") { urlExpr = JSON.stringify(v.value); hasUrl = true; }
    else if (typeof v === "string") { urlExpr = JSON.stringify(v); hasUrl = true; }
    else if (typeof v?.value === "string") { urlExpr = JSON.stringify(v.value); hasUrl = true; }
  }

  // GITI-001 (giti inbound 2026-04-20): without a `url=` attribute, the
  // `<request>` tag previously emitted a full fetch machinery with empty URL
  // — runtime noise that fired on mount and failed silently. When the tag is
  // used as a wrapper around a body that calls a server fn directly (the
  // common case: `<request id="x">\${ @data = serverFn() }</>`) the body is
  // already the fetch. Skip the compiler-generated fetch emission entirely
  // when url= is absent.
  if (!hasUrl) return lines;

  // §6.7.7 — "Any `@variable` in `deps=` changes" re-executes the fetch. The
  // shared reader (g-request-deps-attr-ignored-both-forms) understands the
  // parsed `kind:"expr"` attribute shape; absent or `deps=[]` → mount-only.
  const depsVars: string[] = readRequestDepsAttr(node) ?? [];

  const methodAttr = attrMap.get("method");
  let method = "GET";
  if (methodAttr) {
    const v = methodAttr.value;
    if (v?.kind === "string-literal") method = v.value;
    else if (typeof v === "string") method = v;
    else if (typeof v?.value === "string") method = v.value;
  }

  const stateVar = `_scrml_request_${requestId}`;
  const fetchFn = `_scrml_request_${requestId}_fetch`;
  const seqVar = `_scrml_request_${requestId}_seq`;
  const mountedVar = `_scrml_request_${requestId}_mounted`;

  lines.push(`// <request id="${commentText(requestId)}">`);
    lines.push(`// ${stateVar} declared+initialized in the hoisted request-state pass above (§6.7.7).`);
  lines.push(`var ${seqVar} = 0;`);
  lines.push(`var ${mountedVar} = true;`);
  lines.push(`async function ${fetchFn}() {`);
  lines.push(`  var _seq = ++${seqVar};`);
  lines.push(`  ${stateVar}.loading = true;`);
  lines.push(`  ${stateVar}.error = null;`);
  lines.push(`  if (${stateVar}.data !== null) { ${stateVar}.stale = true; }`);
  lines.push(`  try {`);
  lines.push(`    var _res = await _scrml_g.fetch(${urlExpr}, { method: ${JSON.stringify(method)} });`);
  lines.push(`    if (!_res.ok) throw new _scrml_g.Error("HTTP " + _res.status);`);
  lines.push(`    var _data = await _res.json();`);
  lines.push(`    if (!${mountedVar} || _seq !== ${seqVar}) return;`);
  lines.push(`    ${stateVar}.data = _data;`);
  lines.push(`  } catch (_e) {`);
  lines.push(`    if (!${mountedVar} || _seq !== ${seqVar}) return;`);
  lines.push(`    ${stateVar}.error = _e;`);
  lines.push(`  }`);
  lines.push(`  ${stateVar}.loading = false;`);
  lines.push(`  ${stateVar}.stale = false;`);
  lines.push(`}`);
  lines.push(`${stateVar}.refetch = ${fetchFn};`);
  lines.push(`_scrml_register_cleanup(function() { ${mountedVar} = false; });`);

  if (depsVars.length > 0) {
    // The effect SUBSCRIBES only to the listed deps (the `_d` reads) and runs the
    // fetch UNTRACKED. The fetch fn's synchronous prologue reads
    // `${stateVar}.data` (the stale check) — tracked, that read subscribed this
    // effect to its own result, so every settle (`.data = …`) re-fired it: an
    // endless refetch loop (S444, measured in a happy-dom mount).
    lines.push(`_scrml_effect(function() {`);
    lines.push(...requestDepReadLines(depsVars, derivedNames, "_d"));
    lines.push(`  if (${mountedVar}) _scrml_untracked(${fetchFn});`);
    lines.push(`});`);
  } else {
    lines.push(`${fetchFn}();`);
  }

  return lines;
}

// ---------------------------------------------------------------------------
// Timeout node emission (§6.7.8)
// ---------------------------------------------------------------------------

function emitTimeoutNode(node: any, errors: CGError[], filePath: string, engineFacts: Record<string, unknown> = {}): string[] {
  const lines: string[] = [];
  const attrs: any[] = node.attrs ?? node.attributes ?? [];
  const children: any[] = node.children ?? [];

  const attrMap = new Map<string, any>(attrs.map((a: any) => [a.name, a]));

  // Extract delay attribute
  const delayAttr = attrMap.get("delay");
  let delayMs: number | null = null;
  if (delayAttr) {
    const v = delayAttr.value;
    if (v?.kind === "string-literal") {
      delayMs = parseInt(v.value, 10);
    } else if (v?.kind === "variable-ref") {
      const raw: string = (v.name ?? "").replace(/^@/, "");
      delayMs = parseInt(raw, 10);
    }
  }
  if (delayMs === null || isNaN(delayMs) || delayMs <= 0) {
    delayMs = 1000; // fallback (error already reported in emit-html)
  }

  // Extract id attribute
  const idAttr = attrMap.get("id");
  let timeoutId: string | null = null;
  if (idAttr) {
    const v = idAttr.value;
    if (v?.kind === "string-literal") timeoutId = v.value;
    else if (v?.kind === "variable-ref") timeoutId = (v.name ?? "").replace(/^@/, "");
  }

  const timerVar = genVar("timeout");

  // Extract body code from logic children
  let bodyCode = "";
  for (const child of children) {
    if (!child || typeof child !== "object") continue;
    if (child.kind === "logic" && Array.isArray(child.body)) {
      const bodyLines: string[] = [];
      for (const stmt of child.body) {
        const code = emitLogicNode(stmt, { boundary: "client", ...engineFacts });
        if (code) bodyLines.push(code);
      }
      // s470-await-residue (§13.8 (i)) — awaited in place, in order (see emitLifecycleNode).
      bodyCode = colorAsyncActionBody(bodyLines.join("\n"), "<timeout>", node.span ?? null).split("\n").join("\n    ");
    }
  }

  lines.push(`// <timeout${timeoutId ? ` id="${commentText(timeoutId)}"` : ""} delay=${commentText(delayMs)}>`);

  // Emit the setTimeout call
  lines.push(`var ${timerVar} = _scrml_g.setTimeout(function() {`);
  if (bodyCode) {
    lines.push(`    ${bodyCode}`);
  }
  if (timeoutId) {
    lines.push(`    _scrml_reactive_set(${JSON.stringify(timeoutId + "_fired")}, true);`);
  }
  lines.push(`}, ${delayMs});`);

  // Emit cancel function and initial fired state if id is present
  if (timeoutId) {
    lines.push(`_scrml_reactive_set(${JSON.stringify(timeoutId + "_fired")}, false);`);
    lines.push(`function ${timeoutId}_cancel() { _scrml_g.clearTimeout(${timerVar}); }`);
  }

  // Register scope cleanup — cancel timeout on teardown (§6.7.2, step 2)
  lines.push(`_scrml_register_cleanup(function() { _scrml_g.clearTimeout(${timerVar}); });`);

  return lines;
}

// (§52.6 collectServerVarDecls moved to collect.ts for cross-module sharing)

/**
 * S470 (s470-unit-variant-tag-read) — the "pure read orphan" shape of a markup
 * interpolation whose read chain includes a `.variant` link (`${@phase.variant}`,
 * `${@row.err.variant}`). emitMember lowers a `.variant` read to the tag read
 * (`lowerVariantTagRead`), whose emitted text the orphan regex above does not
 * know — so the dead file-scope statement would leak again (and, over a cell
 * holding a `null` placeholder, throw at module init: ss3 item7). Decided on the
 * tree, and only for the chains the regex skipped when the read was a plain
 * member: a bare name followed by `.prop` links, or an `@cell` followed by
 * `.prop` / `[lit-or-name]` links; no call, no `?.`.
 */
function isVariantReadOrphanChain(node: unknown): boolean {
  let n = node as { kind?: string; object?: unknown; property?: unknown; optional?: boolean; index?: { kind?: string }; name?: unknown } | undefined;
  let sawVariant = false;
  let sawIndex = false;
  while (n && (n.kind === "member" || n.kind === "index")) {
    if (n.optional) return false;
    if (n.kind === "member") {
      if (n.property === "variant") sawVariant = true;
    } else {
      if (!n.index || (n.index.kind !== "lit" && n.index.kind !== "ident")) return false;
      sawIndex = true;
    }
    n = n.object as typeof n;
  }
  if (!sawVariant || !n || n.kind !== "ident" || typeof n.name !== "string") return false;
  return n.name.startsWith("@") || !sawIndex;
}
