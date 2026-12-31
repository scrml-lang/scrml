/**
 * s491 (§51.0.F "Direct write enforcement") — the engine check for writes the TEXT lowering emitted.
 *
 * A block-bodied function value is lowered as text (rewrite.ts), which knows no engines: its
 * `@phase = X` became `_scrml_reactive_set("phase", X)`, so `rule=` was never judged and no
 * `<onTransition>` ran. This finds those calls in the emitted text by PARSING it — a string, a
 * comment or a property of the same spelling is never one — and swaps each for the checked write a
 * named function emits. Every other character of the text is kept, and text that does not parse as
 * one expression is returned unchanged.
 */
import { parse as acornParse } from "acorn";
import type { EmitExprContext } from "./emit-expr.ts";
import { emitEngineAdvanceCall, emitEngineWriteGuard, emitImportedEngineAdvance, type EngineBindingInfo } from "./emit-engine.ts";
import { emitTransitionGuard } from "./emit-machines.ts";

type N = any;
type MachineBinding = { engineName: string; tableName: string; rules: any[]; auditTarget?: string | null };

/** The wrapper's parameter; a function that has it is one this pass already emitted. */
const VALUE = "__scrml_engine_v";
/** Node types whose `body` / `consequent` is a statement LIST, where a leading `;` is an empty statement. */
const STATEMENT_LISTS = new Set(["BlockStatement", "StaticBlock", "SwitchCase", "Program"]);

/**
 * The guard reads its own engine cell inside a HANDLER, which renders nothing. The lift emitters ask
 * whether a rendered block is reactive by looking for the text `_scrml_reactive_get(` in it
 * (emit-reactive-wiring), so that read would move a run-once block into an effect. Written with a
 * space before the `(` it is the same call and is not counted.
 */
