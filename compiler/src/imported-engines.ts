/**
 * The `<engine>`s a file imports, resolved to their declarations (§21.8, §21.4).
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
  /** Its `engine-decl` node there; `_record.engineMeta` carries the facts. */
  decl: N;
}

interface ImportGraph {
  get(filePath: string): { imports?: N[] } | undefined;
}

/** Does the file declare a cell or an engine of its own under this name? A write `@name = …` is not one. */
function declaresCell(ast: N, name: string): boolean {
  const rec = ast?._scope?.stateCells?.get(name);
  return !!rec && (rec.engineMeta != null || rec.structuralForm === true || rec.hasTypeAnnotation === true);
}

/**
 * Local name → imported engine. A name the file also declares itself is left out: which of the two
 * `@name` means is not this module's to decide, so such a file keeps what it does today.
 */
export function resolveImportedEngines(
  filePath: string,
  importGraph: ImportGraph | null | undefined,
  /** The file's AST by path (`{ ast, … }` or the bare AST), or null outside the compile set. */
  fileOf: (filePath: string) => N | null | undefined,
): Map<string, ImportedEngine> {
  const out = new Map<string, ImportedEngine>();
  const entry = importGraph?.get(filePath);
  if (!Array.isArray(entry?.imports)) return out;
  const own = fileOf(filePath);
  for (const imp of entry!.imports!) {
    if (typeof imp?.absSource !== "string") continue;
    const specs: Array<{ imported: string; local: string }> = Array.isArray(imp.specifiers) && imp.specifiers.length > 0
      ? imp.specifiers
      : (imp.names ?? []).map((n: string) => ({ imported: n, local: n }));
    for (const { imported, local } of specs) {
      if (typeof imported !== "string" || typeof local !== "string") continue;
      const b = resolveExportedBinding(importGraph as N, imp.absSource, imported);
      if (!b || b.kind !== "engine") continue;
      const dep = fileOf(b.filePath);
      const decls: N[] = dep?.machineDecls ?? dep?.ast?.machineDecls ?? [];
      const decl = decls.find((d) => d?._record?.engineMeta?.varName === (b.localName ?? b.name));
      if (!decl || declaresCell(own?.ast ?? own, local)) continue;
      out.set(local, { localName: local, declFile: b.filePath, decl });
    }
  }
  return out;
}

const readable = new WeakMap<object, Map<string, ImportedEngine>>();

/** Record, for one compile, the engines a file imports. Codegen's install step is the one writer. */
export function recordImportedEngines(fileAST: object, engines: Map<string, ImportedEngine>): void {
  readable.set(fileAST, engines);
}

/** The engine cells a file reads by import, derived engines included: cells it can display and never declares. */
export function readableImportedEngines(fileAST: unknown): Map<string, ImportedEngine> {
  return readable.get(fileAST as object) ?? new Map();
}
