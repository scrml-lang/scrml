/**
 * Which `<engine>` of another file `@name` means in a file (§21.8, §21.4).
 *
 * An imported engine is the same singleton as the declared one (§51.0.A), so a write in the importing
 * file obeys the declaration's facts. Those facts live on the declaring file's `engine-decl`; this is
 * the one place that finds it. Read by SYM's derived-engine check, the typer's variant context and codegen.
 */
// @ts-ignore — module-resolver.js ships no types
import { resolveExportedBinding } from "./module-resolver.js";

type N = any;

export interface ImportedEngine {
  /** The name this file reads and writes it by (`import { phase as p }` → `p`). */
  localName: string;
  /** The module that DECLARES it, whatever re-exports lie between. */
  declFile: string;
  /** Its name there. */
  varName: string;
  /** Its `engine-decl` node there; `_record.engineMeta` carries the facts. */
  decl: N;
}

/** One cross-file component inlined into a page: the module its body was written in, and the cells it names. */
export interface ComponentOrigin {
  file: string;
  cells: Set<string>;
}

interface ImportGraph {
  get(filePath: string): { imports?: N[] } | undefined;
}
type FileOf = (filePath: string) => N | null | undefined;

const astOf = (file: N): N => file?.ast ?? file;

export function engineDeclNamed(file: N, varName: string): N | null {
  const decls: N[] = file?.machineDecls ?? file?.ast?.machineDecls ?? [];
  return decls.find((d) => d?._record?.engineMeta?.varName === varName) ?? null;
}

/** Does the file declare a cell or an engine of its own under this name? A write `@name = …` is not one. */
function declaresCell(file: N, name: string): boolean {
  const rec = astOf(file)?._scope?.stateCells?.get(name);
  return !!rec && (rec.engineMeta != null || rec.structuralForm === true || rec.hasTypeAnnotation === true);
}

function importPairs(imp: N): Array<{ imported: string; local: string }> {
  return Array.isArray(imp?.specifiers) && imp.specifiers.length > 0
    ? imp.specifiers
    : (imp?.names ?? []).map((n: string) => ({ imported: n, local: n }));
}

/** The engine `module` exports as `name`: through `export … from`, and through an imported name exported by list. */
function exportedEngine(module: string, name: string, graph: ImportGraph, fileOf: FileOf, depth = 0): Omit<ImportedEngine, "localName"> | null {
  const b = resolveExportedBinding(graph as N, module, name);
  if (!b || depth > 32) return null;
  const varName: string = b.localName ?? b.name;
  const decl = engineDeclNamed(fileOf(b.filePath), varName);
  if (decl) return { declFile: b.filePath, varName, decl };
  for (const imp of graph.get(b.filePath)?.imports ?? []) {
    const pair = importPairs(imp).find((p) => p.local === varName);
    if (pair && typeof imp.absSource === "string") return exportedEngine(imp.absSource, pair.imported, graph, fileOf, depth + 1);
  }
  return null;
}

/**
 * Local name → engine, from the file's own import list. Run before component expansion, which adds
 * imports nobody wrote. A name the file also declares itself is left out: which of the two `@name`
 * means is not this module's to decide, so such a file keeps what it does today.
 */
export function resolveImportedEngines(filePath: string, importGraph: ImportGraph | null | undefined, fileOf: FileOf): Map<string, ImportedEngine> {
  const out = new Map<string, ImportedEngine>();
  const own = fileOf(filePath);
  for (const imp of importGraph?.get(filePath)?.imports ?? []) {
    if (typeof imp?.absSource !== "string") continue;
    for (const { imported, local } of importPairs(imp)) {
      if (typeof imported !== "string" || typeof local !== "string" || declaresCell(own, local)) continue;
      const engine = exportedEngine(imp.absSource, imported, importGraph!, fileOf);
      if (engine) out.set(local, { localName: local, ...engine });
    }
  }
  return out;
}

/** Is a cell declared under `name` itself (not as a field, whose cell is `parent.name`)? */
function cellNamesDeclared(nodes: N, out = new Set<string>(), seen = new WeakSet<object>()): Set<string> {
  if (!nodes || typeof nodes !== "object" || seen.has(nodes)) return out;
  seen.add(nodes);
  if (Array.isArray(nodes)) {
    for (const n of nodes) cellNamesDeclared(n, out, seen);
  } else if (nodes.kind === "state-decl" && nodes.structuralForm === true) {
    out.add(nodes.name);
  } else {
    for (const k of Object.keys(nodes)) if (k !== "span") cellNamesDeclared(nodes[k], out, seen);
  }
  return out;
}

/**
 * The engines `@name` means in a page AFTER expansion, when the bodies of other files' components stand
 * in it. A page has one cell namespace, so a name gets an engine only if every body that uses it means
 * that engine; where they differ, the name is left out and both its reads and its writes stay as they were.
 */
export function enginesAfterExpansion(
  filePath: string,
  expandedNodes: N,
  origins: ComponentOrigin[],
  direct: { get(filePath: string): Map<string, ImportedEngine> | undefined },
  fileOf: FileOf,
): Map<string, ImportedEngine> {
  const own = fileOf(filePath);
  const written = direct.get(filePath);
  const out = new Map(written ?? []);
  const refused = new Set<string>();
  for (const { file, cells } of origins) {
    const module = fileOf(file);
    for (const name of cells) {
      if (refused.has(name)) continue;
      const decl = engineDeclNamed(module, name);
      const meant = decl ? { localName: name, declFile: file, varName: name, decl } : direct.get(file)?.get(name);
      if (!meant && !declaresCell(module, name)) continue;
      const here = out.get(name);
      const taken = here ? here.decl !== meant?.decl : declaresCell(own, name) || astOf(own)?._scope?.importBindings?.has(name);
      // A derived engine takes no write, and one inside a function value is not refused yet (§51.0.J): a body
      // that wrote it would now reach the engine's own cell.
      if (!meant || taken || (!here && meant.decl._record.engineMeta.derivedExpr != null)) {
        refused.add(name);
        out.delete(name);
      } else if (!here) out.set(name, meant);
    }
  }
  if (out.size > 0) for (const name of cellNamesDeclared(expandedNodes)) out.delete(name);
  return out;
}

const named = new WeakMap<object, Map<string, ImportedEngine>>();

/** Record, for one compile, the engines of other files a file's cells name. Codegen's install step is the one writer. */
export function recordEnginesNamedIn(fileAST: object, engines: Map<string, ImportedEngine>): void {
  named.set(fileAST, engines);
}

/** Every engine of another file this file's cells name, by local name; derived engines included. */
export function enginesNamedIn(fileAST: unknown): Map<string, ImportedEngine> {
  return named.get(fileAST as object) ?? new Map();
}