export function quietGuardReads(js: string): string {
  return js.replace(/(const __scrml_engine_from = |\(__scrml_engine_from, |var __prev = )_scrml_reactive_get\(/g, "$1_scrml_reactive_get (");
}

export function checkEngineWritesInText(js: string, ctx: EmitExprContext): string {
  if (ctx.mode === "server" || typeof js !== "string") return js;
  const engines = ctx.engineBindings ?? null;
  const machines: Map<string, MachineBinding> | null =
    (ctx as { machineBindings?: Map<string, MachineBinding> }).machineBindings ??
    (ctx.logicOpts as { machineBindings?: Map<string, MachineBinding> } | undefined)?.machineBindings ?? null;
  if (!engines?.size && !machines?.size) return js;
  if (!js.includes("_scrml_reactive_set(") && !js.includes("advance")) return js;

  let root: N;
  try {
    root = acornParse(`(${js}\n)`, { ecmaVersion: "latest", sourceType: "script", allowAwaitOutsideFunction: true });
  } catch { return js; }
  if (root.body.length !== 1 || root.body[0].type !== "ExpressionStatement") return js;

  const at = (pos: number) => pos - 1; // the `(` the parse added
  const edits: { from: number; to: number; text: string }[] = [];
  const has = (set: Set<string> | null | undefined, name: string) => set?.has(name) === true;

  /** The offset of the first `ch` at or after `from` that is not in a comment. */
  const punct = (from: number, ch: string): number => {
    let i = from;
    while (i < js.length && js[i] !== ch) {
      if (js.startsWith("/*", i)) i = js.indexOf("*/", i) + 2;
      else if (js.startsWith("//", i)) i = js.indexOf("\n", i) + 1;
      else i++;
    }
    return i;
  };

  /** `.Variant.history` — the restore form (§51.0.Q.1), read as emit-expr `emitAssign` reads it. */
  const historyInner = (v: N): N | null =>
    v?.type === "MemberExpression" && !v.computed && !v.optional && v.property.name === "history" &&
    v.object.type === "MemberExpression" ? v.object : null;
  /** Drop the `.history` alone: a `)` between it and the variant (`(App.Play).history`) stays. */
  const dropHistory = (v: N, inner: N): void => {
    edits.push({ from: punct(at(inner.end), "."), to: at(v.property.end), text: "" });
  };

  const write = (call: N, leads: boolean): void => {
    const [key, value] = call.arguments;
    if (call.callee.name !== "_scrml_reactive_set" || key?.type !== "Literal" || !value) return;
    const name = String(key.value);
    const machine = machines?.get(name) ?? null;
    const engine: EngineBindingInfo | null = machine ? null : engines?.get(name) ?? null;
    if (!machine && !engine) return;
    const head = `_scrml_reactive_set("${name}", `;
    const from = at(call.start);
    if (!js.startsWith(head, from)) return;
    const inner = engine ? historyInner(value) : null;
    const guard = machine
      ? emitTransitionGuard(name, VALUE, machine.tableName, machine.engineName, machine.rules, machine.auditTarget ?? null)
      : emitEngineWriteGuard(engine!, VALUE, inner !== null);
    // The value stays an ARGUMENT, outside the wrapper, so an `await` / `yield` / `this` in it keeps
    // its meaning; the wrapper returns it, as `_scrml_reactive_set` does.
    edits.push({
      from,
      to: from + head.length,
      text: `${leads ? ";" : ""}(function(${VALUE}) {\n${guard.map((l) => `  ${quietGuardReads(l)}`).join("\n")}\n  return ${VALUE};\n})(`,
    });
    if (inner) dropHistory(value, inner);
  };

  /** A literal target (or a branch of a conditional one) that is no variant. A component's text spells `.Nope` as `"Nope"`. */
  const namesUnknownVariant = (t: N, engine: EngineBindingInfo): boolean => {
    if (t.type === "ConditionalExpression") return namesUnknownVariant(t.consequent, engine) || namesUnknownVariant(t.alternate, engine);
    const name = t.type === "Literal" ? String(t.value)
      : t.type === "MemberExpression" && !t.computed && t.object.type === "Identifier" && t.object.name === engine.forType
        ? t.property.name : null;
    return name !== null && !engine.variants!.includes(name);
  };

  /** `_scrml_reactive_get("phase").advance(X)` (§51.0.G). It could only throw: the cell is a string. */
  const advance = (call: N, leads: boolean): void => {
    const c = call.callee;
    if (c.type !== "MemberExpression" || c.computed || c.optional || c.property.name !== "advance") return;
    const get = c.object;
    if (get.type !== "CallExpression" || get.callee.name !== "_scrml_reactive_get" || get.arguments[0]?.type !== "Literal") return;
    const name = String(get.arguments[0].value);
    // A message-arm engine decides the plane from a bare variant (§51.0.G.1), which this text does not have.
    if (!has(ctx.engineVarNames, name) || has(ctx.enginesWithMessageArms, name) || call.arguments.length !== 1) return;
    // Nothing upstream types this text, so a variant the enum lacks keeps the loud TypeError it had; the
    // checked call would commit it under `rule=*`.
    const engine = engines?.get(name);
    const inner = historyInner(call.arguments[0]);
    const target = inner ?? call.arguments[0];
    if (engine?.variants?.length && namesUnknownVariant(target, engine)) return;
    const lowered = engine?.port ? emitImportedEngineAdvance(engine, VALUE, "state", inner !== null) : emitEngineAdvanceCall(
      name, VALUE, has(ctx.enginesWithHooks, name), has(ctx.enginesWithOnTimeout, name), has(ctx.enginesWithIdleWatchdog, name),
      has(ctx.enginesWithInternalRules, name), has(ctx.enginesWithHistory, name), inner !== null,
    );
    const arg = call.arguments[0];
    // Up to the call's own `(`, not to the argument: a parenthesised argument keeps its `(`.
    edits.push({ from: at(call.start), to: punct(at(c.end), "(") + 1, text: `${leads ? ";" : ""}(function(${VALUE}) { return ${quietGuardReads(lowered)}; })(` });
    if (inner) dropHistory(arg, inner);
  };

  // `lead` — the position of the first character of a statement in a statement list. A `(` there
  // would continue a previous statement that has no `;`, so the write is given one.
  const walk = (n: N, parent: N, lead: number): void => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { for (const c of n) walk(c, parent, lead); return; }
    if (typeof n.type !== "string") return;
    if (n.type === "ExpressionStatement") lead = STATEMENT_LISTS.has(parent?.type) ? n.start : -1;
    if (n.type === "FunctionExpression" && n.params[0]?.name === VALUE) return;
    if (n.type === "CallExpression") { write(n, n.start === lead); advance(n, n.start === lead); }
    for (const key of Object.keys(n)) if (key !== "type" && key !== "start" && key !== "end") walk(n[key], n, lead);
  };
  walk(root.body[0].expression, null, -1);

  let out = js;
  for (const e of edits.sort((a, b) => b.from - a.from)) out = out.slice(0, e.from) + e.text + out.slice(e.to);
  return out;
}
