/**
 * @module commands/fix-s66
 * The mechanical §66.21 `scrml fix` rules — legacy declaration dialect → the §66 opener dialect.
 * change-id: s449-scrml-fix-s66-twins. Ruling: user-voice-scrml.md S449 "RULED — 'your recs.' —
 * corpus-dialect rulings 1–6" (ruling 6: the mechanical rules are built as the first real
 * `scrml fix`, in impl#1, because impl#1 has the legacy parser, the types and the writes).
 *
 * ═══ WHAT IT DOES ═══
 *
 * `fixS66(source, opts)` rewrites ONE file. It drives impl#1's live front end (splitBlocks +
 * buildAST) to find every legacy construct, and rewrites only at sites the AST located. A text
 * extent the rewrite needs (where an initializer ends) is re-parsed with impl#1's own expression
 * parser and compared to the AST's node (`deepEqualExprNode`) before it is used — a mismatch is a
 * blocker, never a guess.
 *
 * Rules (ids are stable; they appear in reports and in the counter's NOT-TWINNED reasons):
 *
 *   pre-migrate     the older `scrml migrate` rewrites (`< engine` whitespace, `<machine>`, `pure`,
 *                   `const @x`) — chained first, unchanged (migrate.js `applyMigrations`).
 *   arm-pipe        §19.4.5 / §51.0.S.2.3 (S452): a `|`-led `!{}` handler arm or engine message arm
 *                   → the §18.2 match arm (`| .V m :>` → `.V(m) :>`; shared-line arms onto their
 *                   own lines). Chained second; its own module (fix-arm-pipe.js) locates the arms
 *                   from impl#1's arm records and verifies each file (identical artifacts).
 *   is-some         §42.2.2a / §55.1 (S462): the soft-deprecated presence spelling `x is some` (and the
 *                   validator `<x is some>`) → `is given`. Chained after sql-failable; its own module
 *                   (fix-is-some.js) locates the sites from impl#1's token streams (the sites
 *                   W-IS-SOME-DEPRECATED fires on) and verifies each file (identical artifacts).
 *   client-server-call  §19.9.10 (S451; S454 F8): an UNHANDLED client call of a server function
 *                   not declared `!` → `f(…) !{ .Transport(_) :> return }` (an event-handler value
 *                   braced). Chained third; its own module (fix-client-server-call.js) locates the
 *                   calls from impl#1's Route Inference + AST and gates each file (re-parse, same
 *                   codes); a site it cannot rewrite is listed. It reports an INFO (`infos`) at each
 *                   client-function-body site: callers no longer abort.
 *   sql-failable    §19.8.3 (S451 R11, item 5(a)): an UNHANDLED `?{}` READ outside a `!` function →
 *                   `?{…}.get() !{ _ :> not }` / `.all() !{ _ :> [] }` (the superseded silent meaning
 *                   written out); every WRITE is listed, never rewritten (S455 "b your rec on R11"
 *                   supersedes 5(a)'s `.run()` shape). Chained fourth; its own module
 *                   (fix-sql-failable.js) locates the queries from impl#1's AST + Route Inference and
 *                   gates each file (re-parse, same codes); a site it cannot rewrite is listed. It
 *                   reports an INFO at every rewritten site: on impl#1 a failure there used to throw.
 *   given-presence  §42.2.3 / §63 (S462): the soft-deprecated in-place presence guard
 *                   `given x, y :> { … }` → `if (x is given && y is given) { … }`, and the `given x :>`
 *                   match arm → `else :>`. Chained sixth, after is-some; its own module
 *                   (fix-given-presence.js) locates the heads from impl#1's `given-guard` nodes and
 *                   verifies each site (same codes; artifacts identical but for the parentheses of
 *                   the presence check). A site impl#1 miscompiles today is listed, never rewritten.
 *   stmt-semi       S469 dpa-073 F1 / F3 (S480 Track M step 1): the `;` statement terminator, inserted
 *                   after every non-block statement at impl#1-legacy's newline boundary.
 *   arm-comma       S469 dpa-073 F2: the `,` between arms of a `match` / `!{}` arm list. Both chained
 *                   seventh, after given-presence and before the §66 declaration rules (their verify
 *                   compiles the file with impl#1 — identical artifacts — which the declaration rules'
 *                   output makes impossible); their own module (fix-terminators.js).
 *   loop-while      S469 "loops: one `for`" (§49.4.1, S481 Track M step 2): `while (cond) { … }` →
 *                   `for (cond) { … }`.
 *   loop-do-while   `do { … } while (cond)` → §49.3.6's body-first `for { …; if (!(cond)) { break; } }`
 *                   (refused when the body holds a `continue` or captures a name the condition reads).
 *                   Both chained eighth, planned and verified on the impl#1-readable text (impl#1
 *                   compiles the same edits spelled `for (; cond; )` / `for (;;)`), applied with the
 *                   declaration edits at the end. NOT impl#1-safe (impl#1 has no `for (cond)` /
 *                   `for { … }` head, §49.8): opt-in, like the declaration rules. Own module
 *                   (fix-loops.js).
 *   rhs-decl        `<x> = v` / `<x>: T = v` / `<x attrs> = v` → `<x:T=v attrs/>` (locked) or
 *                   `let <x:T=v attrs/>`. §66.21 row 1 as amended S449 (dialect ruling 2): LOCKED
 *                   only when the cell is never written AND its initializer reads no cell;
 *                   otherwise `let` (seeded) — a reactive initializer never silently becomes derived.
 *   const-cell      `const <x> = expr` → `<x:T=(expr)/>` (locked; derived exactly when expr reads
 *                   cells — §66.9 rule 7, §66.21 row 2).
 *   engine-simple   `<engine for=T initial=.X [var=|name=]>…</>` → `<v:T=.X single>…</>` (§66.13.3,
 *                   §66.21 row 4). The state-children are carried verbatim. A legacy engine renders
 *                   where it is declared; a `single` declaration renders at `<*v/>` (O5 1i), so when
 *                   any state-child has a body, `<*v/>` is written right after the declaration.
 *   program-wrap    an entry file with no `<program>` root → wrapped in `<program reset="none">…</program>`.
 *                   `reset="none"` (S451 ruling, fork b = 2): impl#1 emits the §65.3.4 reset layer
 *                   only for a declared `<program>`, so a plain wrap would change the page's styling;
 *                   the attribute keeps the rendering identical (a codemod changes spelling, never
 *                   rendering). Deleting it opts the program into the reset.
 *                   A `<page>` root (route-file shape) is not wrapped, except with `wrapPageRoot`
 *                   (the twin generator — S475 ruling).
 *   program-move    items above (or below) the entry's `<program>` → moved inside it.
 *   unwrap-logic    a `${ … }` block at markup depth 0 whose statements are all items → unwrapped
 *                   (§40.8 / S441: a bare run at a program body top means the same as inside `${}`).
 *                   S480: a block that also holds a statement (a `when`, a call, a loop) and a
 *                   rewritten legacy declaration is SPLIT around the declaration runs instead —
 *                   a §66 cell declaration never stays inside `${}` (the bootstrap refuses it there).
 *
 * Types: an untyped legacy INTEGER-valued cell (`<count> = 0`, `<n> = 5 + 3`, `<m> = @s.length`) is
 * `int` under §66.3 but a JS `number` in impl#1 (impl#1 infers no `int`), so `:int` vs `:number` is
 * decided from the cell's USES (S486, ruling:user-voice-scrml.md-S486-fix-literal-int-from-uses): an
 * `int`-typed use and no number-only use → `:int`; a number-only use (`/`, a non-integer write) and
 * no `int` use → `:number`; both, or a use whose type is not mechanical → reported. A cell with only
 * neutral uses keeps impl#1's `:number` (`<count=0/>` would make a later `@count / 2` E-INT-DIVISION).
 * A bare variant `.X` gets the enum that declares it (exactly one declaring enum, this file or an aux
 * file). Strings and booleans infer. A `T?` annotation is written `T | not` (SPEC §7 `T?` sugar).
 *
 * Project: the files whose writes count are the ones impl#1 itself reaches — its front end's AST
 * and its module resolver (`moduleEdges` → `buildImportGraph`) give the import graph; no text
 * scanner. A file impl#1 cannot read, an import it cannot resolve, or an edge outside the project
 * makes every cell `let` (S239 re-review r4).
 *
 * Writes: a cell is WRITTEN if impl#1's tree yields a write event for it (`writeEvents`: every
 * ExprNode wherever it hangs, every raw string read with impl#1's own parsers — statements,
 * expressions, component bodies — and any string no parser reads counts as an `unknown` write of
 * every `@name` in it) OR a conservative lexical scan of every `@x` occurrence cannot prove it a
 * read. The text scan is only ever an ADDITIONAL reason (a union for the lock; a coverage check
 * for `:int`). Attributes that imply a write
 * (`server`, `pinned`, `persist=`, `reset-on=`, `debounced=`, `throttled=`) count, and a `^{}`
 * meta block makes every cell written. Erring this way only ever yields `let` where locked would
 * do — always meaning-preserving for a legacy cell, which carries the all-permissions grant.
 *
 * Anything else is a BLOCKER: left untouched and reported with a reason (Shape 2, Shape 4,
 * compound cells, components, written sequences, untyped non-literal initializers (O35),
 * render-by-tag `<x/>` of a cell, engines beyond the simple rule, exported cells, declarations
 * in a free-text markup body (§66.2.5), top-level prose that a `<program>` body would read as code…).
 *
 * Idempotent: the output contains none of the legacy forms, so a second run makes no edit.
 */

import { splitBlocks } from "../block-splitter.js";
import { tokenizeLogic, tokenizeError } from "../tokenizer.ts";
import { buildAST } from "../ast-builder.js";
import { parseExprToNode, deepEqualExprNode, captureTrailingContentWarnings, hasLostTrailingContent, parseStatements, esTreeToExprNode, guardCallArmsRaw } from "../expression-parser.ts";
import { exprGuardArmBodies, guardArmBodiesOf } from "../guard-arm-bodies.ts";
import { buildImportGraph, resolveModulePathNative, isStdlibImport } from "../module-resolver.js";
import { parseComponentBody } from "../component-expander.ts";
import { sliceTemplateText } from "../interpolation-extent.ts";
import { isUniversalCorePredicate } from "../validator-catalog.ts";
import { applyMigrations } from "./migrate.js";
import { fixArmPipe } from "./fix-arm-pipe.js";
import { fixGivenPresence } from "./fix-given-presence.js";
import { fixIsSome } from "./fix-is-some.js";
import { fixVariantColons } from "./fix-variant-colons.js";
import { fixClientServerCall } from "./fix-client-server-call.js";
import { fixSqlFailable } from "./fix-sql-failable.js";
import { fixTerminators, logicBlockStatements, seedPrefixUnits } from "./fix-terminators.js";
import { fixLoops, LOOP_RULES } from "./fix-loops.js";
import { writeScratchProject, errorSeverityCodes, scratchRefusalReason } from "./fix-verify-shared.js";
import { bootParseFile, bootWhy } from "./fix-s66-boot.js";
import { compileScrml } from "../api.js";
import { parse as acornParse } from "acorn";
// s489-fix-s66-fu3-r6: impl#1's own arm readers (`astArmBinders`) — the raw-arm lowering's split / parse, its arm
// lexer, and the markup `<match>` arm parser
import { parseMatchArm, splitMultiArmString } from "../codegen/emit-control-flow.ts";
import { armTokens, armPiecesCover, splitArmSeparatorCommas } from "../arm-list-split.ts";
import { parseMatchArms } from "../match-statechild-parser.ts";
import { isHtmlElement } from "../html-elements.js";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, basename, resolve, relative, isAbsolute, sep } from "node:path";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** The rules whose output impl#1 — the compiler adopters run — still compiles (verified per file). */
/**
 * The opener program-wrap writes. `reset="none"` (§65.3.4 opt-out) keeps impl#1's output for the
 * wrapped file rendering-identical: impl#1 adds the built-in reset layer only to a declared
 * `<program>`, and the unwrapped file had none (S451 ruling, fork b = 2).
 */
export const WRAP_OPENER = '<program reset="none">';

export const IMPL1_SAFE_RULES = Object.freeze(["pre-migrate", "arm-pipe", "client-server-call", "sql-failable", "is-some", "given-presence", "variant-colons", "stmt-semi", "arm-comma", "program-wrap", "program-move", "unwrap-logic"]);
/** The §66 declaration rules: their output is the §66 opener dialect, which impl#1 does NOT compile. */
export const S66_DECL_RULES = Object.freeze(["rhs-decl", "const-cell", "engine-simple", "engine-machine"]);
/**
 * Every rule whose output impl#1 does NOT compile: the §66 declaration rules, and the S469 loop rules
 * (`for (cond)` / `for { … }` — §49.8: impl#1 has neither head). Opt-in only (`--s66`), never a default.
 */
export const RULED_ONLY_RULES = Object.freeze([...S66_DECL_RULES, "loop-while", "loop-do-while"]);

export const S66_RULES = Object.freeze([
  "pre-migrate",
  "arm-pipe",
  "client-server-call",
  "sql-failable",
  "is-some",
  "given-presence",
  "variant-colons",
  "stmt-semi",
  "arm-comma",
  "loop-while",
  "loop-do-while",
  "rhs-decl",
  "const-cell",
  "engine-simple",
  "engine-machine",
  "program-wrap",
  "program-move",
  "unwrap-logic",
]);

/** Opener modifiers carried verbatim into the §66 opener (§66.2.5 zone 2). */
const CARRIED_ATTRS = new Set(["server", "pinned", "persist", "debounced", "throttled", "reset-on", "default", "key"]);
/** Of those, the ones under which something other than this file's code writes the cell. */
const WRITE_IMPLYING_ATTRS = new Set(["server", "pinned", "persist", "reset-on", "debounced", "throttled"]);
/** Of those, the ones whose cell VALUE comes from outside this program's own writes (a server, storage). */
const OUTSIDE_VALUE_ATTRS = new Set(["server", "persist"]);
/** Engine opener attributes the simple engine rule covers. */
// `name=` is NOT covered: §51.0.C makes it the engine's NAME (cross-file `<Name/>` mounting), not
// just its variable, and §66.21 row 4 rewrites only `for=` / `initial=`. `var=` names the variable,
// which O5 (RULED S435) makes the declaration's name.
const ENGINE_SIMPLE_ATTRS = new Set(["for", "initial", "var"]);
/** Methods whose call on a cell's value chain provably does not mutate it. */
const PURE_METHODS = new Set([
  "map", "filter", "slice", "includes", "indexOf", "lastIndexOf", "find", "findIndex", "findLast",
  "findLastIndex", "some", "every", "reduce", "reduceRight", "join", "concat", "toString", "at",
  "flat", "flatMap", "entries", "keys", "values", "forEach", "toUpperCase", "toLowerCase", "trim",
  "trimStart", "trimEnd", "startsWith", "endsWith", "split", "charAt", "charCodeAt", "padStart",
  "padEnd", "repeat", "replace", "replaceAll", "substring", "toFixed", "toPrecision", "localeCompare",
  "toSorted", "toReversed", "toSpliced", "with", "has", "get", "match", "search", "normalize",
]);
/**
 * Statement kinds a depth-0 `${}` may hold and still be unwrapped. S441 makes a bare run at a program
 * body top mean the same as inside `${}`, but impl#1 — whose behaviour adopters get — parses a
 * top-level control-flow statement (`while`, `for`, `if`) or a bare expression differently there
 * (measured: E-LOOP-007 vanishes, E-UNQUOTED-DISPLAY-TEXT appears). Items only; anything else keeps
 * its `${}` (legal §66).
 */
const UNWRAP_ITEM_KINDS = new Set([
  "state-decl", "function-decl", "type-decl", "import-decl", "export-decl", "engine-decl", "comment",
  "use-decl", "component-def",
]);
// ---- seed order (S480 r1 F1; r2 — FAILS CLOSED) ------------------------------------------------
// A §66 cell's initializer is evaluated when the program's record is CONSTRUCTED (the bootstrap
// runtime's `rt.seeded` / `construct`, settled before any render) — before the program body's
// statements run. impl#1 runs a `${ … }` block top to bottom. So a declaration the unwrap / split moves
// out of `${ … }` past a statement that WRITES something its initializer reads would read the old value
// (`<count> = 0`, a loop adding to `@count`, `<doubled> = @count * 2`: impl#1 "6 12", the migrated
// program on the bootstrap "6 0").
//
// r1 asked "does a statement before it write what it reads?" with an allow-list reader of reads and
// writes — and that reader failed OPEN on every token it could not see (a template literal is one
// STRING token; a KEYWORD-class name like `get` / `set` is neither a reader nor a writer; a user
// `function Number(v)` passed as a pure library callee). r2 inverts the question: a move is allowed
// only when EVERY unit of code that could run before the declaration's seed is PROVABLY FREE of
// writes and calls — then nothing before the seed can change anything, and what the initializer reads
// does not matter. Provably free is a closed set (`seedStmtFree`); anything else — an unknown token
// kind, an unread region, a construct this reader does not name — refuses the move.

/** KEYWORD-class tokens that are literal values (the rest of the KEYWORD class is never free). */
const SEED_LITERAL_KEYWORDS = new Set(["true", "false", "null", "not"]);
/** Operator / punctuation tokens an initializer may hold: no assignment, no `++` / `--`, no `=>`, no `...`. */
const SEED_OPERATORS = new Set([
  "+", "-", "*", "/", "%", "**", "<", ">", "<=", ">=", "==", "!=", "===", "!==", "&&", "||", "??", "!", "~",
  "&", "|", "^", "<<", ">>", ">>>", "?", ":", ",", ".", "?.", "(", ")", "[", "]", "{", "}",
]);
/** Tokens a type annotation `: T` may hold (it is not evaluated; no `(` — a refinement is not read). */
const SEED_TYPE_PUNCT = new Set(["<", ">", "[", "]", "|", "?", ",", ".", "{", "}", ":"]);
/** Heads of declarations that run nothing where they stand (a function body runs only when called). */
const SEED_INERT_HEADS = new Set(["function", "fn"]);
const SEED_FN_MODIFIERS = new Set(["export", "server", "async", "pure", "public", "default"]);

/**
 * Is toks[from, to) an expression provably free of writes and calls? Its tokens are drawn only from
 * literals (NUMBER, a non-template STRING, `true` / `false` / `null` / `not`), SEED_OPERATORS, a
 * property name after `.` / `?.`, and names `bound` by earlier provably-free declarations (`x` from a
 * `let` / `const`, `@x` from a cell declaration). A `(` after a value is a call. Anything else — an
 * unbound name, a template literal, any other KEYWORD, a nested block, markup, an unknown kind — is not.
 */
function seedExprFree(toks, from, to, bound, src) {
  for (let j = from; j < to; j++) {
    const t = toks[j];
    const pv = j > from ? toks[j - 1] : null;
    if (t.kind === "NUMBER") continue;
    if (t.kind === "STRING") {
      if (src.slice(t.start, t.end).includes("`")) return false; // a template literal runs its `${ }`
      continue;
    }
    if (t.kind === "IDENT") {
      if (pv && (pv.text === "." || pv.text === "?.")) continue; // a property name
      if (bound.has(t.text)) continue;
      return false;
    }
    if (t.kind === "AT_IDENT") {
      if (bound.has(t.text)) continue;
      return false;
    }
    if (t.kind === "KEYWORD") {
      if (SEED_LITERAL_KEYWORDS.has(t.text) && !(pv && (pv.text === "." || pv.text === "?."))) continue;
      return false;
    }
    if (t.kind === "PUNCT" || t.kind === "OPERATOR") {
      if (!SEED_OPERATORS.has(t.text)) return false;
      // `.Name(…)` in operand position is an enum variant's constructor (§18), not a call: the `.` has no
      // receiver (it opens the operand), so no user code is named; its arguments are checked like any other
      // (r4 LOW-1: not after `?` — the region tokenizer gives `o?.pop(` as `o` `?` `.` `pop` `(`, a call;
      // a ternary `c ? .A(1) : …` is refused with it — fail closed)
      const p2 = j - 2 >= from ? toks[j - 2] : null;
      const p3 = j - 3 >= from ? toks[j - 3] : null;
      if (t.text === "(" && pv && pv.kind === "IDENT" && p2 && p2.text === "."
        && (!p3 || ((p3.kind === "PUNCT" || p3.kind === "OPERATOR") && p3.text !== ")" && p3.text !== "]" && p3.text !== "}" && p3.text !== "?"))) continue;
      // r3 (F3): `?.(` is an optional call (§42.3.6) — the region tokenizer gives it as `?` `.` `(`, so a
      // `(` right after `.` (or a one-token `?.`) is a call
      if (t.text === "(" && pv && (pv.kind === "IDENT" || pv.kind === "AT_IDENT" || pv.kind === "KEYWORD" || pv.kind === "STRING"
        || pv.kind === "NUMBER" || pv.kind === "MARKUP" || pv.text === ")" || pv.text === "]" || pv.text === "}" || pv.text === "?." || pv.text === ".")) return false; // a call
      continue;
    }
    return false;
  }
  return true;
}

/**
 * `name [: T] [= init]` from toks[j] (j at the `:` or `=` or the end): free when the type is a plain
 * type and the initializer is a free expression. Returns true / false.
 */
function seedTypedInitFree(toks, j, bound, src) {
  if (toks[j] && toks[j].text === ":") {
    j++;
    for (; j < toks.length && toks[j].text !== "="; j++) {
      const t = toks[j];
      if (t.kind === "IDENT" || (t.kind === "KEYWORD" && t.text === "not")) continue;
      if ((t.kind === "PUNCT" || t.kind === "OPERATOR") && SEED_TYPE_PUNCT.has(t.text)) continue;
      return false;
    }
  }
  if (j >= toks.length) return true; // no initializer
  if (toks[j].text !== "=") return false;
  if (j + 1 >= toks.length) return false;
  return seedExprFree(toks, j + 1, toks.length, bound, src);
}

/**
 * Is one statement provably free of writes and calls? On true, the names it declares join `bound`.
 *   - a `function` / `fn` declaration (its body runs only when called — and a call is never free);
 *   - `type …`, `import …`, `use …` (compile-time / module initialization);
 *   - `[export] let|const name [: T] [= init]` with a free initializer — binds `name`;
 *   - a cell declaration `[const] <name> [: T] = init` with a free initializer — binds `@name`.
 * Every other statement (an assignment, a call, `++`, a loop, `if`, `when`, a destructuring, a
 * KEYWORD-class name, a §66-form `let <x:T=v/>`, a component definition `const Name = <…>` — r3 F4:
 * its body runs wherever it is instantiated —, …) is not.
 */
function seedStmtFree(st, bound, src) {
  const toks = st.toks;
  if (!toks || toks.length === 0) return true;
  let h = 0;
  while (toks[h] && SEED_FN_MODIFIERS.has(toks[h].text) && toks[h + 1] && (toks[h + 1].kind === "KEYWORD" || toks[h + 1].kind === "IDENT")) h++;
  const head = toks[h];
  if (!head) return false;
  if (head.kind === "KEYWORD" && SEED_INERT_HEADS.has(head.text)) return !!st.blockLike;
  if ((h === 0 || (h === 1 && toks[0].text === "export")) && head.kind === "KEYWORD" && (head.text === "type" || head.text === "import" || head.text === "use")) {
    const nx = toks[h + 1];
    return !!nx && (nx.kind === "IDENT" || nx.text === "{" || nx.text === "*" || nx.kind === "STRING");
  }
  if (head.kind === "KEYWORD" && (head.text === "let" || head.text === "const") && (h === 0 || toks[0].text === "export")) {
    const nm = toks[h + 1];
    if (!nm || nm.kind !== "IDENT") return false;
    if (!seedTypedInitFree(toks, h + 2, bound, src)) return false;
    bound.add(nm.text);
    return true;
  }
  // a legacy cell declaration `<name> [: T] = init` / `const <name> [: T] = init`
  if (h === 0) {
    let j = 0;
    if (toks[0].kind === "KEYWORD" && toks[0].text === "const") j = 1;
    if (toks[j] && toks[j].text === "<" && toks[j + 1] && toks[j + 1].kind === "IDENT" && toks[j + 2] && toks[j + 2].text === ">") {
      const nm = toks[j + 1].text;
      if (!toks[j + 3] || (toks[j + 3].text !== "=" && toks[j + 3].text !== ":")) return false;
      if (!seedTypedInitFree(toks, j + 3, bound, src)) return false;
      if (j + 3 >= toks.length || !toks.some((t, k) => k > j + 2 && t.text === "=")) return false;
      bound.add("@" + nm);
      return true;
    }
  }
  return false;
}

/**
 * r3 (PR #2025 F1): might this statement declare a FILE-SCOPE BINDING (§7.6) — a `let` / `const` the
 * bootstrap's client artifact evaluates at module initialization, before the program is constructed?
 * Fails closed: any statement headed `[modifiers] let|const` that is not a legacy / §66 cell
 * declaration (`const <x>` / `let <x:…/>`, seeded with the cells, in order) counts.
 */
function seedBindingStmt(st) {
  const toks = st.toks;
  if (!toks || toks.length === 0) return false;
  let h = 0;
  while (toks[h] && SEED_FN_MODIFIERS.has(toks[h].text) && toks[h + 1] && (toks[h + 1].kind === "KEYWORD" || toks[h + 1].kind === "IDENT")) h++;
  const head = toks[h];
  if (!head || head.kind !== "KEYWORD" || (head.text !== "let" && head.text !== "const")) return false;
  const nx = toks[h + 1];
  return !(nx && (nx.text === "<" || (nx.kind === "MARKUP" && /^<\s*[a-z]/.test(nx.text))));
}

/**
 * r4: does this statement run nothing where it stands? A `function` / `fn` declaration (its body runs
 * only when called), `type …`, `import …`, `use …` — the heads `seedStmtFree` accepts without reading an
 * initializer. Such a statement is never in the seed-order set R (it is on neither side of a seed).
 */
function seedInertStmt(st) {
  const toks = st.toks;
  if (!toks || toks.length === 0) return true;
  let h = 0;
  while (toks[h] && SEED_FN_MODIFIERS.has(toks[h].text) && toks[h + 1] && (toks[h + 1].kind === "KEYWORD" || toks[h + 1].kind === "IDENT")) h++;
  const head = toks[h];
  if (!head || head.kind !== "KEYWORD") return false;
  if (SEED_INERT_HEADS.has(head.text)) return !!st.blockLike;
  if ((h === 0 || (h === 1 && toks[0].text === "export")) && (head.text === "type" || head.text === "import" || head.text === "use")) {
    const nx = toks[h + 1];
    return !!nx && (nx.kind === "IDENT" || nx.text === "{" || nx.text === "*" || nx.kind === "STRING");
  }
  return false;
}

/** Blocks whose bodies are ITEM positions like a program body (SPEC §66.2.5, S469 O61; O38 RULED S486). */
const ITEM_BODY_TAGS = new Set(["channel", "page", "db", "theme"]);

/** ExprNode kinds the rewrite may parenthesize as an ordinary expression. */
const PLAIN_EXPR_KINDS = new Set([
  "ident", "lit", "member", "index", "call", "binary", "unary", "ternary", "array", "object",
  "new", "cast", "lambda", "map-lit",
  // a value `match` (§18) is an expression: `<x:T=(match @k { … })/>` (§66.2: an opener expression
  // other than a literal or an `@ref` is parenthesized); untyped, it is outside §66.3 rule 5's set
  "match-expr",
]);

// ---------------------------------------------------------------------------
// Small lexical helpers (position-exact; used only at AST-located sites)
// ---------------------------------------------------------------------------

const isIdStart = (ch) => /[A-Za-z_$]/.test(ch ?? "");
const isIdChar = (ch) => /[A-Za-z0-9_$]/.test(ch ?? "");

/** Index just past the string/template literal opening at i (src[i] is a quote). */
function skipString(src, i) {
  const q = src[i];
  let j = i + 1;
  while (j < src.length) {
    const ch = src[j];
    if (ch === "\\") { j += 2; continue; }
    if (q === "`" && ch === "$" && src[j + 1] === "{") {
      j = skipBalanced(src, j + 1);
      continue;
    }
    if (ch === q) return j + 1;
    if (q !== "`" && ch === "\n") return j; // unterminated single-line string: stop at EOL
    j++;
  }
  return j;
}

/** src[i] is an opening bracket; return the index just past its match (strings skipped). */
function skipBalanced(src, i) {
  const open = src[i];
  const close = open === "(" ? ")" : open === "[" ? "]" : "}";
  let depth = 0;
  let j = i;
  while (j < src.length) {
    const ch = src[j];
    if (ch === '"' || ch === "'" || ch === "`") { j = skipString(src, j); continue; }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return j + 1;
    }
    j++;
  }
  return j;
}

/**
 * Scan a tag opener starting at `<` (index i). Returns { nameEnd, end, selfClosing } where `end`
 * is just past the closing `>` / `/>`, or null when no opener closes on depth 0.
 */
function scanOpener(src, i) {
  if (src[i] !== "<") return null;
  let j = i + 1;
  while (j < src.length && /[A-Za-z0-9_$\-]/.test(src[j])) j++;
  const nameEnd = j;
  while (j < src.length) {
    const ch = src[j];
    if (ch === '"' || ch === "'" || ch === "`") { j = skipString(src, j); continue; }
    if (ch === "{" || ch === "(" || ch === "[") { j = skipBalanced(src, j); continue; }
    if (ch === "/" && src[j + 1] === ">") return { nameEnd, end: j + 2, selfClosing: true };
    if (ch === ">") return { nameEnd, end: j + 1, selfClosing: false };
    j++;
  }
  return null;
}

/** Split an opener's attribute text into top-level tokens (`name`, `name=value`, `name(args)`). */
function splitAttrTokens(text) {
  const out = [];
  let j = 0;
  while (j < text.length) {
    while (j < text.length && /\s/.test(text[j])) j++;
    if (j >= text.length) break;
    const start = j;
    while (j < text.length && !/\s/.test(text[j])) {
      const ch = text[j];
      if (ch === '"' || ch === "'" || ch === "`") { j = skipString(text, j); continue; }
      if (ch === "{" || ch === "(" || ch === "[") { j = skipBalanced(text, j); continue; }
      j++;
    }
    out.push(text.slice(start, j));
  }
  return out;
}

const attrName = (tok) => (tok.match(/^[A-Za-z_$][\w$\-:]*/) ?? [""])[0];

/** 1-based line of an offset. */
function lineOf(src, off) {
  let n = 1;
  for (let k = 0; k < off && k < src.length; k++) if (src[k] === "\n") n++;
  return n;
}

// ---------------------------------------------------------------------------
// AST helpers
// ---------------------------------------------------------------------------

const SKIP_KEYS = new Set(["span", "initExpr", "exprNode", "argsExpr", "argExprs", "condExpr", "headerExpr", "derivedExprNode"]);

/** Visit every AST node with its ancestor chain (outermost first). */
function walkAst(root, fn) {
  const seen = new WeakSet();
  const stack = [];
  const visit = (n) => {
    if (!n || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const x of n) visit(x); return; }
    const isNode = typeof n.kind === "string";
    if (isNode) fn(n, stack);
    if (isNode) stack.push(n);
    for (const k of Object.keys(n)) {
      if (SKIP_KEYS.has(k)) continue;
      const v = n[k];
      if (v && typeof v === "object") visit(v);
    }
    if (isNode) stack.pop();
  };
  visit(root);
}

/**
 * The names a `const` / `let` / `lin` / `tilde-decl` (or a `for` binder) binds: its `name` string, or
 * every name a destructuring pattern impl#1 holds there binds (`destructure-object` properties'
 * `bindName`, a `destructure-array` element's `name`, a `nested` pattern, a `rest`). Read generically —
 * every string under a `name` / `bindName` / `rest` key, defaults skipped (a `fieldName` — the `v` of
 * `{ v: w }` — is under none of those keys, so it is not a binding) — so a pattern shape this does not
 * list yields more names, not fewer (a false name only refuses more). This reads what it is GIVEN: a
 * binder impl#1 holds somewhere else is the caller's to read (`importBoundNames`, `exportBoundNames`),
 * and one impl#1 does not hold at all is not seen — see the residue listed at the duplicate check.
 */
function boundNames(pat, out = []) {
  if (typeof pat === "string") { out.push(pat); return out; }
  if (!pat || typeof pat !== "object") return out;
  for (const [k, v] of Object.entries(pat)) { // an array's entries are its elements
    if (k === "defaultExpr") continue; // a default's identifiers are reads, not bindings (its raw `default` is under no binding key)
    if ((k === "name" || k === "bindName" || k === "rest") && typeof v === "string") out.push(v);
    else if (v && typeof v === "object") boundNames(v, out);
  }
  return out;
}

/**
 * `pat` is a destructuring pattern of a shape impl#1 is known to build (#2356 r1 MED-2) — every binder held
 * where `boundNames` reads it: a `destructure-object` of `name` (`bindName`) / `nested` (`pattern`) properties,
 * a `destructure-array` of `name` / `nested` / `hole` elements, each with an optional string `rest`.
 */
export function knownDestructure(pat) {
  if (!pat || typeof pat !== "object") return false;
  if (pat.rest !== undefined && pat.rest !== null && typeof pat.rest !== "string") return false;
  const part = (p, nameKey) => !!p && typeof p === "object" && (
    (p.kind === "name" && typeof p[nameKey] === "string") || (p.kind === "nested" && knownDestructure(p.pattern)));
  if (pat.kind === "destructure-object") return Array.isArray(pat.properties) && pat.properties.every((p) => part(p, "bindName"));
  if (pat.kind === "destructure-array") return Array.isArray(pat.elements) && pat.elements.every((e) => e?.kind === "hole" || part(e, "name"));
  return false;
}

/** A trailing identifier of an import clause piece (`w as v` → `v`, `* as q` → `q`, `v` → `v`). */
const TRAILING_IDENT = /(@?[A-Za-z_$][\w$]*)\s*$/;

/**
 * The names an `import-decl` binds in its file. impl#1 holds a named import's LOCAL names in
 * `specifiers` (its `names` are the IMPORTED ones, so they are not read) and a default import's in
 * `names` (`isDefault`), but a namespace import (`import * as v from …`, ruled S475) and a mixed clause
 * (`import v, { x }`, `import v, * as q`) as `names: []`, `specifiers: []` — only its `raw` has them. So
 * the clause of `raw` is what is read — for every import, since it holds every one of those names too
 * (impl#1's `raw` is its token text re-joined: `import { w as v , x } from "./m.scrml"`):
 * `{ a as b, c }` binds `b` and `c`, `* as q` binds `q`, a bare identifier is a default import.
 * (`import type { X }` would also yield `type` — a false name only refuses more.)
 * The clause ends at the `from` of the MODULE SPECIFIER — `from` then its quoted string, closing `raw` —
 * not at the first `from` word: an imported NAME may be `from` (`import { from, v } …`,
 * `import { a as from, v } …`, `import from, { v } …`; #2293 r2 MED-1). If `raw` does not end at the
 * string, the LAST `from` followed by a quote ends the clause.
 */
function importBoundNames(n) {
  const out = [];
  const raw = typeof n.raw === "string" ? n.raw : null;
  const clause = raw === null ? null
    : (/^\s*import\s+([\s\S]*?)\s+from\s*(["'])(?:(?!\2)[\s\S])*\2\s*;?\s*$/.exec(raw) ?? /^\s*import\s+([\s\S]*)\s+from\s*["']/.exec(raw))?.[1];
  if (clause) {
    const braces = /\{([\s\S]*)\}/.exec(clause);
    const pieces = [...(braces ? braces[1].split(",") : []), ...clause.replace(/\{[\s\S]*\}/, "").split(",")];
    for (const piece of pieces) { const m = TRAILING_IDENT.exec(piece); if (m) out.push(m[1]); }
  }
  return out.map((x) => x.replace(/^@/, ""));
}

/**
 * The names an `export-decl` binds that no other node of impl#1's tree holds. `export const v = 1` /
 * `export let v = 1` is ONE node (its `exportedName`), with no `const-decl` beside it; `export function` /
 * `export type` stand beside a `function-decl` / `type-decl` of the name (counted there, so not here),
 * and `export { v }` / `export { w as v } from …` bind nothing new in the file. A destructuring
 * `export const { a, v } = …` has no `exportedName`. So the binding is read from `raw` in both cases (a
 * plain name; or a pattern — every identifier that is not a field key `k:`, so a default's identifier is
 * read as a name too: it only refuses more).
 * An exported cell (`export const <v> = …`) is not a binding here: it is the cell itself.
 */
function exportBoundNames(n) {
  const raw = typeof n.raw === "string" ? n.raw : "";
  const m = /^\s*export\s+(?:const|let|var|lin)\s+(?!<)/.exec(raw);
  if (!m) return [];
  const rest = raw.slice(m[0].length);
  if (rest[0] !== "{" && rest[0] !== "[") { const id = /^[A-Za-z_$][\w$]*/.exec(rest); return id ? [id[0]] : []; }
  let depth = 0, end = rest.length;
  for (let k = 0; k < rest.length; k++) {
    if (rest[k] === "{" || rest[k] === "[") depth++;
    else if ((rest[k] === "}" || rest[k] === "]") && --depth === 0) { end = k + 1; break; }
  }
  const out = [];
  for (const id of rest.slice(0, end).matchAll(/[A-Za-z_$][\w$]*/g)) {
    if (!/^\s*:/.test(rest.slice(id.index + id[0].length))) out.push(id[0]);
  }
  return out;
}

/** The index just past the bracket that closes `t[i]` (`{` / `[` / `(`), or `t.length` when none does. */
function closeBracketAt(t, i) {
  let depth = 0;
  for (let k = i; k < t.length; k++) {
    if (t[k] === "{" || t[k] === "[" || t[k] === "(") depth++;
    else if ((t[k] === "}" || t[k] === "]" || t[k] === ")") && --depth === 0) return k + 1;
  }
  return t.length;
}

/**
 * The names a destructuring pattern's TEXT binds (`[a, v]`, `{ v }`, `{ k: v }`, `{ ...v }`): every
 * identifier that is not a field key (one followed by `:`), not a member (`.x`) and not a cell read
 * (`@v`). A default's other identifiers are read as names too — a false name only refuses more.
 */
function patternTextNames(text, out = []) {
  for (const id of text.matchAll(/[A-Za-z_$][\w$]*/g)) if (patternIdBinds(text, id.index, id[0].length)) out.push(id[0]);
  return out;
}

const PATTERN_KEY_AFTER = /\s*:(?!:)/y;
/**
 * Whether the identifier at `text[i, i + len)` binds in a pattern (`patternTextNames`): not a member (its
 * previous non-blank character is `.`), not a cell read (`@` right before it — `{ a = @v }`, #2300 NIT-1),
 * not a field key (`:` — not `::` — after blanks). Read at the identifier, with no slice of the text
 * (#2325 r3 review MED-1: a slice + regex per identifier made a long pattern quadratic).
 */
function patternIdBinds(text, i, len) {
  let k = i - 1;
  while (k >= 0 && /\s/.test(text[k])) k--;
  // a member `.x` binds nothing; a rest element `...v` binds `v` (#2325 r6: `const [...v]` was read as a member)
  if (text[k] === "." && !(text[k - 1] === "." && text[k - 2] === ".")) return false;
  if (text[i - 1] === "@") return false;
  PATTERN_KEY_AFTER.lastIndex = i + len;
  return !PATTERN_KEY_AFTER.test(text);
}

/**
 * For each `{` / `[` / `(` of `t`, the index just past the bracket that closes it — `closeBracketAt`'s
 * matching (every bracket kind counts alike; unclosed → `t.length`) for every opener in ONE stack pass,
 * so a reading that looks up many openers stays linear (#2325 r3 review MED-1).
 */
function bracketMatches(t) {
  const match = new Int32Array(t.length).fill(t.length);
  const open = [];
  for (let k = 0; k < t.length; k++) {
    const c = t[k];
    if (c === "{" || c === "[" || c === "(") open.push(k);
    else if ((c === "}" || c === "]" || c === ")") && open.length) match[open.pop()] = k + 1;
  }
  return match;
}

/**
 * The names the destructuring patterns at `spans` (`[start, end)` of `text`, each `{ … }` / `[ … ]` from
 * its opener to `bracketMatches`' closer) bind — what `patternTextNames` reads of each span's slice, read
 * ONCE: the spans merged, then one pass over the text's identifiers. An identifier's verdict
 * (`patternIdBinds`) is the same in every span holding it — a span starts at a bracket and ends just past
 * one or at the text's end, so no identifier straddles its edge and its blanks-then-`.` / `@` / `:` checks
 * stop inside it — so the union reads what each span read alone, without re-reading a nested or unclosed
 * span's text once per opener (#2325 r3 review MED-1). Duplicates fold (every reader takes a set).
 */
function spanPatternNames(text, spans, out = []) {
  if (spans.length === 0) return out;
  spans.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [s, e] of spans) {
    const last = merged[merged.length - 1];
    if (last && s < last[1]) last[1] = Math.max(last[1], e);
    else merged.push([s, e]);
  }
  let m = 0;
  for (const id of text.matchAll(/[A-Za-z_$][\w$]*/g)) {
    while (m < merged.length && merged[m][1] <= id.index) m++;
    if (m === merged.length) break;
    if (id.index >= merged[m][0] && patternIdBinds(text, id.index, id[0].length)) out.push(id[0]);
  }
  return out;
}

/** Keywords after which a `/` opens a regex literal, not a division (`of` is not one: a common name). */
const REGEX_AFTER_WORD = new Set(["return", "typeof", "case", "do", "else", "in", "new", "delete", "void", "throw", "instanceof", "yield", "await"]);

/**
 * The keywords a text-held body's reading (`declTextBinders`) reads a binder after — ONE source for that
 * reading AND for the misread-literal re-read trigger (`sepThenDecl`), so a binder kind the reading
 * learns is re-read from a misread literal too (#2325 r1 HIGH-1: the trigger kept its own list, which
 * lacked `fn` — a literal misread in markup or code hid a `fn v` from every reading, and the cell beside
 * it was rewritten). `decl`: a declarator (`const v`, `let [a, v]`, `lin { v }`, `var v`); `fn`: a function's
 * name (`function v(`, `fn v(`); `catch`: a `catch (v)` parameter. (A `type v:` is read from the RAW
 * text — `textTypeNames` — which no misread blanks.)
 */
const TEXT_BINDER_KW = Object.freeze({
  decl: Object.freeze(["const", "let", "lin", "var"]),
  fn: Object.freeze(["function", "fn"]),
  catch: Object.freeze(["catch"]),
});
const kwAlt = (kws) => kws.join("|");
/**
 * Words that open a declaration the reading binds nothing after — a re-read trigger only (an over-read
 * refuses more): `class` (scrml has none — impl#1 refuses it, E-CLASS-NOT-IN-SCRML — so its name is not
 * read). `var` DOES bind, and is a `decl` keyword above (#2325 r2: impl#1 compiles a `var v` in a
 * handler / component body beside cell `v`, and the reading must refuse it — scrml refuses `var`
 * elsewhere, but `scrml fix` reads what impl#1 compiles).
 */
const TEXT_TRIGGER_ONLY_KW = Object.freeze(["class"]);
/** Every `TEXT_BINDER_KW` keyword and every `TEXT_TRIGGER_ONLY_KW` word, as a whole word. */
const SEP_THEN_DECL_KW = new RegExp(`(?:^|[^\\w$])(?:${kwAlt([...Object.values(TEXT_BINDER_KW).flat(), ...TEXT_TRIGGER_ONLY_KW])})(?![\\w$])`);

/**
 * A statement separator (`;` `{` `}` or a line break), then a declaration-ish word (`SEP_THEN_DECL_KW`:
 * every keyword the reading binds after, and `var` / `class`). A literal starts inside an expression, so
 * a declaration it hides — one the scan misread as part of the literal — comes after a separator in it;
 * real literal text holding declaration text (`"const v = 1"`, `/let v/`, `'// const v'`) has none
 * before it (#2300 r2).
 */
const sepThenDecl = (s) => {
  const k = s.search(/[;{}\n]/);
  return k >= 0 && SEP_THEN_DECL_KW.test(s.slice(k + 1));
};

/**
 * Code TEXT (a lambda / handler body, a `for` header, a parameter default) with comments, string /
 * template literals and regex literals blanked to spaces (offsets kept; a literal keeps its opening
 * character). One pass, so a quote inside a regex (`/"/`) or a comment opener inside a single-quoted
 * string (`'//'`) is not misread (#2300 LOW-1).
 *  - a `/` opens a regex after an operator / `(` `,` `=` `:` `[` `!` `&` `|` `?` `{` `}` `;` (not `++` /
 *    `--`), a keyword such as `return` — not a member or a cell NAMED like one (`o.new`, `o . in`:
 *    impl#1's raw text spaces its tokens, `o?.in`, `@in`) —, or at the start. It runs to its unescaped
 *    closing `/` outside a `[…]` class on the SAME line; none → the `/` is a division. `semiDivides`:
 *    a regex body holding a `;` is a division too (the second reading, below);
 *  - a `"` / `'` string runs to its closing quote on the same line; none → the quote was misread
 *    (valid code has no unclosed one: e.g. a quote in a regex read as a division) and is an ordinary
 *    character;
 *  - each `${…}` of a template literal is scanned as code by this same scanner (#2300 r2 MED-1), so a
 *    regex there (`` `a${ s.replace(/`/g, "") }b` ``) cannot close or reopen the template.
 * A comment is always blanked — its body through the same region read as a literal's (#2300 r3 HIGH-1:
 * a regex read as a division can hold `//` / `/*`). FAIL-CLOSED BY CONSTRUCTION (#2300 r2 HIGH-1): a
 * literal or comment misread hides a declaration only inside a blanked region holding a separator
 * before it (`sepThenDecl`); `regions`,
 * when given, collects the text of every such region, and `textLocalBinders` reads each as code too —
 * and reads the body twice, the second time with `semiDivides` (a division read as a regex, `x! / 2,
 * v = 1; …`, then hides no `, v` declarator continuation). A misread then only reads a name that is not
 * one, which refuses more. The cost: literal or comment text holding a separator then a cell-named
 * declaration (`"a; let v = 1"`, `/;let v/`, a code-building template) refuses too — known over-refusals.
 */
function blankCodeText(text, regions = null, semiDivides = false, info = null) {
  return scanCodeText(text, 0, false, regions, semiDivides, 0, info).out;
}

/**
 * How deep the scan nests: a template's `${…}` inside a `${…}`, and a blanked region's own reading
 * (`textLocalBinders`) inside a region's. Real code nests a few levels; crafted input (`x = /[/[/[ … ;
 * const a = 1 ]]]/`, one region per level) would cost super-linear time without a cap (#2300 r3
 * NIT-1). Past it the scan FAILS CLOSED: the rest of the text is kept as code, not blanked (`info.capped`),
 * and `textLocalBinders` reads every identifier of the text as a declared name.
 */
const SCAN_DEPTH_CAP = 16;

/**
 * `blankCodeText`'s scanner over the code from `start`; `inInterp`: the code of a template's `${…}`,
 * which stops at its closing `}` (returned as `end`, not consumed); `level`: the `${…}` nesting depth.
 * `info.capped` is set when the scan passed SCAN_DEPTH_CAP and kept the rest of the text as code; `info.runs`,
 * when an array, collects `[start, end)` of every literal / comment the scan blanked (`blankerMisread`).
 */
function scanCodeText(text, start, inInterp, regions, semiDivides, level = 0, info = null) {
  let out = "";
  let i = start;
  let prev = ""; // the last significant character, or the last word
  let depth = 0; // `{` depth inside a template's `${…}`
  /** A literal's inner text, blanked (newlines kept); one that may hide a declaration is kept for a reading of its own. */
  const blank = (s) => {
    if (regions && sepThenDecl(s)) regions.push(s);
    return s.replace(/[^\n]/g, " ");
  };
  while (i < text.length) {
    const c = text[i];
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== c && text[j] !== "\n") j += text[j] === "\\" && text[j + 1] !== "\n" ? 2 : 1;
      if (text[j] === c) {
        out += c + blank(text.slice(i + 1, j + 1));
        if (info?.runs) info.runs.push([i, j + 1]);
        i = j + 1;
        prev = "a";
        continue;
      }
      // unclosed on its line: the quote was misread — an ordinary character
      out += c;
      i++;
      prev = c;
      continue;
    }
    if (c === "`") {
      out += c;
      let j = i + 1;
      let chunk = j;
      while (j < text.length && text[j] !== "`") {
        if (text[j] === "\\") { j += 2; continue; }
        if (text[j] === "$" && text[j + 1] === "{") {
          out += blank(text.slice(chunk, j));
          // past the cap the rest of the text is read as code (fail closed: nothing more is blanked)
          if (level >= SCAN_DEPTH_CAP) {
            if (info) info.capped = true;
            return { out: out + text.slice(j), end: text.length };
          }
          out += "${";
          const r = scanCodeText(text, j + 2, true, regions, semiDivides, level + 1, info);
          out += r.out;
          j = r.end;
          if (text[j] === "}") { out += "}"; j++; }
          chunk = j;
          continue;
        }
        j++;
      }
      j = Math.min(j + 1, text.length);
      out += blank(text.slice(chunk, j));
      if (info?.runs) info.runs.push([i, j]);
      i = j;
      prev = "a";
      continue;
    }
    if (c === "/" && (text[i + 1] === "/" || text[i + 1] === "*")) {
      // a comment's body goes through `blank` like a literal's (#2300 r3 HIGH-1): a regex read as a
      // division can hold a comment opener (`if (s) /https?:\/\//.test(s); const v = 1`, `/[/*]/`)
      // that blanks a declaration after it — the region read then reads that declaration. The opener
      // and a `*/` closer are not in the region, so its re-read does not reopen the same comment.
      const line = text[i + 1] === "/";
      const close = line ? text.indexOf("\n", i) : text.indexOf("*/", i + 2);
      const bodyEnd = close === -1 ? text.length : close;
      const end = close === -1 || line ? bodyEnd : close + 2;
      out += "  " + blank(text.slice(i + 2, bodyEnd)) + " ".repeat(end - bodyEnd);
      if (info?.runs) info.runs.push([i, end]);
      i = end;
      continue;
    }
    // s489-fix-s66-fu3-r6 (r5 HIGH-1 item 2): after a `}` too — a block's end (`if (s) { … } /"/.test(s)`) starts a
    // statement, so a `/` there opens a regex (an object literal's `}` then `/` — a division — is the rare side,
    // and an over-read only blanks more; measured: 0 corpus output changes over examples / samples /
    // conformance, flag off and on)
    if (c === "/" && (prev === "" || REGEX_AFTER_WORD.has(prev) || ("(,=:[!&|?{};+-*%<>~^".includes(prev) && !((prev === "+" || prev === "-") && /(\+\+|--)\s*$/.test(text.slice(0, i)))))) {
      let j = i + 1;
      let inClass = false;
      for (; j < text.length && text[j] !== "\n"; j++) {
        if (text[j] === "\\") { j++; continue; }
        if (text[j] === "[") inClass = true;
        else if (text[j] === "]") inClass = false;
        else if (text[j] === "/" && !inClass) break;
      }
      if (text[j] === "/" && !(semiDivides && text.slice(i + 1, j).includes(";"))) {
        j++;
        while (/[A-Za-z]/.test(text[j] ?? "")) j++;
        out += "/" + blank(text.slice(i + 1, j));
        if (info?.runs) info.runs.push([i, j]);
        i = j;
        prev = "a";
        continue;
      }
    }
    if (/[A-Za-z_$\d]/.test(c)) {
      const w = /^[\w$]+/.exec(text.slice(i))[0];
      out += w;
      // a member or a cell NAMED like a keyword (`o.in`, `o . new`, `o?.in`, `@in`) is a name
      let k = i - 1;
      while (k >= 0 && /\s/.test(text[k])) k--;
      prev = text[k] === "." || text[k] === "@" ? "a" : w;
      i += w.length;
      continue;
    }
    if (inInterp && c === "{") depth++;
    if (inInterp && c === "}") {
      if (depth === 0) return { out, end: i };
      depth--;
    }
    if (!/\s/.test(c)) prev = c;
    out += c;
    i++;
  }
  return { out, end: i };
}

/** A `let` / `const` / `lin` / `var` keyword in code TEXT, then a name or a pattern. */
const TEXT_DECL_KW = new RegExp(`(^|[^\\w$.])(?:${kwAlt(TEXT_BINDER_KW.decl)})\\s+(?=[A-Za-z_$[{])`, "g");
/** A `function` / `fn` keyword in code TEXT, then the function's name (group 1) and its `(` / `<`. */
const TEXT_FN_KW = new RegExp(`(?<![\\w$.])(?:${kwAlt(TEXT_BINDER_KW.fn)})\\s*\\*?\\s*([A-Za-z_$][\\w$]*)\\s*[(<]`, "g");
/** A `catch` keyword in code TEXT, then its `(`. */
const TEXT_CATCH_KW = new RegExp(`\\b(?:${kwAlt(TEXT_BINDER_KW.catch)})\\s*\\(`, "g");

/**
 * The code of every `${ … }` in a piece of markup TEXT (S488 r3 LOW-3 — a component body impl#1 holds as
 * a string), as ONE text: from just past its first `${` to the END of the text ("" when it has none).
 * FAIL-CLOSED BY CONSTRUCTION (#2320 re-review r3 LOW-1): no `}` is ever taken as a body's end, so a
 * misread literal (`g(a) /'/ ; f(")") …` — a regex after `)` read as a division, which exposes a `}` in a
 * string) cannot close a body early and drop the declarations after it: every later body, and the markup
 * between, is read with it. The markup is read as code too (a `</p>` may open a regex); a literal misread
 * there that blanks a declaration holds a separator before it (each body begins past a `{`), so the
 * scanner's region read (`blankCodeText`) reads it. An over-read only refuses more (prose `let me …` reads
 * `me`). One linear reading — no per-body re-scan (r3 NIT-1: the per-body reading was O(k·n)).
 */
function interpolationText(text) {
  const i = text.indexOf("${");
  return i < 0 ? "" : text.slice(i + 2);
}

/**
 * The names a `type N:…` / `type N = …` declares in TEXT impl#1 holds unparsed (S488 r2 LOW-2): impl#1
 * keeps a `type` declared in a block — an `if` body, a bare `{ … }` block, a function body, a lambda / handler
 * body — as a `bare-expr` / escape-hatch string (`type v : enum = { A , B }`), never a `type-decl`. Raw
 * text: a `type` in a comment or a string is over-read, which only refuses more.
 */
function textTypeNames(raw) {
  return [...String(raw ?? "").matchAll(/(?<![\w$.@])type\s+([A-Za-z_$][\w$]*)\s*[:=]/g)].map((m) => m[1]);
}

/**
 * The locals a piece of code TEXT declares — impl#1 holds some bodies only as text: a block-bodied
 * arrow / `function` expression (an escape hatch's `bodyRaw`: `() => { const v = 1 }`, an event handler
 * `onclick=${ () => { … } }`), an inline handler block it cannot parse (`onclick=${ const v = 2 }`), a
 * braced `switch` case (`case 1: { const v = 1 }`), a C-style `for` header's destructuring init. Read
 * with comments, string literals and regex literals blanked (`blankCodeText`): every `let` / `const` /
 * `lin` / `var` declarator (a name or a pattern; each `,`-separated one after the first, to the statement's `;`
 * / line end / closing bracket), and every `catch (v)` parameter (`catches`). Coarse on purpose — an
 * over-read name only refuses more. A parameter is not read (§6.1.3 ⚑ OPEN: parameters are not
 * decided), nor a keyword-less `v = 1` (text cannot tell it from an assignment) — see the residue at the
 * local check.
 */
function textLocalBinders(raw, names = [], catches = [], depth = 0, fns = []) {
  const text = String(raw ?? "");
  // past the depth cap (regions nested in regions, or `${…}` in `${…}`): every identifier the text
  // holds is read as a declared name — a false name only refuses more (fail closed, #2300 r3 NIT-1)
  const allNames = () => {
    for (const id of text.matchAll(/[A-Za-z_$][\w$]*/g)) names.push(id[0]);
    return { names, catches, fns };
  };
  if (depth > SCAN_DEPTH_CAP) return allNames();
  const read = new Set();
  // two readings (a regex body holding a `;` a regex, then a division), and every blanked region that
  // may hide a declaration read as code too: a literal the scan misread (`a.x / b; const v = 1; c / d`
  // read as a regex) cannot hide a declaration (#2300 r2) — see `blankCodeText`
  for (const semiDivides of [false, true]) {
    const regions = [];
    const info = { capped: false };
    const t = blankCodeText(text, regions, semiDivides, info);
    if (info.capped) return allNames();
    if (read.has(t)) continue;
    read.add(t);
    for (const r of regions) textLocalBinders(r, names, catches, depth + 1, fns);
    declTextBinders(t, names, catches, fns);
  }
  return { names, catches, fns };
}

/**
 * The binders a statement's TEXT may hide from impl#1's tree — for a `bare-expr` (impl#1 holds the
 * statement as one string), the declarations no tree node holds.
 *
 * The misparse (#2325 r2 MED-1): a regex right after a statement-position block `}` — `if (s) { g() }
 * /'/.test(s) ; const v = 2; f('x')`. JS reads `/'/` as a regex and `const v = 2` as a declaration; impl#1
 * reads the `/` as a division, its `'` opens a string to the next `'`, and the run is held as ONE
 * `bare-expr` whose text starts at the `/` (`/ "/.test(s) ; const v = 2; f(" x ") } "`). The tool cannot
 * take either reading as the one that holds, so the text is read BOTH ways: from its start as written (a
 * leading `/` opens a regex — JS's reading: `const v` is code) and with a leading `/` read as a division
 * (impl#1's: `const v` is in a string). In each reading:
 *  - every literal / comment region that may hide a declaration (`sepThenDecl`) is read as code
 *    (`textLocalBinders`) — what impl#1's reading hides;
 *  - the code itself is read (`declTextBinders`) when it holds a statement separator OUTSIDE every
 *    bracket followed by a declaration keyword (`topLevelSepThenDecl`) — a second statement, which one
 *    expression statement never holds. A lambda's block body (`xs.forEach((x) => { const v = x })`) is
 *    inside brackets: not read here — impl#1 holds it as an escape hatch, which that reading reads.
 * Brackets are counted on the BLANKED reading, so a bracket inside a literal (`/'(/`) is not one. An
 * over-read — a string holding `; let v …` — only refuses more.
 *
 * (A `)` then `/'/ ; const v …` — `g(a) /'/ ; …` — is NOT this misparse: after `)` both JS and impl#1
 * read a division, so `'/ ; const v = 2; f('` is a string in both and declares nothing; the region
 * reading refuses it all the same, an over-read.)
 *
 * Past the scan's depth cap: every identifier (`textLocalBinders`, fail closed).
 */
function literalHiddenBinders(raw) {
  const text = String(raw ?? "");
  const names = [], catches = [], fns = [];
  // "a " + text: a word before it, so a leading `/` is read as a division (no offset is used)
  for (const lead of ["", "a "]) {
    // The second (`semiDivides`) reading is defensive and redundant here (#2325 r1 review NIT-1, its
    // mutant MK): over the review's probe shapes (mk.mjs) it added no name the first reading missed.
    // Kept — one more scan — so this reading takes the same two readings `textLocalBinders` takes.
    for (const semiDivides of [false, true]) {
      const regions = [];
      const info = { capped: false };
      const t = blankCodeText(lead + text, regions, semiDivides, info);
      if (info.capped) return textLocalBinders(text);
      for (const r of regions) textLocalBinders(r, names, catches, 1, fns);
      if (topLevelSepThenDecl(t)) declTextBinders(t, names, catches, fns);
    }
  }
  return { names, catches, fns };
}

/**
 * The keywords that open the CONSERVATIVE SUPERSET reading (`supersetTextBinders`): every `TEXT_BINDER_KW`
 * keyword (`const` `let` `lin` `var` `function` `fn` `catch`), `class`, `type` and `for` (#2325 r7 MED: a
 * keyword-less `for (v of s)` / `for (v in s)` binds a local `v` with no binder keyword before it). `for` opens
 * the gate only as a loop head — followed (past whitespace / comments) by `(` or `await` (`forHead`): every JS
 * `for` statement is one, and an HTML `for=` attribute in text (`<label for="x">`) is not.
 */
const SUPERSET_BINDER_KW = new Set([...TEXT_BINDER_KW.decl, ...TEXT_BINDER_KW.fn, ...TEXT_BINDER_KW.catch, "class", "type", "for"]);
/** An identifier-character run: JS IdentifierName characters (Unicode ID_Continue — ID_Start included — `$`, ZWNJ, ZWJ). */
const ID_RUN = /[\p{ID_Continue}$\u200C\u200D]+/gu;

/**
 * TEXT with its escape sequences read: `\uXXXX` / `\u{…}` / `\xXX` as the character they spell (one past
 * U+10FFFF as a space), any other `\c` as a space (`supersetTextBinders`; the arm and escaped-identifier
 * readings of a whole file).
 */
function decodeEscapes(raw, lineEscapes = false) {
  return String(raw ?? "").replace(/\\(?:u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|[\s\S]?)/g, (m, a, b, c) => {
    const hex = a ?? b ?? c;
    // `lineEscapes` (#2356 r1): `\n` / `\r` as the line break they spell — impl#1's re-joined text of a run it
    // misread as a string holds the source's line breaks as those escapes
    if (hex === undefined) return lineEscapes && (m === "\\n" || m === "\\r") ? (m === "\\n" ? "\n" : "\r") : " ";
    const cp = parseInt(hex, 16);
    return cp <= 0x10ffff ? String.fromCodePoint(cp) : " ";
  });
}

/**
 * `decodeEscapes(RAW)` (no `lineEscapes`) with an offset map (s489-fix-s66-fu3-r3): `map[s]` is the offset in the
 * decoded text of RAW's offset `s` (an escape's every character maps to where its decoded text starts). Linear.
 */
function decodeEscapesMapped(raw) {
  const src = String(raw ?? "");
  const map = new Int32Array(src.length + 1);
  let out = "";
  let last = 0;
  for (const m of src.matchAll(/\\(?:u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|[\s\S]?)/g)) {
    for (let p = last; p < m.index; p++) map[p] = out.length + (p - last);
    out += src.slice(last, m.index);
    for (let p = m.index; p < m.index + m[0].length; p++) map[p] = out.length;
    out += decodeEscapes(m[0]);
    last = m.index + m[0].length;
  }
  for (let p = last; p <= src.length; p++) map[p] = out.length + (p - last);
  return { text: out + src.slice(last), map };
}

/**
 * The CONSERVATIVE SUPERSET reading of a piece of TEXT impl#1 holds unparsed (#2325 r3 — a `bare-expr`'s
 * `expr`, an escape hatch's / template's / component body's text), as ruled (pa-ruled:S489-fix-s66-superset):
 * "any name after a binder keyword anywhere in an impl#1 bare-expr / escape-hatch text (escapes decoded;
 * literal boundaries, bracket depth and separators IGNORED) that is a cell name refuses that cell".
 *
 * ONE linear token scan (#2325 r7 — six rounds of follow-checks and bracket spans each left a shape that
 * hid a binder: a `]` in a literal closing a pattern early, a whitespace kind, a `* /` in a comment). Escape
 * sequences are read first: `\uXXXX` / `\u{…}` / `\xXX` as the character they spell, any other `\c` as a
 * space. Then the text is walked as identifier-character runs (`ID_RUN`); once a run equal to a
 * `SUPERSET_BINDER_KW` keyword has been seen, every later run is returned — except a run DIRECTLY preceded
 * by `@` in the decoded text (pa-ruled:S489-fix-s66-at-exempt, narrowing the ruling above): `@v` is a cell
 * reference, and no binder is ever written `@v` (`const @v` declares nothing; an escaped `\@v` decodes to
 * ` v`, which IS read). Before the gate opens, a run is read too when it is ASSIGNED or UPDATED as a bare
 * name (`bareAssigned`: `v = 2`, `v += 1`, `v++`, `({ v = 1 } = o)` — #2325 r7 MED: a keyword-less
 * assignment of a name binds or writes a LOCAL of it), unless it follows `@` directly or a member dot
 * (`memberReader`: whitespace skipped back, `o . v = 1`; a dot in a possible comment or the last of a `...` is
 * not one — #2356 r1 MED-1), or sits in the TARGET of a keyword-less destructuring / parenthesized
 * assignment (`assignTargetSpans`: `[a, v] = s`, `({ a: v } = s)`, `(v) = 2` — #2356 r1 LOW-3); and anywhere,
 * the binders of a match / error arm (`armBinderRuns`:
 * `.Some(v) :>`, `!{ .Transport(v) :> … }` — #2325 r7 LOW). The caller keeps the runs that are cell names. Nothing else is read about literals,
 * comments, brackets, separators or whitespace kinds, so nothing can hide a binder from it; an over-read
 * (`const w = g(v)`, prose in a string) only refuses more. The precise readings (`literalHiddenBinders`,
 * `textLocalBinders`) still run; this reading only ADDS possibly-hidden names.
 */
function supersetTextBinders(raw) {
  const texts = [decodeEscapes(raw)];
  // #2356 r1: impl#1's text of a misread run holds the source's line breaks as `\n` / `\r` escapes, and a line
  // break decides readings here (a `[` after one is a pattern, not an index — `.test(s)\n[a, v] = s`; a `//`
  // comment ends at one): the text is read a second time with them decoded as line breaks (a union — more names)
  if (/\\[nr]/.test(String(raw ?? ""))) texts.push(decodeEscapes(raw, true));
  const names = new Set();
  for (const text of texts) {
    for (const n of supersetDecodedBinders(text)) names.add(n);
    // s489-fix-s66-fu3 (#2356 r1 LOW-B): a `//` comment ends at ANY JS line terminator — read once more with a
    // skipper that ends it at a lone `\r` / U+2028 / U+2029 too, as a UNION (a skip that ends earlier can land
    // on a property key's `:` sooner and read LESS — `({ v // c\r: w } = s)` — so it never replaces the `\n` one)
    if (NON_LF_BREAK.test(text)) for (const n of supersetDecodedBinders(text, true)) names.add(n);
  }
  return names;
}

/** `supersetTextBinders` over one decoded TEXT. */
function supersetDecodedBinders(text, anyLineEnd = false) {
  const names = new Set();
  const skip = spaceCommentSkipper(text, anyLineEnd);
  const isMember = memberReader(text);
  // #2356 r1 LOW-3: the target of a keyword-less destructuring / parenthesized assignment (`[a, v] = s`,
  // `({ a: v } = s)`, `(v) = 2`, `((v)) += 1`)
  const targets = assignTargetSpans(text, skip);
  let t = 0;
  let gate = false;
  for (const m of text.matchAll(ID_RUN)) {
    // pa-ruled:S489-fix-s66-at-exempt: a run right after `@` (decoded text) is a cell reference, never a binder
    if (gate) { if (text[m.index - 1] !== "@") names.add(m[0]); continue; }
    if (SUPERSET_BINDER_KW.has(m[0]) && (m[0] !== "for" || forHead(text, m.index + 3, skip))) { gate = true; continue; }
    if (text[m.index - 1] === "@" || isMember(m.index)) continue;
    // #2325 r7 MED: a keyword-less assignment / update of a bare name (`v = 2`, `v += 1`, `v++`, `--v`,
    // `({ v = 1 } = o)`) assigns a LOCAL of that name — no keyword opens the gate before it
    if (bareAssigned(text, m.index, m[0].length, skip)) { names.add(m[0]); continue; }
    while (t < targets.length && targets[t][1] <= m.index) t++;
    // a run followed by `:` is a property KEY (`({ a: v } = s)` binds `v`, not `a`; `({m: @m} = o)` writes the
    // cell): no binder of a pattern is ever followed by `:`
    if (t < targets.length && m.index >= targets[t][0] && text[skip(m.index + m[0].length)] !== ":") names.add(m[0]);
  }
  // #2325 r7 LOW: a match / error arm's binders (`.Some(v) :>`, `!{ .Transport(v) :> … }`)
  for (const [name] of armBinderRuns(text, skip)) names.add(name);
  // #2356 r1 LOW-4: a `given` rebind head's binder (`given v = s :> { … }`)
  for (const [name] of givenRebindRuns(text, skip)) names.add(name);
  return names;
}

/** A `for` keyword ending at `i` heads a loop: past whitespace / comments (`skip`), a `(` or `await` follows. */
function forHead(text, i, skip) {
  const j = skip(i);
  return text[j] === "(" || (text.startsWith("await", j) && !/[\p{ID_Continue}$\u200C\u200D]/u.test(text[j + 5] ?? ""));
}

/** A JS line terminator. */
const LINE_END = /[\n\r\u2028\u2029]/u;
/** A JS line terminator that is not a `\n` (a lone `\r` — a CRLF's `\r` too — U+2028, U+2029). */
const NON_LF_BREAK = /[\r\u2028\u2029]/u;

/**
 * A reader of LONE line breaks around a span of TEXT (s489-fix-s66-fu3-r1 MED-1): `near(o, c, floor)` \u2014 a lone
 * `\r` (not a CRLF's), U+2028 or U+2029 stands in `text[o, c]` or in the gap before `o`: whitespace and `/* \u2026 *\/`
 * comments walked back from `o` (a block comment's body counts \u2014 JS reads a comment holding a line terminator as
 * one), never below `floor` (the caller's previous span's end: spans are disjoint and sorted, so every walk covers
 * text no other walk covered \u2014 linear). A `*\/` with no `/*` before it counts as a break (fail closed). One
 * prefix count and one last-opener pass, so each query is O(gap).
 */
function loneBreakNear(text) {
  const n = text.length;
  const lone = new Uint32Array(n + 1); // lone[i]: the lone breaks in text[0, i)
  const opener = new Int32Array(n); // opener[i]: the last `/*` starting at or before i, -1: none
  let last = -1;
  for (let i = 0; i < n; i++) {
    const ch = text[i];
    lone[i + 1] = lone[i] + ((ch === "\r" && text[i + 1] !== "\n") || ch === "\u2028" || ch === "\u2029" ? 1 : 0);
    if (ch === "/" && text[i + 1] === "*") last = i;
    opener[i] = last;
  }
  const any = (a, b) => lone[Math.min(b, n)] - lone[Math.max(a, 0)] > 0; // in text[a, b)
  return (o, c, floor = 0) => {
    if (any(o, c + 1)) return true;
    let k = o - 1;
    while (k >= floor) {
      if (/\s/u.test(text[k])) { if (any(k, k + 1)) return true; k--; continue; }
      if (text[k] === "/" && text[k - 1] === "*") {
        const p = k - 2 >= 0 ? opener[k - 2] : -1;
        if (p < 0) return true;
        if (any(p, k + 1)) return true;
        k = p - 1;
        continue;
      }
      return false;
    }
    return false;
  };
}

/**
 * Where a LINE COMMENT may stand in TEXT (#2356 r1 MED-1): `maybe[p]` is 1 when `text[p]` is on a line after a
 * `/` `/` (blanks between allowed: impl#1's re-joined text spaces them, as `spaceCommentSkipper` reads them) — to
 * the line's end (`\n`, `\r`, U+2028, U+2029). One forward pass, literals ignored: a `//` in a string or a block
 * comment marks its line too — a dot it marks is no member dot, which only refuses more. Linear.
 */
function lineCommentShadow(text) {
  const maybe = new Uint8Array(text.length);
  let prevNs = -1; // the last non-whitespace index
  let inLine = false; // a possible line comment runs to this line's end
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (LINE_END.test(c)) inLine = false;
    else if (c === "/" && prevNs >= 0 && text[prevNs] === "/") { inLine = true; maybe[prevNs] = 1; }
    if (inLine) maybe[i] = 1;
    if (!/\s/u.test(c)) prevNs = i;
  }
  return maybe;
}

/**
 * A reader of member / variant dots in TEXT (#2356 r1 MED-1): `isMember(i)` — the run starting at `text[i]`
 * follows a dot, looking back past whitespace and line breaks only (`o . v`, `o\n.v`). The dot counts only when
 * it is a single `.` (not the last of a spread / rest `...`, which binds or writes the name: `g(...v = [1])`,
 * `.Pair(...v) :>`) and, when the look-back crossed a line break, does not end a possible LINE COMMENT
 * (`lineCommentShadow` — `// reset the counter.\nv = 2`: the `.` ends prose, and `v` is a bare name on the next
 * line). Without a line break between, a dot in a comment has the run in the same comment (it reads as before r1);
 * a block comment always stands between its own dot and any run after it. `variant` (the arm reading): any such
 * dot (`.A :>`, `{ .Some(x) :> …`); otherwise a MEMBER dot: preceded (past whitespace) by an identifier
 * character, `)` or `]` (`o.v`, `f().v`, `a[0].v`, `@o.v`). A comment BETWEEN the dot and the run (`o./* c *\/v`,
 * `o.\n// c\nv`) is not looked through: the run reads as a bare name, as before r1 — looking through it would newly
 * write a cell the base refused. Everything that is not a member reads the run as a bare name (refuses more).
 */
function memberReader(text) {
  let maybe = null;
  return (i, variant = false) => {
    let k = i - 1;
    let crossed = false;
    while (k >= 0 && /\s/u.test(text[k])) { if (LINE_END.test(text[k])) crossed = true; k--; }
    if (k < 0 || text[k] !== "." || text[k - 1] === ".") return false;
    if (crossed) {
      maybe ??= lineCommentShadow(text);
      if (maybe[k]) return false;
    }
    if (variant) return true;
    let p = k - 1;
    while (p >= 0 && /\s/u.test(text[p])) p--;
    return p >= 0 && (ID_CHAR_OR_LOW.test(text[p]) || text[p] === ")" || text[p] === "]");
  };
}

/**
 * A skipper over one TEXT: `skip(i)` is the index past whitespace and `/* … *\/` / `// …` comments from `i`
 * (an unclosed one runs to the end) — after a name or a `)`, a `/` then `/` or `*` always opens a comment.
 * impl#1's re-joined text of a run it misread spaces those characters (`v / * c * / = 2`, `/ / c`), so a
 * blank may stand inside an opener or a `*\/` closer (JS has no `/ *` or `/ /` after a name either).
 * Linear over any number of queries: each closer search is memoized (a query at or before the last answer's
 * closer gets that closer — `a/*a/*a/*…`), and every comment opener a skip passes is recorded with where
 * that skip landed, so a later skip reaching it jumps there (`const/* const/* … *\/ /**\/ /**\/ …`: one
 * walk over the `/**\/` run, not one per name).
 */
function spaceCommentSkipper(text, anyLineEnd = false) {
  // `anyLineEnd` (s489-fix-s66-fu3): a `//` comment ends at any JS line terminator, not only `\n` — callers read
  // with it only IN ADDITION to the `\n` reading (a union), never instead
  const CLOSE = { block: /\*\s*\//g, line: anyLineEnd ? /[\n\r\u2028\u2029]/g : /\n/g };
  const memo = { block: { from: Infinity, at: -1, end: -1 }, line: { from: Infinity, at: -1, end: -1 } };
  // the end of the first closer at or after `p` (-1: none)
  const closer = (kind, p) => {
    const c = memo[kind];
    if (p >= c.from && (c.at < 0 || p <= c.at)) return c.end;
    const re = CLOSE[kind];
    re.lastIndex = p;
    const m = re.exec(text);
    memo[kind] = { from: p, at: m ? m.index : -1, end: m ? m.index + m[0].length : -1 };
    return memo[kind].end;
  };
  const landing = new Map(); // comment opener index → where a skip through it landed
  return (i) => {
    const passed = [];
    for (;;) {
      while (i < text.length && /\s/u.test(text[i])) i++;
      if (text[i] !== "/") break;
      let k = i + 1;
      while (k < text.length && /\s/u.test(text[k])) k++;
      if (text[k] !== "*" && text[k] !== "/") break;
      if (landing.has(i)) { i = landing.get(i); break; }
      passed.push(i);
      const e = closer(text[k] === "*" ? "block" : "line", k + 1);
      i = e < 0 ? text.length : e;
    }
    for (const k of passed) landing.set(k, i);
    return i;
  };
}

/**
 * An assignment operator at `lastIndex` (sticky): `=` (not `==` / `===` / `=>`), or a compound one (`+=` …
 * `**=` `<<=` `>>=` `>>>=` `&&=` `||=` `??=`) — blanks allowed between its characters (impl#1's re-joined text
 * of a misread run: `v / = 2`; JS has none of those spaced forms, so reading them only refuses more). `<=` /
 * `>=` / `!=` are comparisons (no assignment operator ends in them).
 */
const ASSIGN_OP = /(?:\*\s*\*|<\s*<|>\s*>\s*>|>\s*>|&\s*&|\|\s*\||\?\s*\?|[-+*/%&|^])?\s*=(?![=>])/y;
/** `++` / `--` at `lastIndex` (sticky), blanks allowed between (`a + +b` reads too — an over-read refuses more). */
const UPDATE_OP = /\+\s*\+|-\s*-/y;

/**
 * The run `text[i, i+len)` is ASSIGNED or UPDATED as a bare name (#2325 r7 MED): followed — past whitespace /
 * comments (`skip`) — by an assignment operator (`ASSIGN_OP`) or `++` / `--` (`UPDATE_OP`), or preceded by
 * `++` / `--`. Coarse on purpose: a string or comment holding `v = 1` reads too (an over-read refuses more) —
 * save an operator whose right side opens a template interpolation (`n=${@n}` in a template's text): JS has no
 * `v = ${…}` outside a template literal, so that run is never an assignment.
 */
function bareAssigned(text, i, len, skip) {
  return assignedAt(text, skip(i + len)) || prefixUpdateBefore(text, i);
}

/** Blanks then a template interpolation's `${` at `lastIndex` (sticky). */
const TEMPLATE_OPEN_AFTER = /\s*\$\{/y;

/**
 * An assignment (`ASSIGN_OP`) or a postfix `++` / `--` (`UPDATE_OP`) at `j` — save an assignment whose right
 * side opens a template interpolation (`n=${@n}` in a template's text: JS has no `v = ${…}` outside one).
 * A sticky test, never a slice of the rest of the text: one call per closer / run stays O(1) amortized.
 */
function assignedAt(text, j) {
  ASSIGN_OP.lastIndex = j;
  if (ASSIGN_OP.test(text)) {
    TEMPLATE_OPEN_AFTER.lastIndex = ASSIGN_OP.lastIndex;
    if (!TEMPLATE_OPEN_AFTER.test(text)) return true;
  }
  UPDATE_OP.lastIndex = j;
  return UPDATE_OP.test(text);
}

/** A prefix `++` / `--` right before `text[i]` (blanks between its characters and before `i` allowed) — never one `+` / `-`. */
function prefixUpdateBefore(text, i) {
  let k = i - 1;
  while (k >= 0 && /\s/u.test(text[k])) k--;
  const c = text[k];
  if (c !== "+" && c !== "-") return false;
  k--;
  while (k >= 0 && /\s/u.test(text[k])) k--;
  return text[k] === c;
}

/**
 * Each closing bracket of TEXT → the index of the opener it closes, or -1 when it closes none (no opener open,
 * or an opener of another kind: `( ]`). One stack over `(` `[` `{`, literals ignored. Linear.
 */
function bracketPairs(text) {
  const OPENER = { ")": "(", "]": "[", "}": "{" };
  const pairs = new Map();
  const stack = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "(" || c === "[" || c === "{") stack.push(i);
    else if (c === ")" || c === "]" || c === "}") {
      const o = stack.length > 0 ? stack.pop() : -1;
      pairs.set(i, o >= 0 && text[o] === OPENER[c] ? o : -1);
    }
  }
  return pairs;
}

/** A `)` closing the head of one of these is followed by a STATEMENT (`if (c) [v] = s`, `while (c) (v) = 2`). */
const CONTROL_HEAD_KW = new Set(["if", "while", "for", "with", "switch", "catch"]);
/** After one of these words a `[` / `(` opens an expression, never an index / call (`return [v] = s`). */
const EXPR_PREFIX_KW = new Set(["return", "typeof", "void", "delete", "await", "yield", "case", "do", "else", "in", "of", "instanceof", "new", "throw", "extends"]);

/**
 * The spans of TEXT that are the TARGET of an assignment / update written with no keyword (#2356 r1 LOW-3) — a
 * destructuring pattern (`[a, v] = s`, `[...v] = s`, `({ a: v } = s)`, `({ ...v } = s)`) or a parenthesized
 * name (`(v) = 2`, `((v)) += 1`, `(v)++`, `++(v)`): a group whose closer is followed (past whitespace /
 * comments, `skip`) by an assignment operator or `++` / `--` (`assignedAt`), or whose opener follows a prefix
 * `++` / `--`. Not a `[` / `(` that indexes or calls — one right after an identifier character (save a word of
 * `EXPR_PREFIX_KW`), a `]`, or a `)` that closes no control head (`CONTROL_HEAD_KW`); a line break between
 * reads as a pattern (fail closed). A `{` group is always a pattern. Brackets in literals are not skipped, and
 * a stray one can pair a closer with an opener INSIDE the real group (`[v, "["] = s` pairs `"["]`): each closer
 * is paired twice — over the text and over `blankCodeText`'s reading of it (literals and comments blanked) —
 * and spans from the EARLIER of the two openers; it is an index / call only when both readings say so. A
 * closer with no opener (either reading) spans from the start of the text (fail closed). The caller reads every
 * run in a span save a cell (`@v`), a member (`o.v`) and a property key (a run followed by `:`). Returns merged,
 * sorted `[open, close]` spans. Linear: two bracket passes, one skip per closer.
 */
function assignTargetSpans(text, skip) {
  const raw = bracketPairs(text);
  let blanked = null;
  const blank = () => {
    if (blanked) return blanked;
    const info = { capped: false };
    const t = blankCodeText(text, null, false, info);
    // a capped or length-changing reading pairs nothing: the raw pairing alone
    blanked = !info.capped && t.length === text.length ? bracketPairs(t) : new Map();
    return blanked;
  };
  const runStart = (k) => {
    while (k >= 0 && ID_CHAR_OR_LOW.test(text[k])) k--;
    return k + 1;
  };
  // the `[` / `(` at `o` indexes or calls (`a[i]`, `f(x)`, `g()[i]`); `pairs`: the reading `o` came from
  const indexes = (o, pairs) => {
    if (text[o] === "{") return false;
    let k = o - 1;
    // any JS line terminator (s489-fix-s66-fu3, #2356 r1 LOW-B: `\r` alone, a CRLF, U+2028 / U+2029 — `g(s)\r[a, v] = s`)
    while (k >= 0 && /\s/u.test(text[k])) { if (LINE_END.test(text[k])) return false; k--; }
    if (k < 0) return false;
    if (text[k] === "]") return true;
    if (text[k] === ")") {
      const ho = pairs.get(k) ?? -1;
      if (ho < 0) return false;
      let h = ho - 1;
      while (h >= 0 && /\s/u.test(text[h])) h--;
      return h < 0 || !CONTROL_HEAD_KW.has(text.slice(runStart(h), h + 1));
    }
    if (!ID_CHAR_OR_LOW.test(text[k])) return false;
    return !EXPR_PREFIX_KW.has(text.slice(runStart(k), k + 1));
  };
  const spans = [];
  for (const [c, oRaw] of raw) {
    const assigned = assignedAt(text, skip(c + 1));
    // the cheap test first: most closers are neither assigned nor after a prefix `++` / `--`
    if (!assigned && !(oRaw >= 0 && prefixUpdateBefore(text, oRaw))) {
      const ob = blank().get(c);
      if (!(ob !== undefined && ob >= 0 && prefixUpdateBefore(text, ob))) continue;
    }
    const oBl = blank().get(c);
    const opens = [[oRaw, raw], ...(oBl === undefined ? [] : [[oBl, blank()]])];
    if (opens.some(([o]) => o < 0)) { spans.push([0, c]); continue; }
    if (opens.every(([o, pairs]) => indexes(o, pairs) && !prefixUpdateBefore(text, o))) continue;
    spans.push([Math.min(...opens.map(([o]) => o)), c]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]);
    else merged.push([...s]);
  }
  return merged;
}

/**
 * The names a destructuring PATTERN's text binds or writes (#2356 r1 LOW-3 — impl#1 holds an assignment target
 * `[ a , v ]` / `{ a : v }` as an escape hatch's `raw`): every identifier-character run of the escape-decoded
 * text save a cell (`@v`), a member (`o.v`, `memberReader`) and a property key (a run followed by `:`). Defaults'
 * and computed keys' names read too (an over-read refuses more).
 */
function patternTextBinders(raw) {
  const text = decodeEscapes(raw);
  const skip = spaceCommentSkipper(text);
  const isMember = memberReader(text);
  const names = [];
  for (const m of text.matchAll(ID_RUN)) {
    if (text[m.index - 1] === "@" || isMember(m.index) || text[skip(m.index + m[0].length)] === ":") continue;
    names.push(m[0]);
  }
  return names;
}

/**
 * The names an assignment / update TARGET node writes as a bare name (#2356 r1 LOW-3: impl#1's `assign` /
 * `++` `--` `unary` in a parsed expression — `return v = 2`, `const q = ({ a: v } = s)`, `return (v)++`):
 * an `ident` not spelled `@v`, a pattern held as an escape hatch (`patternTextBinders`), an `array` / `object` /
 * `spread` / defaulted (`assign`) element read through. A member / index / call target writes no bare name.
 */
function assignTargetNames(t, out = []) {
  if (!t || typeof t !== "object") return out;
  if (t.kind === "ident" && typeof t.name === "string") { if (!t.name.startsWith("@")) out.push(t.name); }
  else if (t.kind === "escape-hatch" && typeof t.raw === "string") out.push(...patternTextBinders(t.raw));
  else if (t.kind === "array") for (const e of t.elements ?? []) assignTargetNames(e, out);
  else if (t.kind === "object") for (const p of t.props ?? []) assignTargetNames(p?.value ?? p, out);
  else if (t.kind === "spread") assignTargetNames(t.argument, out);
  else if (t.kind === "assign") assignTargetNames(t.target, out);
  return out;
}

/** An identifier-character run that may hold `\u` escapes (`\u0076`, `v\u{61}r`) — an IdentifierName as JS spells it. */
const ESCAPED_ID_RUN = /(?:[\p{ID_Continue}$\u200C\u200D]|\\u\{[0-9a-fA-F]+\}|\\u[0-9a-fA-F]{4})+/gu;

/** An arm arrow at `j`: `:>` (canonical), `=>` / `->` (deprecated aliases, §18.2). */
const armArrowAt = (text, j) => text.startsWith(":>", j) || text.startsWith("=>", j) || text.startsWith("->", j);
/** An identifier character, or a low surrogate (the second half of an astral identifier character). */
const ID_CHAR_OR_LOW = /[\p{ID_Continue}$‌‍\uDC00-\uDFFF]/u;

/**
 * Is the code unit CODE a GAP to impl#1's logic tokenizer (`tokenizeLogic`, tokenizer.ts) — a character it reads as
 * NO token: whitespace it skips (`[ \t\r\n\f]`) or a character it drops ("Anything else: skip" — `#`, `\`, every
 * other control character and every non-ASCII code unit: `\v`, U+0085, U+00A0, `€`, U+2028, …)? Derived from the
 * tokenizer itself (s490-fix-s66-fu4-r2, #2411 r1 MED-2 / LOW-3 — the class, not a hand list): the one-unit text is
 * tokenized and is a gap when the stream holds only its EOF. Context-free: the tokenizer's dispatch looks at the
 * character (and, for `/` `.` `@` `!`, the next one) and drops what no branch takes, whatever precedes or follows it.
 * Cached per code unit.
 */
const TOKEN_GAP = new Uint8Array(0x10000); // 0: not yet asked; 1: a gap; 2: a token's character
function tokenGapUnit(code) {
  let g = TOKEN_GAP[code];
  if (g === 0) {
    g = tokenizeLogic(String.fromCharCode(code), 0, 1, 1, []).length === 1 ? 1 : 2;
    TOKEN_GAP[code] = g;
  }
  return g === 1;
}

/**
 * Every TOKEN-SPLIT arrow of TEXT read as text (s490-fix-s66-fu4-r2 — the #2411 r1 review's class): a `-` whose gap
 * — what impl#1's tokenizer reads as no token: gap characters (`tokenGapUnit`), `/* … *\/` (to the first `*\/`; unclosed:
 * no arrow) and `// …` (to the next `\n`, the only line end impl#1's `readLineComment` knows) — reaches a `>`, as
 * `[i, j]` pairs (`text[i]` the `-`, `text[j]` the `>`, `j > i + 1`), flat and ascending by `i`. EVERY `-` is
 * asked, wherever it stands — in a literal, in a comment — since the text is read with no tokenizer alignment (a
 * raw region impl#1 holds unread); NON-CONSUMING (#2411 r1 MED-1): a pair never skips the `-`s inside its gap (a
 * `-/*` in a comment once consumed the real arrow its `/*` ran to). Linear: a gap-character run after a `-` ends at
 * the next `-` (no gap character), the first `*\/` / `\n` at or after each offset is one backward pass, and the walk
 * from a comment's close / line end is memoized (every `-` reaching it shares it).
 */
export function splitArrowPairs(text) {
  const pairs = [];
  if (text.indexOf("-") < 0 || text.indexOf(">") < 0) return pairs;
  const n = text.length;
  let closeFrom = null;
  let nlFrom = null;
  // the first `*/` / `\n` at or after `p` (-1: none) — a backward pass each, made on first need
  const nextClose = (p) => {
    if (!closeFrom) {
      closeFrom = new Int32Array(n + 2).fill(-1);
      for (let q = n - 2; q >= 0; q--) closeFrom[q] = text.charCodeAt(q) === 42 && text.charCodeAt(q + 1) === 47 ? q : closeFrom[q + 1];
    }
    return p <= n ? closeFrom[p] : -1;
  };
  const nextNl = (p) => {
    if (!nlFrom) {
      nlFrom = new Int32Array(n + 2).fill(-1);
      for (let q = n - 1; q >= 0; q--) nlFrom[q] = text.charCodeAt(q) === 10 ? q : nlFrom[q + 1];
    }
    return p <= n ? nlFrom[p] : -1;
  };
  const gapEnd = new Map(); // a comment's resume offset → where the gap walk from it ends
  const walkGap = (start) => {
    const resumes = [];
    let j = start;
    for (;;) {
      while (j < n && tokenGapUnit(text.charCodeAt(j))) j++;
      let r = -2;
      if (text.charCodeAt(j) === 47) {
        const c1 = text.charCodeAt(j + 1);
        if (c1 === 42) { const c = nextClose(j + 2); r = c < 0 ? -1 : c + 2; }
        else if (c1 === 47) r = nextNl(j + 2);
      }
      if (r === -2) break;
      if (r === -1) { j = -1; break; }
      const known = gapEnd.get(r);
      if (known !== undefined) { j = known; break; }
      resumes.push(r);
      j = r;
    }
    for (const r of resumes) gapEnd.set(r, j);
    return j;
  };
  for (let i = text.indexOf("-"); i >= 0; i = text.indexOf("-", i + 1)) {
    const j = walkGap(i + 1);
    if (j > i + 1 && text.charCodeAt(j) === 62) pairs.push(i, j);
  }
  return pairs;
}

/**
 * TEXT with each split arrow of PAIRS (flat `[i, j]`, ascending by `i`) joined in place — `->` at offset `i`;
 * every offset of the text kept (s490-fix-s66-fu4-r2). A pair whose interval meets no other pair's is joined as
 * at r0 / r1: `->` followed by the same gap (`- /* c *\/ >` → `-> /* c *\/ `; line count kept). A pair that meets
 * another (only through a comment in a gap holding another pair's `-`) is joined WITHOUT moving anything past its
 * first gap character: its leading line breaks move one place right and the first other gap character — a space,
 * a dropped character, a comment's `/`, or the `>` itself — is overwritten by the `>` (line count kept; a comment
 * opened there reads as text — an over-read). So no join ever moves or hides another pair's `-`: each pair is
 * joined independently (#2411 r1 MED-1 — the r1 join skipped every `-` inside a join's gap). Linear: the moved
 * ranges of distinct pairs are disjoint.
 */
export function joinSplitArrowsAt(text, pairs) {
  if (pairs.length === 0) return text;
  const a = text.split("");
  const m = pairs.length;
  let maxJ = -1;
  for (let k = 0; k < m; k += 2) {
    const i = pairs[k];
    const j = pairs[k + 1];
    const meets = maxJ > i || (k + 2 < m && pairs[k + 2] < j);
    if (j > maxJ) maxJ = j;
    let e = j;
    if (meets) { e = i + 1; while (e < j && LINE_END.test(text[e])) e++; }
    for (let p = e; p > i + 1; p--) a[p] = text[p - 1];
    a[i + 1] = ">";
  }
  return a.join("");
}

/**
 * TEXT with every token-split arrow joined, read as text (`splitArrowPairs` — every `-`, no tokenizer alignment):
 * the fallback reading for text impl#1 holds unread (s490-fix-s66-fu4, #2368 r6 Candidate A; r2: impl#1's gap
 * class, non-consuming). The tokenizer-derived reading (`frontEndMemo`'s `splitArrows`) is joined by
 * `joinSplitArrowsAt` beside it.
 */
export function joinSplitArrows(text) {
  return joinSplitArrowsAt(text, splitArrowPairs(text));
}

/**
 * The r0 / r1 text reading, KEPT in the union (s490-fix-s66-fu4-r2 — measured not strictly subsumed): left to right,
 * a `-` whose gap of `\s` / comments reaches a `>` is joined as `->` + the same gap and the walk resumes past the
 * `>` (CONSUMING — #2411 r1 MED-1; `joinSplitArrows` is the non-consuming reading beside it). Its pairs are a subset
 * of `splitArrowPairs`' (`\s` is a subset of impl#1's gap class), but its text is not: where r2's text reading joins
 * overlapping pairs in place (a comment opener overwritten), this one moves a whole gap and leaves the comments
 * intact, and the readings over the two texts differ around such an overlap (fuzz, 200k arm-ish strings: 1 of
 * 55397 joined rows read a name only over this text). Linear (#2411 r1 MED-1: the walk past a comment close / line
 * end memoized).
 */
export function joinSplitArrowsGreedy(text) {
  if (!/-/.test(text) || !/>/.test(text)) return text;
  let closeAt = -2;
  const nextClose = (p) => { if (closeAt !== -1 && closeAt < p) closeAt = text.indexOf("*/", p); return closeAt; };
  let nlAt = -2;
  const nextNl = (p) => { if (nlAt !== -1 && nlAt < p) nlAt = text.indexOf("\n", p); return nlAt; };
  // The gap walk past a comment close / line end is the same for every `-` reaching it (many `-/*` inside one
  // block comment share its `*\/`; many `-//` share one line end): memoized per resume offset, so the whitespace
  // and comments after a shared close are walked once (#2411 r1 MED-1 — re-walking them made the join quadratic).
  const gapEnd = new Map();
  const walkGap = (start) => {
    const resumes = [];
    let j = start;
    for (;;) {
      while (j < text.length && /\s/u.test(text[j])) j++;
      let r = -2;
      if (text.startsWith("/*", j)) { const c = nextClose(j + 2); r = c < 0 ? -1 : c + 2; }
      else if (text.startsWith("//", j)) r = nextNl(j + 2);
      if (r === -2) break;
      if (r === -1) { j = -1; break; }
      const known = gapEnd.get(r);
      if (known !== undefined) { j = known; break; }
      resumes.push(r);
      j = r;
    }
    for (const r of resumes) gapEnd.set(r, j);
    return j;
  };
  const out = [];
  let last = 0;
  for (let i = text.indexOf("-"); i >= 0 && i < text.length; i = text.indexOf("-", i + 1)) {
    const j = walkGap(i + 1);
    if (j > i + 1 && text[j] === ">") {
      out.push(text.slice(last, i), "->", text.slice(i + 1, j));
      last = j + 1;
      i = j;
    }
  }
  if (last === 0) return text;
  out.push(text.slice(last));
  return out.join("");
}

/**
 * The names a match / error arm may bind in TEXT impl#1 holds (#2325 r7 LOW — `.Some(v) :>`, `!{ .Transport(v)
 * :> … }`, the paren-free `.Transport v :>`): an arm binder named like a cell in scope is E-NAME-COLLIDES-STATE
 * (SPEC §6.1.3: "loop / arm / `given` binders"). Superset, literals ignored:
 *  - every run inside a `( … )` group directly followed (past whitespace / comments) by an arm arrow, when
 *    the group follows a run (the variant: `.Some(v) =>`, `Some(v) :>`) or the arrow is `:>` / `->` (no JS
 *    meaning: a product arm `(a, v) -> 1`, #2356 r1 NIT).
 *    A bare `(a, v) =>` / `v =>` is an arrow function's PARAMETER list — legal (S488 Q3), not read;
 *    `async (v) =>` reads (an over-read only refuses more). Nor is a function's parameter list (`fn f(v) ->
 *    int`, `function f(v) -> T` — a return type, `function (v)`). A group's `(` is matched by one bracket pass; a
 *    `)` with no `(` reads every run before it (fail closed). Groups are merged into disjoint spans first,
 *    so nested groups (`((v) =>) =>`) cost linear time;
 *  - a run directly followed by an arm arrow when a run precedes it (`.Transport v :>`), or the arrow is `:>`;
 *  - (s489-fix-s66-fu3, #2356 r0) a GUARDED arm: every run inside a `( … )` group, and a run, directly followed
 *    (past whitespace / comments) by the word `if` whose guard reaches an arm arrow (`guardsReachingArrow`):
 *    `.Some(v) if v > 0 :>`, `.Some(.Pair(a, v)) if a > 0 =>`, `(a, v) if a -> 1`, `.Transport v if v :>` —
 *    whatever the arrow and whatever precedes the group (`… ) if` has no JS meaning). Before this the binder
 *    of a guard written without parentheses was converted though it shadows the cell;
 *  - (s489-fix-s66-fu3-r1 LOW-1) an OR-PATTERN alternative: a group / run followed by a single `|` whose rest
 *    reaches an arm arrow the same way (`.A(v) | .B(w) :>`, `.A(v) | .B(w) if w > 0 :>` — §18.2 refuses a
 *    binding alternative, E-MATCH-ALT-BINDING; impl#1 compiles it). A group's `(` is paired over the text AND
 *    over `blankCodeText`'s reading (MED-3: `.Pair(v, "(") :>`), from the earlier opener.
 * Never a run right after `@` (a cell: `given @x :>`) or a single `.` outside a comment (a variant / member: `.A :>`,
 * `o.v` — `memberReader`: whitespace skipped back; a dot in a comment or ending a `...` is none). `misread`: false, or
 * `{ regions }` (`blankerMisread`); `regions` (s489-fix-s66-fu3-r4): the file's code regions when it is no misread
 * (`[start, end)` in TEXT's offsets; null: unknown — a fail-closed span then runs from the text's start). Returns `[name, index]` pairs (`index`: the run's offset in `text`).
 * Exported for the §38v pin of the text readings alone (the regex-anywhere reading's own effect, without the AST).
 */
export function armBinderRuns(text, skip = spaceCommentSkipper(text), misread = false, regions = null) {
  const out = [];
  let bl = null;
  const blanked = () => (bl ??= blankedReading(text));
  // a run ends right before `k` — past whitespace, or (s489-fix-s66-fu3-r2 LOW: `.Some/* c */(v) =>`, `.Some // c\n(v)
  // =>`) past whitespace AND the text's raw comments (`rawCommentStarts`: a `/*` / `//` anywhere, literals ignored)
  // — a union: more reads. (Not over `blankCodeText`'s reading: a misread there blanks code, and a walk over it
  // reaches any run before — every lambda `(v) =>` would read as an arm.)
  // s489-fix-s66-fu3-r3 (r2 LOW-1: `const q = "/*"; … .Some/* c */(v) =>` — the raw starts pair the `/* c */` with
  // the string's `/*`): a third walk over the COMMENTS of `blankCodeText`'s reading (`blankedReading` `runs` that
  // open with `/*` / `//`; only its comments — never its blanked code — are walked)
  let cStarts = null;
  let cStartsBl = null;
  const wsRun = (k, cs = null) => {
    for (;;) {
      while (k >= 0 && /\s/u.test(text[k])) k--;
      if (k >= 0 && cs && cs[k] >= 0) { k = cs[k] - 1; continue; }
      return k >= 0 && ID_CHAR_OR_LOW.test(text[k]);
    }
  };
  // s490-fix-s66-fu4-r2: the same two comment walks, a comment ENDING in whitespace jumped too (`w // c \n v ->`:
  // the walks above skip the comment's trailing space and land inside it — on `c`, a run by accident, or on a `>`,
  // none: `w // -> \n v ->`, the shape a split arrow joined INSIDE a comment leaves, `// - >` → `// ->  `); a union
  const wsRunEnd = (k, cs) => {
    for (;;) {
      while (k >= 0 && cs[k] < 0 && /\s/u.test(text[k])) k--;
      if (k >= 0 && cs[k] >= 0) { k = cs[k] - 1; continue; }
      return k >= 0 && ID_CHAR_OR_LOW.test(text[k]);
    }
  };
  const runBefore = (k) => wsRun(k) || wsRun(k, (cStarts ??= rawCommentStarts(text))) || wsRun(k, (cStartsBl ??= commentStartsOf(text, blanked().runs)))
    || wsRunEnd(k, cStarts) || wsRunEnd(k, cStartsBl);
  // the run ending right before `k` (whitespace skipped) and where it starts, or null
  const prevRun = (k) => {
    while (k >= 0 && /\s/u.test(text[k])) k--;
    const end = k + 1;
    while (k >= 0 && ID_CHAR_OR_LOW.test(text[k])) k--;
    return end > k + 1 ? { run: text.slice(k + 1, end), start: k + 1 } : null;
  };
  // a function's parameter list (`function f(a) -> T`, `fn f(a) -> T`, `function (a)`, `function* f(a)`):
  // its names are PARAMETERS — legal (S488 Q3) — not an arm's binders
  const FN_KW = new Set(TEXT_BINDER_KW.fn);
  const paramList = (open) => {
    const r = prevRun(open - 1);
    if (!r) return false;
    if (FN_KW.has(r.run)) return true;
    let k = r.start - 1;
    while (k >= 0 && /[\s*]/u.test(text[k])) k--;
    const r2 = prevRun(k);
    return !!r2 && FN_KW.has(r2.run);
  };
  const spans = [];
  let unmatchedTo = -1;
  const opens = [];
  // s489-fix-s66-fu3 (#2356 r0): a group followed by an `if` GUARD (`.Some(v) if v > 0 :>`) — [open, close,
  // the guard's start]; read below when the guard reaches an arm arrow (guardsReachingArrow). s489-fix-s66-fu3-r1
  // LOW-1: a group followed by an or-pattern's `|` (`.A(v) | .B(w) :>`, `.A(v) | .B(w) if w :>`) the same way —
  // its "guard" is the rest of the alternation, which reaches the arm's arrow
  const guarded = [];
  // s489-fix-s66-fu3-r1 MED-3: a `(` / `)` in a literal or a comment pairs a closer with an opener INSIDE the
  // group (`.Pair(v, "(") :>` pairs `"(")`, `.Pair(v /* ( */, w) :>`): each closer is paired twice — over the
  // text and over `blankCodeText`'s reading of it (literals / comments blanked) — and the group spans from the
  // EARLIER opener (as `assignTargetSpans` does); a closer with no opener in either reading is unmatched (fail
  // closed). The blanked reading is made once, only when a closer is followed by an arrow / `if` / `|`.
  let blPairs = null;
  const blankPairs = () => (blPairs ??= blanked().ok ? parenPairs(blanked().t) : new Map());
  // s489-fix-s66-fu3-r1 MED-3 (restored at r3 — the r3 design is a UNION of the r1 and r2 detectors, which catch
  // different misreads): a line-local literal reading (`lineLiteralMask`)
  let litMask = null;
  const lineLit = () => (litMask ??= lineLiteralMask(text));
  // s489-fix-s66-fu3-r5: the multi-line literal / comment reading (`multiLineRunStarts`, per code region), made once
  let mlStarts = null;
  const mlStart = () => (mlStarts ??= multiLineRunStarts(text, misread ? misread.regions : regions));
  // s489-fix-s66-fu3-r2: in a MISREAD file (`blankerMisread` — the blanked reading is wrong somewhere in code) the
  // blanked pairing proves nothing, and the raw one is fooled by a `(` / `)` in a literal (`.Pair(v, "((") :>`): a
  // group whose raw opener has a literal / comment delimiter (`"` `'` `` ` `` `/`) before its closer spans from the
  // BOTTOM of the raw opener stack too — the true opener is still on it (an extra `(` only pushes above it) or was
  // popped by an extra `)` (then the raw opener is already below it). Fail closed: refuses more.
  let delims = null;
  const delimBetween = (a, b) => {
    if (!delims) {
      delims = new Uint32Array(text.length + 1);
      for (let p = 0; p < text.length; p++) delims[p + 1] = delims[p] + ("\"'`/".includes(text[p]) ? 1 : 0);
    }
    return delims[b] - delims[a + 1] > 0;
  };
  // s489-fix-s66-fu3-r4 (r3 HIGH-1): is there a `//` anywhere before offset `p` on its line (a line ended by `\n`
  // only; literals and comments ignored)? The union of every reading's `//` comments, and more: a `//` comment
  // holding `p` — by `lineLiteralMask`, by `rawCommentStarts` (both end a comment at any JS line terminator) or by
  // `blankCodeText` (ends one at `\n`) — starts before `p` on the same `\n`-line. Linear: one pass, made once.
  // s489-fix-s66-fu3-r5: `lcLine[p]` is the offset of the LAST such `//` (else -1) — the class-closing rule asks for
  // one at or after the region's start
  let lcLine = null;
  const lastSlashSlash = (p) => {
    if (!lcLine) {
      lcLine = new Int32Array(text.length + 1);
      let seen = -1;
      for (let q = 0; q < text.length; q++) {
        lcLine[q] = seen;
        if (text[q] === "\n") seen = -1;
        else if (text[q] === "/" && text[q + 1] === "/") seen = q;
      }
      lcLine[text.length] = seen;
    }
    return lcLine[p];
  };
  const slashSlashBefore = (p) => lastSlashSlash(p) >= 0;
  // s489-fix-s66-fu3-r3 (r2 MED-3: `.Pair(v, ")(") :>` in a misread file): a raw group that EMPTIED the opener
  // stack with a delimiter inside it may have been closed by a `)` in a literal / comment — the true opener of any
  // LATER closer may then be one that pop removed (it is no longer on the stack, and the stack's bottom is above
  // it). Once one has (`suspect`), every later arrow / guard group of a misread file is unmatched (fail closed).
  // Bounded by the code REGION holding the closer (`regionStartLookup` over `misread.regions`; unknown: the whole
  // text): the true opener is in it, so only the openers from its start on are the stack, and an emptying of that
  // part of the stack counts; a fail-closed span runs from the region's start, not from the file's.
  let suspectAt = -1;
  const rStart = misread ? regionStartLookup(misread.regions) : () => 0;
  // s489-fix-s66-fu3-r4 (r3 HIGH-2): the region start of any file (`regions`), for the r1 closer rule; every `)` that
  // popped an opener (ascending), a cursor into them, and the last of them a line-local literal holds
  const rAll = regionStartLookup(misread ? misread.regions : regions);
  // s489-fix-s66-fu3-r5: the same, -1 for an offset in NO region of a file whose regions are known (none known: 0)
  const rIn = regionStartLookup(misread ? misread.regions : regions, -1);
  const pops = [];
  let pq = 0;
  let litPopAt = -1;
  // the lowest opener on the stack at or after `rs` (the stack's offsets ascend), or -1
  const lowestFrom = (rs) => {
    let lo = 0, hi = opens.length - 1, at = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (opens[mid] >= rs) { at = mid; hi = mid - 1; } else lo = mid + 1; }
    return at >= 0 ? opens[at] : -1;
  };
  // s489-fix-s66-fu3-r5 (the class-closing rule): may the paren `text[p]` (`ch`) be in a literal / comment by ANY
  // reading? The line-local mask (`lineLiteralMask`); a `//` before it on its `\n`-line from the region start `ra`
  // on (every reading's `//` comment — `slashSlashBefore`'s superset); `blankCodeText`'s whole-file reading (blanked
  // there, or no usable reading); the multi-line runs (`multiLineRunStarts`: any `/*` not yet closed — a superset of
  // `rawCommentStarts`' block comments — and a literal reading restarted at every region, templates spanning lines)
  // that start in the region. A literal of code impl#1 holds lies inside the region holding it, so a run from before
  // `ra` is not one there (markup text before the region — `<p>see src/*.js</p>` — opens none in it).
  // `blankCodeText`'s literal runs are region-bounded the same way (`blStart`: the latest-starting run holding a
  // position — a whole-file misread that opened in markup, `<p>a /* b</p>`, blanks none of a later region's code by
  // this reading; one opened inside the region — `lift <p>see src/*.js</p>` — does)
  let blStarts = null;
  const blStart = (p) => {
    if (!blStarts) {
      blStarts = new Int32Array(text.length + 1).fill(-1);
      // runs by start, an inner run (a literal in a template's `${…}`) after its template: the latest start wins.
      // Nesting is bounded by SCAN_DEPTH_CAP, so the fills stay linear
      for (const [s, e] of [...blanked().runs].sort((x, y) => x[0] - y[0])) blStarts.fill(s, s, Math.min(e, text.length));
    }
    return blStarts[p];
  };
  // s489-fix-s66-fu3-r6 (r5 HIGH-1): the regex-anywhere reading (`regexAnywhereStarts`), made once — a fifth reading
  // in the union, bounded by the region like the others
  let reStarts = null;
  const reStart = () => (reStarts ??= regexAnywhereStarts(text));
  const maybeLit = (p, ra, ch) => lineLit()[p] === 1 || lastSlashSlash(p) >= ra || !blanked().ok || (blanked().t[p] !== ch && (blStart(p) >= ra || blStart(p) < 0)) || mlStart()[p] >= ra || reStart()[p] >= ra;
  // ...is there a character that can START or END a literal / comment / markup strictly between `a` and `b`
  // (`"` `'` `` ` `` `/` — a regex, `//`, `/*`, `*\/`, a closing tag — `$` `{` `}` — a template's `${…}` — `<` `>` —
  // markup — or a line terminator — a `//` comment's end)? With none, `text[a]` and `text[b]` are both code or both
  // in ONE literal: a literal holding one of them and not the other would have to start or end between them, at
  // such a character. Made once (a prefix count); linear.
  let ldelims = null;
  const litDelimBetween = (a, b) => {
    if (!ldelims) {
      ldelims = new Uint32Array(text.length + 1);
      for (let p = 0; p < text.length; p++) ldelims[p + 1] = ldelims[p] + ("\"'`/${}<>\n\r\u2028\u2029".includes(text[p]) ? 1 : 0);
    }
    return ldelims[b] - ldelims[a + 1] > 0;
  };
  // ...and is there such a paren from `a` to `b` (inclusive)? A prefix count over every paren, each asked with its
  // own region's start (the paren of one region as the closer: the same start). Made once; linear.
  let litParens = null;
  const litParenIn = (a, b) => {
    if (!litParens) {
      litParens = new Uint32Array(text.length + 1);
      for (let p = 0; p < text.length; p++) {
        const c = text[p];
        litParens[p + 1] = litParens[p] + ((c === "(" || c === ")") && maybeLit(p, rAll(p), c) ? 1 : 0);
      }
    }
    return litParens[b + 1] - litParens[a] > 0;
  };
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") { opens.push(i); continue; }
    if (text[i] !== ")") continue;
    const kRaw = opens.length > 0 ? opens.pop() : -1;
    if (kRaw >= 0) pops.push(i);
    const rs = misread ? rStart(i) : 0;
    const wasSuspect = !!misread && suspectAt >= rs;
    if (misread && kRaw >= 0 && (opens.length === 0 || opens[opens.length - 1] < rs) && delimBetween(kRaw, i)) suspectAt = i;
    const j = skip(i + 1);
    const arrow = armArrowAt(text, j);
    const guard = arrow ? -1 : ifWordAt(text, j) ? j + 2 : altBarAt(text, j) ? j + 1 : -1;
    if (!arrow && guard < 0) continue;
    const kBl = blankPairs().get(i);
    const ks = kBl === undefined || kBl === kRaw ? [kRaw] : [kRaw, kBl];
    // s489-fix-s66-fu3-r1 MED-3 (restored at r3): a closer the blanked reading blanked (or no usable blanked
    // reading) that no LINE-LOCAL literal holds (`lineLiteralMask`), whose raw opener one DOES hold: the blanker
    // misread code as a literal / comment (an unclosed `/*` in markup text, `<p>a /* b</p>`, blanks the rest of the
    // file) and the raw pairing was fooled by the literal — the `(` still open around the raw opener is a
    // candidate too (fail closed: `.Pair(v, "(") :>` spans from `.Pair(`). A closer really in a literal (impl#1's
    // lowered `__scrml_match_…((s, s), "(a, v) => 1 …")`) or a raw opener in code (`g((v) => 1)`) reads as before.
    let forced = false;
    // s489-fix-s66-fu3-r5 (the PA's class-closing rule: four rounds each closed one "a misread hides a binder"
    // instance and the next review found a sibling): the raw pairing is trusted only when the group's closer, its
    // raw opener AND every paren between them are proven CODE by EVERY reading (`maybeLit` / `litParenIn`), and the
    // raw opener is in the closer's code region. Otherwise the true opener may be anywhere in that region — it
    // holds whole groups and whole literals (impl#1 made it) — so the group spans from the region's start (`rIn`;
    // none known: the text's start), whatever its arrow, and from the raw stack's top too (MED-1: never
    // shorter than the r1 rule's span). Soundness: the raw pairing restricted to code parens IS the true pairing.
    // Inside `[kRaw, i]` the raw parens are balanced; when all of them are code, the code parens there are
    // balanced too, so the nearest unmatched code `(` before the closer — its true opener — is `kRaw`. A paren the
    // union of readings calls code but a literal holds is outside the guarantee: the readings are the line-local
    // mask, every `//` / `/*` start (literals ignored), `blankCodeText`'s whole-file reading and the multi-line
    // runs — a misread must fool every one of them at once. Every older rule is kept below (a union: never a
    // refusal removed). The raw opener also counts as maybe-literal after ANY `//` on its line, even one before
    // the region (`slashSlashBefore`, as the r1 rule asks): so whenever the r1 rule below fires, this one has —
    // with the region's start AND the stack top, forced — and the r1 rule's own choices can only repeat it (r4
    // LOW-1: its `litPopAt >= ra` / `top < ra` limbs no longer decide anything).
    // The rule is the PA's "inside a code region": a closer in NO region of a file whose regions are known is in
    // text impl#1 parses as no code — markup text, a comment between top-level declarations (`// name(ReqShape)
    // -> M` before a `<program>` child, examples/32-external-api) — so no arm of it binds anything; it reads as
    // before (the base reading, which reads such text anyway). Regions unknown: the whole text is one region.
    // A group with no literal delimiter strictly inside it (`litDelimBetween`: `()`, `(n)`, `(a, b)`) is never
    // misread: its raw opener and closer are both code — then so is every paren between them (a literal there would
    // start after the code opener, at a delimiter), and the raw pairing IS the true one — or both in one literal (no
    // group of code at all). The readings are asked only about a group that holds a delimiter (corpus: a lambda's
    // `()` that `blankCodeText` blanked as a closing tag's "regex" in lifted markup — conformance
    // component-scope-lift-nested-write — is no misread group).
    const ra = kRaw >= 0 ? rIn(i) : -1;
    if (ra >= 0) {
      if (kRaw < ra || slashSlashBefore(kRaw) || (litDelimBetween(kRaw, i) && litParenIn(kRaw, i))) {
        ks.push(ra);
        if (opens.length > 0) ks.push(opens[opens.length - 1]);
        forced = true;
      }
    }
    if ((!blanked().ok || blanked().t[i] !== ")") && kRaw >= 0 && !lineLit()[i] && (lineLit()[kRaw] || slashSlashBefore(kRaw))) {
      // s489-fix-s66-fu3-r4 (r3 HIGH-2: a misread inside ONE region — `lift <p>see src/*.js</p> … .Pair(v, ")", //
      // a note (\n w) :> … /* c */`, which `blankerMisread` does not see — whose `")"` popped the true opener and
      // EMPTIED the stack): the true opener is no longer on the stack, so neither its top nor its bottom bounds
      // the group. Fail closed: when the stack holds no opener of the closer's region (`rAll` — the regions even
      // of a file that is no misread; none known: the text's start), or a `)` a line-local literal holds popped an
      // opener there before this closer (`litPopAt` — the true opener may be below an opener pushed after that
      // pop: `.Pair(v, ")(", // (\n w) :>`), the group spans from the region's start, whatever its arrow. The raw
      // opener counts as held by a literal / comment by EITHER reading — the line-local mask, or a `//` before it on
      // its line (`slashSlashBefore`: a regex holding a quote pairs the mask's quotes across the `//` — `if (/"/.test(s))
      // … .Pair(v, ")", // a " (\n w) :>`, as for the parameter-list exemption below)
      const ra = rAll(i);
      while (pq < pops.length && pops[pq] < i) { if (lineLit()[pops[pq]]) litPopAt = pops[pq]; pq++; }
      // s489-fix-s66-fu3-r5 (r4 MED-1: a forced span shorter than c6e's — the stack top below the region start, a
      // markup `(v` before it): the stack top stays a candidate when forced too
      if (opens.length === 0 || opens[opens.length - 1] < ra || litPopAt >= ra) { ks.push(ra); if (opens.length) ks.push(opens[opens.length - 1]); forced = true; }
      else if (!ks.includes(opens[opens.length - 1])) ks.push(opens[opens.length - 1]);
    }
    // s489-fix-s66-fu3-r2 (kept as it was — the union keeps every r2 refusal): in a misread file a group with a
    // delimiter between its raw opener and its closer spans from the whole stack's bottom too
    if (misread && kRaw >= 0 && opens.length > 0 && delimBetween(kRaw, i)) ks.push(opens[0]);
    // s489-fix-s66-fu3-r3 (r2 MED-2: `.Pair(v, // note (\n w) :>` — the raw opener is IN the comment, so no
    // delimiter stands between it and the closer): a delimiter anywhere between the region's part of the stack's
    // bottom (`lowestFrom`) and the closer spans from that bottom; after a suspect emptying in the closer's region
    // (MED-3, above) the group spans from the region's start, whatever its arrow (fail closed)
    if (misread && kRaw >= 0) {
      const lo = lowestFrom(rs);
      // ...except a function's parameter list (`fn f(a: int) -> int`) with no delimiter in its group whose `(` is in
      // no `//` comment (`lineLiteralMask`): a `(` in a string / template / block comment / regex would have its
      // literal's closing delimiter before a code closer, so this `(` is code, and a code `(` with no literal
      // before its closer IS that closer's opener (the true opener was not popped).
      // s489-fix-s66-fu3-r4 (r3 HIGH-1: `if (/"/.test(s)) … .Pair(v, ")", // a " fn(\n w) :>` — the line-local mask
      // pairs the regex's `"` with the comment's, so `fn(` reads as in no `//`): "in no `//` comment" must hold by
      // EVERY reading — any reading that says "maybe in a comment" denies the exemption (`slashSlashBefore`)
      if (wasSuspect && !(paramList(kRaw) && !lineLit()[kRaw] && !slashSlashBefore(kRaw) && !delimBetween(kRaw, i))) { ks.push(rs); forced = true; }
      else if (lo >= 0 && delimBetween(lo, i)) ks.push(lo);
    }
    const k = ks.some((o) => o < 0) ? -1 : Math.min(...ks);
    if (guard >= 0) { guarded.push([k, i, guard]); continue; }
    if (k < 0) { unmatchedTo = i; continue; }
    if (forced) { spans.push([k, i]); continue; }
    // `:>` / `->` have no JS meaning after a group (a JS arrow is `=>`): an arm's pattern (`(a, v) -> 1`, #2356
    // r1 NIT) unless a function's parameter list (a return type); `=>` reads only after a run (`.Some(v) =>`) —
    // in either reading
    const nonFat = text.startsWith(":>", j) || text.startsWith("->", j);
    if (ks.some((o) => (nonFat || runBefore(o - 1)) && !paramList(o))) spans.push([k, i]);
  }
  // a guarded group is an arm's pattern whatever the arrow (`(…) if` has no JS meaning; a function's parameter
  // list is never followed by `if`): every run in it reads — nested patterns too (`.Some(.Pair(a, v)) if a :>`)
  const reached = guardsReachingArrow(text, guarded.map((g) => g[2]), blanked, misread, lineLit);
  for (const [k, i, g] of guarded) {
    if (!reached.has(g)) continue;
    if (k < 0) unmatchedTo = Math.max(unmatchedTo, i);
    else spans.push([k, i]);
  }
  if (unmatchedTo >= 0) spans.push([0, unmatchedTo]);
  spans.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]);
    else merged.push([...s]);
  }
  const isMember = memberReader(text);
  let g = 0;
  const guardedRuns = []; // s489-fix-s66-fu3: [name, index, the guard's start] — a paren-free `.Transport v if v > 0 :>`
  for (const m of text.matchAll(ID_RUN)) {
    // a cell (`given @x :>`, pa-ruled:S489-fix-s66-at-exempt) or a variant / member (`.A :>`) is never a binder —
    // a dot in a comment or the last of a `...` is not one (`.Pair(a, // first.\nv) :>`, `.Pair(...v) :>`: #2356 r1 MED-1)
    if (text[m.index - 1] === "@" || isMember(m.index, true)) continue;
    while (g < merged.length && merged[g][1] <= m.index) g++;
    if (g < merged.length && m.index >= merged[g][0]) { out.push([m[0], m.index]); continue; }
    const j = skip(m.index + m[0].length);
    if (armArrowAt(text, j) && (text.startsWith(":>", j) || runBefore(m.index - 1))) out.push([m[0], m.index]);
    else if (ifWordAt(text, j)) guardedRuns.push([m[0], m.index, j + 2]);
    // s489-fix-s66-fu3-r1 LOW-1: an or-pattern alternative (`.Transport v | .Other w :>`)
    else if (altBarAt(text, j)) guardedRuns.push([m[0], m.index, j + 1]);
  }
  const reachedRuns = guardsReachingArrow(text, guardedRuns.map((r) => r[2]), blanked, misread, lineLit);
  for (const [name, at, gs] of guardedRuns) if (reachedRuns.has(gs)) out.push([name, at]);
  return out;
}

/** The word `if` at `j` of TEXT (not the start of a longer run: `iffy`). */
const ifWordAt = (text, j) => text.startsWith("if", j) && !ID_CHAR_OR_LOW.test(text[j + 2] ?? "");

/** An or-pattern's `|` at `j` of TEXT (§18.2 `.B | .C :> r`) — a single `|`: not `||`, `|=` or `|>`. */
const altBarAt = (text, j) => text[j] === "|" && text[j + 1] !== "|" && text[j + 1] !== "=" && text[j + 1] !== ">";

/**
 * `blankCodeText`'s reading of TEXT: `{ t, ok }` — `ok` false when the reading is capped or changed the length
 * (its offsets then say nothing about TEXT's).
 */
function blankedReading(text) {
  const info = { capped: false, runs: [] };
  const t = blankCodeText(text, null, false, info);
  return { t, ok: !info.capped && t.length === text.length, runs: info.runs };
}

/**
 * `rawCommentStarts`' shape over the COMMENT runs of `blankCodeText`'s reading (s489-fix-s66-fu3-r3, r2 LOW-1):
 * `starts[e]` is the start of the run that opens with `/*` / `//` and whose last character is `text[e]`, else -1.
 * Linear: one pass over the runs.
 */
function commentStartsOf(text, runs) {
  const starts = new Int32Array(text.length).fill(-1);
  for (const [s, e] of runs) if (e > s && e <= text.length && text[s] === "/" && (text[s + 1] === "*" || text[s + 1] === "/")) starts[e - 1] = s;
  return starts;
}

/**
 * A LINE-LOCAL literal reading of TEXT (s489-fix-s66-fu3-r1; restored at r3): `lit[i]` is 1 when `text[i]` is
 * inside a string / template closed on its own line (`"…"`, `'…'`, `` `…` ``, backslash escapes skipped), a
 * `/* … *\/` closed on its own line, or a `//` comment. An opener NOT closed on its line is an ordinary character
 * — so the reading is immune to what misleads `blankCodeText` over a whole file (an unclosed `/*` in markup text:
 * `<p>a /* b</p>`). Used only to tell a closer / guard start the blanked reading blanked because it IS in a literal
 * (`"(a, v) => 1"` — base behaviour kept) from one it blanked by a misread (read fail-closed). Heuristic (a regex
 * holding a quote on the line flips it), which is why r3 UNIONS it with `blankerMisread` — and why r4 never lets it
 * alone say a raw opener is OUT of a `//` comment (`armBinderRuns`' `slashSlashBefore`: the parameter-list exemption
 * and the r1 closer rule ask every reading). Linear.
 */
function lineLiteralMask(text) {
  const lit = new Uint8Array(text.length);
  // an opener kind whose scan already failed on this line: every later one there is an ordinary character too
  // (keeps a line of unclosed openers — `/* /* /* …` — linear; reading one as code only refuses more)
  const failedTo = { '"': -1, "'": -1, "`": -1, "/*": -1 };
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    let end = -1;
    if (c === '"' || c === "'" || c === "`") {
      if (i < failedTo[c]) { i++; continue; }
      let j = i + 1;
      while (j < text.length && text[j] !== c && !LINE_END.test(text[j])) j += text[j] === "\\" && !LINE_END.test(text[j + 1] ?? "") ? 2 : 1;
      if (text[j] === c) end = j + 1;
      else failedTo[c] = j;
    } else if (c === "/" && text[i + 1] === "*") {
      if (i < failedTo["/*"]) { i++; continue; }
      let j = i + 2;
      while (j < text.length && !(text[j] === "*" && text[j + 1] === "/") && !LINE_END.test(text[j])) j++;
      if (text[j] === "*") end = j + 2;
      else failedTo["/*"] = j;
    } else if (c === "/" && text[i + 1] === "/") {
      let j = i + 2;
      while (j < text.length && !LINE_END.test(text[j])) j++;
      end = j;
    }
    if (end < 0) { i++; continue; }
    lit.fill(1, i, end);
    i = end;
  }
  return lit;
}

/**
 * The MULTI-LINE literal / comment reading of TEXT (s489-fix-s66-fu3-r5, the PA's class-closing rule for #2368):
 * `starts[p]` is the start of the latest-starting literal / comment that may hold `text[p]`, else -1. A union of:
 *  - every BLOCK COMMENT a raw reading can see: from any `/*` to the first `*\/` at least two characters after it
 *    (none: the text's end) — also a `/*` in a string or after a `//` (`rawCommentStarts` lets a `//` hide a `/*`):
 *    a superset of every block comment, multi-line ones too (`.Pair(v, /* )(⏎ *\/ w)`);
 *  - a literal reading RESTARTED AT EVERY CODE REGION's start and end (REGIONS: `[start, end)` pairs; none known: one
 *    reading of the whole text), so markup text before a region — `<p>a ` tick</p>`, `<p>see src/*.js</p>` —
 *    misleads none of it: strings (closed on their line, a `\`-continued line break kept), `//` comments, block
 *    comments, and TEMPLATES spanning lines with their `${…}` code read as code (``.Pair(v, `)(⏎`, w)`` — the
 *    line-local mask reads that `(` as code). No regex is recognized (`blankCodeText`'s heuristic is the other
 *    reading): a quote / backtick / comment opener in a regex opens a literal here, which only refuses more.
 *    Past SCAN_DEPTH_CAP nested `${…}` the rest of the region may be literal (fail closed).
 * A literal that starts before the code region holding `p` says nothing there (impl#1's region holds whole
 * literals): the caller bounds it by the region's start. Linear: one pass for the comments, one scan per segment.
 */
function multiLineRunStarts(text, regions) {
  const n = text.length;
  const starts = new Int32Array(n + 1).fill(-1);
  let open = -1;
  for (let p = 0; p < n; p++) {
    if (text[p] === "/" && text[p + 1] === "*") open = p;
    starts[p] = open;
    if (open >= 0 && p >= open + 2 && text[p] === "*" && text[p + 1] === "/") { starts[p + 1] = open; open = -1; p++; }
  }
  // the literal reading, per segment; a position takes the LATER start (`mark`)
  const mark = (s, a, b) => { for (let p = a; p < b; p++) if (starts[p] < s) starts[p] = s; };
  // a quote whose scan failed (not closed on its line): every later one of its kind before that line's end is an
  // ordinary character too (`lineLiteralMask`'s rule — keeps a line of escaped quotes linear)
  const failedTo = { '"': -1, "'": -1 };
  // code from `i` to `b`; in a `${…}` (`inInterp`) it stops at the interpolation's closing `}` (returned)
  const code = (i, b, inInterp, level) => {
    let depth = 0;
    while (i < b) {
      const c = text[i];
      if ((c === '"' || c === "'") && i >= failedTo[c]) {
        let j = i + 1;
        while (j < b && text[j] !== c && !LINE_END.test(text[j])) j += text[j] !== "\\" ? 1 : text[j + 1] === "\r" && text[j + 2] === "\n" ? 3 : 2;
        if (j < b && text[j] === c) { mark(i, i, j + 1); i = j + 1; }
        else { failedTo[c] = j; i++; } // not closed on its line: an ordinary character
        continue;
      }
      if (c === "/" && text[i + 1] === "/") {
        let j = i + 2;
        while (j < b && !LINE_END.test(text[j])) j++;
        mark(i, i, j);
        i = j;
        continue;
      }
      if (c === "/" && text[i + 1] === "*") {
        // to the first `*\/` before the segment's end (none: the end) — never searched past it, so linear
        let j = i + 2;
        while (j + 1 < b && !(text[j] === "*" && text[j + 1] === "/")) j++;
        const end = j + 1 < b ? j + 2 : b;
        mark(i, i, end);
        i = end;
        continue;
      }
      if (c === "`") { i = template(i, b, level); continue; }
      if (inInterp && c === "{") depth++;
      else if (inInterp && c === "}") { if (depth === 0) return i; depth--; }
      i++;
    }
    return b;
  };
  // a template from its backtick `s`: its text is literal, its `${…}` code is read as code
  const template = (s, b, level) => {
    let j = s + 1;
    let chunk = s;
    while (j < b && text[j] !== "`") {
      if (text[j] === "\\") { j += 2; continue; }
      if (text[j] === "$" && text[j + 1] === "{") {
        mark(s, chunk, j + 2);
        if (level >= SCAN_DEPTH_CAP) { mark(s, j, b); return b; }
        j = code(j + 2, b, true, level + 1);
        chunk = j;
        if (j < b) j++;
        continue;
      }
      j++;
    }
    const end = Math.min(j + 1, b);
    mark(s, chunk, end);
    return end;
  };
  const cuts = [0, n];
  for (const [rs, re] of regions ?? []) if (rs >= 0 && re <= n && rs <= re) cuts.push(rs, re);
  cuts.sort((x, y) => x - y);
  for (let q = 0; q + 1 < cuts.length; q++) if (cuts[q] < cuts[q + 1]) code(cuts[q], cuts[q + 1], false, 0);
  return starts;
}

/**
 * The REGEX-ANYWHERE reading of TEXT (s489-fix-s66-fu3-r6, r5 HIGH-1: `if (s) /"/.test(s); … .Pair(v, ")(", w)`
 * — `blankCodeText` reads a `/` after a control statement's `)` as division, so the regex's `"` opened a string):
 * `starts[p]` is the start of the latest-starting possible regex holding `text[p]`, else -1. ANY `/` that does not
 * start a `//` / `/*` (and is not escaped, nor the second `/` of a `//`) may open a regex, to the next unescaped
 * `/` on its line (a `\n` / `\r` / U+2028 / U+2029 ends the line; none there: no regex). A character class may hide
 * a `/` (`/[/]/`, and a class holds `)` / `(` literally — `/[)]/`): when an unescaped `[` stands before that next
 * `/`, the regex may run to the LAST unescaped `/` of the line (a superset of where a class-aware scan ends). No
 * context is asked (division, a closing tag `</p>` — over-reads, which only mark more as maybe-literal). Linear:
 * one pass per line for the next-`/` / last-`/` / `[` tables, one forward sweep for the marks.
 */
function regexAnywhereStarts(text) {
  const n = text.length;
  const starts = new Int32Array(n + 1).fill(-1);
  const escaped = (p) => { let k = p - 1; while (k >= 0 && text[k] === "\\") k--; return (p - 1 - k) % 2 === 1; };
  let a = 0;
  while (a < n) {
    let b = a;
    while (b < n && !LINE_END.test(text[b])) b++;
    // the line [a, b): unescaped `/` and `[` positions
    const slashes = [];
    const brackets = [];
    for (let p = a; p < b; p++) {
      if (text[p] !== "/" && text[p] !== "[") continue;
      if (escaped(p)) continue;
      (text[p] === "/" ? slashes : brackets).push(p);
    }
    if (slashes.length >= 2) {
      const last = slashes[slashes.length - 1];
      let bq = 0;
      // the latest class-case opener (its regex may run to `last`), and the latest simple interval
      let classFrom = -1;
      let simpleFrom = -1, simpleTo = -1;
      let si = 0;
      for (let p = a; p <= last; p++) {
        if (si < slashes.length && slashes[si] === p) {
          const opener = text[p + 1] !== "/" && text[p + 1] !== "*" && !(p > a && text[p - 1] === "/" && slashes[si - 1] === p - 1);
          if (opener && si + 1 < slashes.length) {
            const q = slashes[si + 1];
            while (bq < brackets.length && brackets[bq] < p) bq++;
            if (bq < brackets.length && brackets[bq] < q) classFrom = p;
            else { simpleFrom = p; simpleTo = q; }
          }
          si++;
        }
        const s = Math.max(classFrom, p <= simpleTo ? simpleFrom : -1);
        if (s >= 0 && starts[p] < s) starts[p] = s;
      }
    }
    a = b + 1;
  }
  // ...and the LITERALS of a line-local scan that reads every such `/` as a regex (to its class-aware closing `/` on
  // the line; none: an ordinary character): strings / templates closed on their line, `/* … *\/` closed on it, `//`
  // to the line's end. A quote inside a regex opens nothing there, so the literal after it is read as one
  // (`if (s) /"/.test(s); … ")("` — the `)(` is a string's). A regex scan that fails makes every later `/` of its
  // line ordinary (`lineLiteralMask`'s rule: linear); a quote kind whose scan failed likewise.
  const failedTo = { '"': -1, "'": -1, "`": -1, "/*": -1, "/": -1 };
  let i = 0;
  while (i < n) {
    const c = text[i];
    let end = -1;
    if (c === '"' || c === "'" || c === "`") {
      if (i >= failedTo[c]) {
        let j = i + 1;
        while (j < n && text[j] !== c && !LINE_END.test(text[j])) j += text[j] === "\\" && !LINE_END.test(text[j + 1] ?? "") ? 2 : 1;
        if (text[j] === c) end = j + 1;
        else failedTo[c] = j;
      }
    } else if (c === "/" && text[i + 1] === "*") {
      if (i >= failedTo["/*"]) {
        let j = i + 2;
        while (j < n && !(text[j] === "*" && text[j + 1] === "/") && !LINE_END.test(text[j])) j++;
        if (text[j] === "*") end = j + 2;
        else failedTo["/*"] = j;
      }
    } else if (c === "/" && text[i + 1] === "/") {
      let j = i + 2;
      while (j < n && !LINE_END.test(text[j])) j++;
      end = j;
    } else if (c === "/" && i >= failedTo["/"]) {
      let j = i + 1;
      let cls = false;
      while (j < n && !LINE_END.test(text[j])) {
        if (text[j] === "\\") { j += LINE_END.test(text[j + 1] ?? "") ? 1 : 2; continue; }
        if (cls) { if (text[j] === "]") cls = false; }
        else if (text[j] === "[") cls = true;
        else if (text[j] === "/") break;
        j++;
      }
      if (j < n && text[j] === "/") end = j + 1;
      else failedTo["/"] = j;
    }
    if (end < 0) { i++; continue; }
    for (let p = i; p < end; p++) if (starts[p] < i) starts[p] = i;
    i = end;
  }
  return starts;
}

/**
 * Where each COMMENT of TEXT starts, indexed by its last character (s489-fix-s66-fu3-r2 LOW: `armBinderRuns`
 * walks back over comments — `.Some/* c *\/(v) =>`): `starts[e]` is the `/*` / `//` offset of the comment whose
 * last character is `text[e]`, else -1. One forward pass, literals ignored (a `/*` in a string reads as a comment's
 * start — a walk through it can only land somewhere else, and the caller unions it with other readings). Linear.
 */
function rawCommentStarts(text) {
  const starts = new Int32Array(text.length).fill(-1);
  let i = 0;
  while (i < text.length - 1) {
    if (text[i] !== "/" || (text[i + 1] !== "*" && text[i + 1] !== "/")) { i++; continue; }
    let end;
    if (text[i + 1] === "*") { const c = text.indexOf("*/", i + 2); end = c < 0 ? text.length : c + 2; }
    else { end = i + 2; while (end < text.length && !LINE_END.test(text[end])) end++; }
    if (end > i) starts[end - 1] = i;
    i = end;
  }
  return starts;
}

/**
 * Did `blankCodeText`'s reading of the whole file SRC MISREAD it (s489-fix-s66-fu3-r2 — the PA's direction for
 * #2368 r1 MED-2 / MED-3, replacing the r1 line-local literal mask, which lost to a regex holding a quote, a
 * literal holding two `(` and a multi-line template)? The whole-file reading reads markup as code too, so markup
 * text can open a literal / comment that runs into code (`<p>a /* b</p>`, `<p>see src/*.js</p>`, a lone backtick,
 * `</b>` read as a regex), and so can markup INSIDE code (`${ … lift <p>a /* b</p>; … }`). By impl#1's own tree
 * (AST: every outermost `logic` node — a `${ … }` block, default logic — and every expression attribute value,
 * `onclick=${ … }`, is a CODE REGION whose extent impl#1 knows; s489-fix-s66-fu3-r3 HIGH-1: synthetic §40.8
 * default logic — a top-level `function h(s) { … }` — too) a literal / comment of the reading never crosses a
 * code region's boundary: it is a misread when one STRADDLES the start or the end of a region (it opened outside
 * and runs into one, or opened inside and runs out — past the region's own closing `}`). A capped / length-changing
 * reading or an unusable region span is a misread too (fail closed). In a misread file every arm-binder candidate
 * is read fail-closed (`armBinderRuns` / `guardsReachingArrow` `misread`): every guard / alternation reaches its
 * arrow, and a group whose raw opener has a delimiter before its closer spans from the bottom of the raw opener
 * stack. Refusing more there is the accepted cost. NOT seen (no literal crosses a boundary): a misread that opens
 * and closes inside one region — markup text in code holding a quote on an arm's own line
 * (`lift <p>don't</p>; return match s { .Pair(v, '(') :> … }`) — which is why r3 keeps the r1 line-local mask
 * (`lineLiteralMask`) beside this detector as a UNION. That union did NOT cover the whole class (r3 review HIGH-2):
 * the r1 closer rule took the opener left on the raw stack, and an in-region misread whose literal `)` EMPTIED the
 * stack (`lift <p>see src/*.js</p> … .Pair(v, ")", // a note (\n w) :> … /* c *\/`) left none — r4 spans that
 * group from its code region's start (`armBinderRuns`' `regions`, passed for a file that is no misread too).
 * `why`, when given, gets `why.at` (the reason) and, when
 * the spans were usable, `why.regions` (each region's `[start, end)`). Linear: one whole-file reading, one pass
 * over its runs and the sorted region boundaries.
 */
export function blankerMisread(src, ast, why = null) {
  const info = { capped: false, runs: [] };
  const W = blankCodeText(src, null, false, info);
  if (info.capped || W.length !== src.length) { if (why) why.at = ["capped"]; return true; }
  const bounds = []; // every code region's start and end offset
  let bad = false;
  const okSpan = (sp) => sp && typeof sp.start === "number" && typeof sp.end === "number" && sp.start >= 0 && sp.start <= sp.end && sp.end <= src.length;
  const region = (sp) => { if (!okSpan(sp)) bad = true; else bounds.push(sp.start, sp.end); };
  const seen = new WeakSet();
  const visit = (n) => {
    if (bad || !n || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const c of n) visit(c); return; }
    // an outermost code region: what is inside it is code (its nested spans are not all file offsets)
    if (n.kind === "logic" && !n._synthetic) { region(n.span); return; }
    // s489-fix-s66-fu3-r6 (r5 HIGH-2): a `~{ … }` test group is CODE impl#1 holds as text and emits verbatim
    // (emit-test.ts writes its `before` / body / assert statements into the test module) — a code region, though
    // no `logic` node marks it (its arms are read from that text by `astArmBinders` too)
    if (n.kind === "test") { region(n.span); return; }
    // s489-fix-s66-fu3-r3 (r2 HIGH-1): synthetic (§40.8 default) logic — top-level `function h(s) { … }` — is a code
    // region too (its span is the block's FILE offsets: ast-builder anchors it at the source block / shifts a
    // re-parsed one back); its inside is still visited, as at r2 (a region found there is kept — a union)
    if (n.kind === "logic") region(n.span);
    for (const [k, v] of Object.entries(n)) {
      if (k === "span" || !v || typeof v !== "object") continue;
      if (k === "value" && v.kind === "expr") { region(v.span); continue; }
      visit(v);
    }
  };
  visit(ast?.nodes ?? ast);
  if (bad) { if (why) why.at = ["span"]; return true; }
  // s489-fix-s66-fu3-r3: the regions themselves, for `armBinderRuns`' region-bounded fail-closed spans
  if (why) { why.regions = []; for (let p = 0; p < bounds.length; p += 2) why.regions.push([bounds[p], bounds[p + 1]]); }
  bounds.sort((x, y) => x - y);
  const runs = info.runs.sort((x, y) => x[0] - y[0]);
  // runs are visited by start; `q` is the first boundary past the run's start (runs' starts only grow)
  let q = 0;
  for (const [s, e] of runs) {
    while (q < bounds.length && bounds[q] <= s) q++;
    if (q < bounds.length && bounds[q] < e) { if (why) why.at = ["cross", s, e, bounds[q]]; return true; }
  }
  return false;
}

/**
 * Every identifier-shaped token of TEXT (an arm's pattern / binding text as impl#1 holds it) added to OUT
 * (s489-fix-s66-fu3-r6): a `\u` escape decoded. Not a number, not a run right after `@` (a cell — pa-ruled
 * S489-fix-s66-at-exempt), not a run after a single `.` (a variant / member — `.Pair`, `. Small`: impl#1's
 * token-joined text puts a space after the dot; `...v` is a rest binder and reads) nor after `::` (a type —
 * `::NotFound e`). Everything else reads: the text may be a MISPARSED pattern (`binding="v , )( , w"` — a string's
 * quotes dropped), so a string's words, a literal's words, a guard's names all read as binders (fail closed).
 */
function armTextIds(text, out) {
  if (typeof text !== "string") return out;
  for (const m of text.matchAll(ESCAPED_ID_RUN)) {
    const name = m[0].includes("\\") ? decodeEscapes(m[0]) : m[0];
    if (!/^[\p{ID_Start}$_‌‍]/u.test(name)) continue;
    let k = m.index - 1;
    if (text[k] === "@") continue;
    while (k >= 0 && /\s/u.test(text[k])) k--;
    if (text[k] === "." && text[k - 1] !== ".") continue;
    if (text[k] === ":" && text[k - 1] === ":") continue;
    out.add(name);
  }
  return out;
}

/** Every string leaf of V (a string, or arrays / plain objects of them), in order. */
function stringLeaves(v, out = [], depth = 0) {
  if (typeof v === "string") out.push(v);
  else if (v && typeof v === "object" && depth < 8) for (const [k, x] of Object.entries(v)) if (k !== "span") stringLeaves(x, out, depth + 1);
  return out;
}

/** The keys of an impl#1 arm node that hold its PATTERN (binders, variant, literals, alternates) — never its body. */
const ARM_PATTERN_KEYS = ["binding", "payloadBindings", "pattern", "test", "variant", "productPatterns", "literals", "alternates", "legacyPipe", "typeQualifier"];
/** An arm arrow (`:>`, `=>`, `->`, the token-joined `- >`) in raw arm text, literals ignored. */
const RAW_ARM_ARROW = /:>|=>|-\s*>/;
/**
 * The word `match`, a `!{` (an error handler), or impl#1's masked match (`__scrml_match_<key>__(s, "<arms>")` — the
 * pre-pass that holds a match in a lambda / handler body as a call whose string argument is the arm text) — the
 * start of arms impl#1 holds as TEXT.
 */
const HELD_ARMS_START = /(?<![\p{ID_Continue}$.])match(?![\p{ID_Continue}$])|!\s*\{/u;
/** impl#1's masked match call and the string literals after it (its arm text, JSON-quoted). */
const MASKED_MATCH = /__scrml_match_[\w$]*/u;
const DQ_STRING = /"(?:[^"\\\n]|\\.)*"/gu;
/** The keys of an impl#1 node holding SOURCE text or a name (not metadata such as `kind`, `op`, `litType`). */
const SOURCE_TEXT_KEYS = new Set(["name", "raw", "expr", "bodyRaw", "text", "binding", "pattern", "test", "result", "handler", "header", "init"]);

/**
 * Every source-text / name string under node X (`SOURCE_TEXT_KEYS`, at any depth — an iterative walk), for a
 * statement-form match's body element impl#1 did NOT read as an arm (`astArmBinders`).
 */
function sourceTextLeaves(x) {
  const out = [];
  const seen = new WeakSet();
  const stack = [x];
  while (stack.length) {
    const n = stack.pop();
    if (!n || typeof n !== "object" || seen.has(n)) continue;
    seen.add(n);
    if (Array.isArray(n)) { for (const y of n) stack.push(y); continue; }
    for (const [k, v] of Object.entries(n)) {
      if (k === "span") continue;
      if (typeof v === "string") { if (SOURCE_TEXT_KEYS.has(k)) out.push(v); }
      else if (v && typeof v === "object") stack.push(v);
    }
  }
  return out;
}

/**
 * The PATTERN text of each arm of a raw arm string impl#1 holds (`rawArms` of an expression `match`), as impl#1's
 * own lowering reads it: split by `splitMultiArmString`, each piece's `binding` by `parseMatchArm` — and, a union,
 * each piece's text before its first arrow by impl#1's arm lexer (`armTokens`) and by a raw search, whichever cut
 * is LATER (a string holding `:>` in the pattern moves the raw cut early, a lexer misread moves its cut late — the
 * later one holds every binder). A piece no reader can cut, or a split that loses text (`armPiecesCover`), reads
 * whole (fail closed).
 */
function rawArmPatternTexts(arm) {
  const text = arm.trim().replace(/-\s*>/g, "->");
  let pieces = [];
  // a comma-separated arm list (impl#1's `splitArmSeparatorCommas`), then juxtaposed arms (`splitMultiArmString`)
  let commaPieces;
  try { commaPieces = splitArmSeparatorCommas(text); } catch { return [text]; }
  for (const cp of commaPieces) {
    let ps;
    try { ps = splitMultiArmString(cp); } catch { return [text]; }
    if (!Array.isArray(ps) || !armPiecesCover(cp, ps)) return [text];
    pieces.push(...ps);
  }
  const out = [];
  for (const piece of pieces) {
    let parsed = null;
    try { parsed = parseMatchArm(piece.replace(/^\|\s*(?=(?:_|else)\b)/, "")); } catch { parsed = null; }
    if (parsed && typeof parsed.binding === "string") out.push(parsed.binding);
    const raw = RAW_ARM_ARROW.exec(piece);
    let lex = -1;
    let toks = null;
    try { toks = armTokens(piece); } catch { toks = null; }
    if (toks) for (const t of toks) if (t.text === ":>" || t.text === "=>" || t.text === "->") { lex = t.start; break; }
    if (!raw || lex < 0) { out.push(piece); continue; }
    // s490-fix-s66-fu4 (#2368 r6 Candidate D): a parenthesized head before `=>` reads like any other — it is an
    // ARM's head: a §18.19 `product-pattern` (`match (s, t) { (.Some(v), _) => v }` binds `v`; its grammar admits
    // `:>` / `=>` / `->` alike), or a malformed one whose binders nothing decides (`match s { (v, _) => 1 }` —
    // fail closed). (It was skipped as "an arrow function's parameter list, S488 Q3". No lambda reaches here: a
    // raw arm text is an arm list, and the one lambda impl#1's split cuts off an arm body as a piece of its own —
    // a single-name `(v) => …`, `.A => (v) => v + 1` splitting as `.A =>` + `(v) => v + 1` — is LOWERED by impl#1
    // as a wildcard arm binding `v` (`parseMatchArm`), read above already. A lambda outside a match is never an
    // arm text, so S488 Q3's parameters stay writable.)
    out.push(piece.slice(0, Math.max(raw.index, lex)));
  }
  return out;
}

/**
 * impl#1's OWN reading of every arm binder of a file (s489-fix-s66-fu3-r6 — the PA's direction for #2368 r5: five
 * rounds of TEXT readings each lost to one more misread, because they guess at what impl#1 parses). Walks AST (the
 * tree impl#1 built for the file — `fixS66` already holds it, so no new parse) and returns `[name, at, what]` for
 * every identifier token impl#1 holds in an arm's pattern / binding text:
 *  - every node carrying an `armArrow` — a statement / value match's `match-arm-inline` and `match-arm-block`, an
 *    error handler's arm (`!{ .E(v) :> … }`, a guarded expression's / `error-effect`'s `arms`), at any depth: nested
 *    matches, attribute values, expression trees — read from its pattern keys (`ARM_PATTERN_KEYS`: `binding`,
 *    `payloadBindings`, `pattern`, `test`, …); an error arm's synthesized `e` (`implicitBinding`) names nothing written;
 *  - an expression `match`'s `rawArms` (impl#1 holds them as text and lowers them with `splitMultiArmString` /
 *    `parseMatchArm`): each arm's pattern text (`rawArmPatternTexts`);
 *  - a markup `<match>`'s arms (`armsRaw`, read by impl#1's `parseMatchArms`): each arm's `payloadBindingsRaw`
 *    (`<Some(v)>`); a parse that throws reads the whole text;
 *  - a `given` rebind head (`given v = s :>`, `given-guard` with `rebind`): its `variables`;
 *  - arms impl#1 holds only as TEXT — never parsed into nodes: a `~{ … }` test group's bodies (`testGroup`: emitted
 *    verbatim by emit-test.ts), an escape-hatch's raw text, a raw arm's own body (a nested match), a template's
 *    `${…}` text, a component body held as text: every identifier from the first `match` / `!{` of the text on (the
 *    arms are not separated from their bodies there; fail closed), plus the text arm reading (`armBinderRuns`) of a
 *    test group's text, fail-closed (`misread`, no regions).
 * The text is impl#1's: where it misparsed a pattern (`.Pair(v, ")(", w)` behind `if (s) /"/.test(s);` is held as
 * `binding="v , )( , w"`), every identifier-shaped token in it reads (`armTextIds`). A refusal is driven by what
 * impl#1 binds, not by a guess at it. Linear in the tree (each node once) and in the held text.
 */
export function astArmBinders(ast) {
  const out = [];
  const seen = new WeakSet();
  const push = (names, at, what) => { for (const name of names) out.push([name, at, what]); };
  const held = (text, at, what) => {
    if (typeof text !== "string") return;
    const m = HELD_ARMS_START.exec(text);
    if (m) push(armTextIds(text.slice(m.index), new Set()), at, what);
    // impl#1's masked match (`__scrml_match_<key>__(s, "<arm text>")` — a match in a lambda / handler body held as
    // a call): its string arguments are the arm text impl#1 unmasks and lowers as `rawArms` — read the same way
    // (`rawArmPatternTexts`); a string that does not decode reads whole (fail closed)
    const mm = MASKED_MATCH.exec(text);
    if (mm) {
      for (const sm of text.slice(mm.index).matchAll(DQ_STRING)) {
        let arms = null;
        try { arms = JSON.parse(sm[0]); } catch { arms = null; }
        if (typeof arms !== "string") { push(armTextIds(sm[0], new Set()), at, what); continue; }
        const ids = new Set();
        for (const p of rawArmPatternTexts(arms)) armTextIds(p, ids);
        push(ids, at, "a match-arm binder (impl#1's masked match — its arm text, read as its lowering splits it)");
        held(arms.replace(/^[\s\S]*?(?::>|=>|-\s*>)/, ""), at, what);
      }
    }
  };
  const visit = (x, at, inExpr) => {
    if (!x || typeof x !== "object" || seen.has(x)) return;
    seen.add(x);
    if (Array.isArray(x)) { for (const y of x) visit(y, at, inExpr); return; }
    const exprHere = inExpr || x.kind === "expr";
    if (!exprHere && typeof x.kind === "string" && typeof x.span?.start === "number") at = x.span.start;
    if (typeof x.armArrow === "string") {
      const ids = new Set();
      for (const k of ARM_PATTERN_KEYS) {
        if (k === "binding" && x.implicitBinding === true) continue;
        for (const s of stringLeaves(x[k])) armTextIds(s, ids);
      }
      push(ids, at, "a match / error-arm binder (impl#1's parse of the arm's pattern)");
    }
    // a statement-form match whose body holds an element impl#1 did NOT read as an arm (a misparsed arm list:
    // `.Pair(v, ")(", w) if w > 0 :> 1` behind a regex holding a quote is held as a CALL `… (v, ")(", w)` and an
    // `if` statement): every name / source text in that element reads (fail closed — which names it binds is
    // exactly what impl#1 did not decide)
    if ((x.kind === "match-expr" || x.kind === "match-stmt") && Array.isArray(x.body)) {
      for (const el of x.body) {
        if (!el || typeof el !== "object" || typeof el.armArrow === "string" || el.kind === "given-guard" || el.kind === "comment") continue;
        const ids = new Set();
        for (const s of sourceTextLeaves(el)) armTextIds(s, ids);
        push(ids, at, "a name in a match body impl#1 did not read as an arm (a misparsed arm list — fail closed)");
      }
    }
    if (x.kind === "given-guard" && x.rebind === true) push(armTextIds(stringLeaves(x.variables).join(" , "), new Set()), at, "a `given` rebind binder (impl#1's parse)");
    if (x.kind === "match-expr" && Array.isArray(x.rawArms)) {
      for (const arm of x.rawArms) {
        if (typeof arm !== "string") continue;
        const ids = new Set();
        for (const p of rawArmPatternTexts(arm)) armTextIds(p, ids);
        push(ids, at, "a match-arm binder (impl#1's raw arm text, read as its lowering splits it)");
        held(arm.replace(/^[\s\S]*?(?::>|=>|-\s*>)/, ""), at, "a binder of a match / handler impl#1 holds as text");
      }
    }
    if (x.kind === "match-block" && typeof x.armsRaw === "string") {
      let arms = null;
      try { arms = parseMatchArms(x.armsRaw).arms; } catch { arms = null; }
      if (!Array.isArray(arms)) push(armTextIds(x.armsRaw, new Set()), at, "a markup match-arm binder (impl#1 could not read the arms — the whole text, fail closed)");
      else for (const a of arms) push(armTextIds(a?.payloadBindingsRaw ?? "", new Set()), at, "a markup match-arm binder (impl#1's parse)");
    }
    if (x.kind === "test" && x.testGroup && typeof x.testGroup === "object") {
      const text = stringLeaves({ ...x.testGroup, name: null }).join("\n");
      held(text, at, "a binder of a match / handler in a `~{ … }` test body (impl#1 holds it as text)");
      for (const [name] of armBinderRuns(text, undefined, { regions: null }, null)) out.push([name, at, "a match / error-arm binder in a `~{ … }` test body (impl#1's held text)"]);
    }
    if (x.kind === "escape-hatch") { held(x.raw, at, "a binder of a match / handler impl#1 holds as text"); held(x.bodyRaw, at, "a binder of a match / handler impl#1 holds as text"); }
    if (x.kind === "lit" && x.litType === "template" && typeof x.raw === "string" && x.raw.includes("${")) held(x.raw, at, "a binder of a match / handler in a template's `${…}` (impl#1 holds it as text)");
    const cbody = componentBodyOf(x);
    if (cbody !== null) held(cbody, at, "a binder of a match / handler in a component body (impl#1 holds it as text)");
    for (const [k, v] of Object.entries(x)) {
      if (k === "span" || !v || typeof v !== "object") continue;
      visit(v, at, exprHere || SKIP_KEYS.has(k));
    }
  };
  visit(ast?.nodes ?? ast, 0, false);
  return out;
}

/** The impl#1 node kinds holding a match's / an error handler's arms (`errorMatchNames`). */
const ARMS_NODE_KINDS = new Set(["match-expr", "match-stmt", "match-block", "guarded-expr", "error-effect"]);
/**
 * Every identifier-shaped name (`armTextIds`) in the SOURCE text of every match / error-handler node of AST
 * (`ARMS_NODE_KINDS`, at any depth — an iterative walk, each node once) — `[name, at]`, `at` the node's start
 * (s490-fix-s66-fu4, #2368 r6 Candidate B: read only for a file impl#1 reports a front-end error for). A node
 * with no usable span reads nothing here (its arms are read by `astArmBinders`). Linear in the tree plus the
 * text of the outermost such nodes: a node inside one already read is not read again.
 */
function errorMatchNames(ast, src) {
  const out = [];
  const seen = new WeakSet();
  const stack = [[ast?.nodes ?? ast, -1]];
  while (stack.length) {
    const [x, readTo] = stack.pop();
    if (!x || typeof x !== "object" || seen.has(x)) continue;
    seen.add(x);
    if (Array.isArray(x)) { for (const y of x) stack.push([y, readTo]); continue; }
    let to = readTo;
    const s = x.span?.start;
    const e = x.span?.end;
    if (ARMS_NODE_KINDS.has(x.kind) && typeof s === "number" && typeof e === "number" && s >= 0 && s < e && e <= src.length && e > readTo) {
      const from = Math.max(s, readTo);
      for (const name of armTextIds(src.slice(from, e), new Set())) out.push([name, s]);
      to = e;
    }
    for (const [k, v] of Object.entries(x)) if (k !== "span" && v && typeof v === "object") stack.push([v, to]);
  }
  return out;
}

/**
 * The start of the OUTERMOST code region holding offset I (s489-fix-s66-fu3-r3), over REGIONS (`[start, end)`
 * pairs, `blankerMisread`'s `why.regions`; null — unknown — : 0; I in none: NONE, default 0). A group of code impl#1
 * holds lies in one region, so its opener is at or after this. Overlapping regions are merged (an earlier start only
 * reads more). Returns a lookup; building it sorts the regions, each lookup is a binary search.
 */
function regionStartLookup(regions, none = 0) {
  if (!regions || regions.length === 0) return () => 0;
  const merged = [];
  for (const [s, e] of [...regions].sort((x, y) => x[0] - y[0])) {
    const last = merged[merged.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else merged.push([s, e]);
  }
  return (i) => {
    let lo = 0, hi = merged.length - 1, at = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (merged[mid][0] <= i) { at = mid; lo = mid + 1; } else hi = mid - 1; }
    return at >= 0 && i < merged[at][1] ? merged[at][0] : none;
  };
}

/** Each `)` of TEXT → the index of the `(` it closes, or -1 (none open). One stack over `(` only, literals ignored. Linear. */
function parenPairs(text) {
  const pairs = new Map();
  const stack = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") stack.push(i);
    else if (text[i] === ")") pairs.set(i, stack.length > 0 ? stack.pop() : -1);
  }
  return pairs;
}

/**
 * Which of the guard STARTS (offsets in TEXT right after an arm guard's `if`) reach an ARM ARROW (`:>` / `=>` /
 * `->`, `armArrowAt`) at their own bracket depth before a `;` or the closer of the bracket around them
 * (s489-fix-s66-fu3, #2356 r0: `.Some(v) if v > 0 :>`, `.Some(v) if ok(v) && v > g(1) =>` — a guard's own
 * groups / calls / lambdas nest deeper, so their arrows and `;`s do not count). A JS `if` statement after a
 * call (`g(v)\nif (c) { … }`) reaches none unless an arrow follows at its depth before a `;` (an over-read
 * refuses more). Fail closed over literals: read TWICE — over the raw text (a bracket or `;` in a literal or
 * comment can stop it early) and over `blankCodeText`'s reading (literals / comments blanked; a misread can
 * blank code) — a start reached in EITHER reading is reached; a capped or length-changing blanked reading reaches
 * every start. s489-fix-s66-fu3-r2 (r1 MED-2): `misread` (`blankerMisread` — the blanked reading is wrong
 * somewhere in the file's code: an unclosed `/*` in markup text, `<p>a /* b</p>`, blanks the rest of the file)
 * reaches every start — fail closed for the whole file. `bl`: a memoized `blankedReading` getter of TEXT (the
 * caller's). Linear: one pass per reading, each start queued once and settled once.
 */
function guardsReachingArrow(text, starts, bl = null, misread = false, lineLit = null) {
  const reached = new Set();
  if (starts.length === 0) return reached;
  const sorted = [...new Set(starts)].sort((a, b) => a - b);
  const pass = (t) => {
    let q = 0;
    const frames = [[]]; // per open bracket: the starts waiting at that depth
    for (let i = 0; i < t.length; i++) {
      while (q < sorted.length && sorted[q] <= i) frames[frames.length - 1].push(sorted[q++]);
      const c = t[i];
      if (c === "(" || c === "[" || c === "{") frames.push([]);
      else if (c === ")" || c === "]" || c === "}") { if (frames.length > 1) frames.pop(); else frames[0] = []; }
      else if (c === ";") frames[frames.length - 1] = [];
      else if (armArrowAt(t, i)) { for (const s of frames[frames.length - 1]) reached.add(s); frames[frames.length - 1] = []; }
    }
  };
  if (misread) { for (const s of sorted) reached.add(s); return reached; }
  pass(text);
  const { t: blanked, ok } = bl ? bl() : blankedReading(text);
  if (!ok) { for (const s of sorted) reached.add(s); return reached; }
  pass(blanked);
  // s489-fix-s66-fu3-r1 MED-2 (restored at r3, a union with `misread`): a start whose own `if` / `|` the blanked
  // reading blanked is reached too, unless a LINE-LOCAL literal holds it (`lineLiteralMask`)
  let lit = null;
  for (const s of sorted) {
    if (blanked[s - 1] === text[s - 1]) continue;
    lit ??= lineLit ? lineLit() : lineLiteralMask(text);
    if (!lit[s - 1]) reached.add(s);
  }
  return reached;
}

/**
 * The names a `given` REBIND head binds in TEXT (#2356 r1 LOW-4): `given v = s :> { … }`, `given v = s { … }`
 * (§66.7.5 / §42) — a run right after a `given` word (not a member / cell: `o.given`, `@given`), past whitespace
 * / comments (`skip`), itself followed by a single `=` (`ASSIGN_OP` with no compound prefix: not `==` / `=>`).
 * SPEC §6.1.3 lists `given` binders with loop / arm binders as E-NAME-COLLIDES-STATE. Literals ignored (a
 * string holding `given v = 1` reads too — an over-read refuses more). Returns `[name, index]` pairs. Linear:
 * one skip per `given` word.
 */
function givenRebindRuns(text, skip = spaceCommentSkipper(text)) {
  const out = [];
  const isMember = memberReader(text);
  const RUN_AT = /[\p{ID_Continue}$‌‍]+/uy;
  const EQ_AT = /\s*=(?![=>])/y;
  for (const m of text.matchAll(ID_RUN)) {
    if (m[0] !== "given" || text[m.index - 1] === "@" || isMember(m.index)) continue;
    const j = skip(m.index + 5);
    RUN_AT.lastIndex = j;
    const r = RUN_AT.exec(text);
    if (!r) continue;
    EQ_AT.lastIndex = skip(j + r[0].length);
    if (EQ_AT.test(text)) out.push([r[0], j]);
  }
  return out;
}

/**
 * `sepThenDecl` over the depth-0 code of a blanked reading `t`: every character inside a `(…)` / `[…]` /
 * `{…}` is read as a space (the bracket itself kept). A `}` / `)` / `]` with no opener in `t` (the text
 * of a statement impl#1 cut mid-block ends in its block's `}`) is a depth-0 character — the depth stays 0.
 */
function topLevelSepThenDecl(t) {
  let depth = 0;
  let top = "";
  for (const c of t) {
    if (c === "(" || c === "[" || c === "{") { top += depth === 0 ? c : " "; depth++; continue; }
    if (c === ")" || c === "]" || c === "}") { if (depth > 0) depth--; top += depth === 0 ? c : " "; continue; }
    top += depth === 0 ? c : " ";
  }
  return sepThenDecl(top);
}

/**
 * `textLocalBinders` over one blanked reading `t`: its declarators' names, `catch` parameters and the
 * names of `function` / `fn` declarations (`fns` — every one in a text-held body is nested in that body:
 * S488 Q3, a nested function named like a cell is E-NAME-COLLIDES-STATE; a named function EXPRESSION
 * `function v() {}` is read the same — over-read, so it only refuses more).
 */
function declTextBinders(t, names, catches, fns = []) {
  for (const m of t.matchAll(TEXT_FN_KW)) fns.push(m[1]);
  // a declarator pattern's span, its names read once at the end (`spanPatternNames`, #2325 r3 review MED-1)
  let match = null;
  const spans = [];
  for (const m of t.matchAll(TEXT_DECL_KW)) {
    let i = m.index + m[0].length;
    for (;;) {
      if (t[i] === "{" || t[i] === "[") {
        match ??= bracketMatches(t);
        spans.push([i, match[i]]);
        i = match[i];
      } else {
        const id = /^[A-Za-z_$][\w$]*/.exec(t.slice(i));
        if (!id) break;
        names.push(id[0]);
        i += id[0].length;
      }
      // the initializer, to the next declarator (a depth-0 `,`) or the statement's end
      let depth = 0;
      let next = -1;
      for (; i < t.length; i++) {
        const c = t[i];
        if (c === "(" || c === "[" || c === "{") depth++;
        else if (c === ")" || c === "]" || c === "}") { if (depth === 0) break; depth--; }
        else if (depth === 0 && (c === ";" || c === "\n")) break;
        else if (depth === 0 && c === ",") { next = i + 1; break; }
      }
      if (next < 0) break;
      i = next;
      while (/\s/.test(t[i] ?? "")) i++;
    }
  }
  spanPatternNames(t, spans, names);
  for (const m of t.matchAll(TEXT_CATCH_KW)) {
    const open = m.index + m[0].length - 1;
    const head = t.slice(open + 1, closeBracketAt(t, open) - 1).trim();
    // a pattern (`catch ({ v })`), else the leading name (`catch (v)`, `catch (v: Error)`)
    if (head[0] === "{" || head[0] === "[") patternTextNames(head.slice(0, closeBracketAt(head, 0)), catches);
    else { const id = /^[A-Za-z_$][\w$]*/.exec(head); if (id) catches.push(id[0]); }
  }
  return { names, catches, fns };
}

/** The cell an lvalue ExprNode is rooted at (`@x`, `@x.a`, `@x[0]`), or null. */
function lvalueRoot(e) {
  let cur = e;
  while (cur && (cur.kind === "member" || cur.kind === "index")) cur = cur.object;
  if (cur && cur.kind === "ident" && typeof cur.name === "string" && cur.name.startsWith("@")) return cur.name.slice(1);
  return null;
}

/**
 * Enum variants by enum name, from every `type X:enum = { … }` in the given ASTs. When `payloads`
 * is given it receives, per enum, the variants declared WITH a payload (`Serving(angle: int)`).
 */
function collectEnums(asts, payloads = null) {
  const enums = new Map();
  for (const ast of asts) {
    walkAst(ast, (n) => {
      if (n.kind !== "type-decl" || n.typeKind !== "enum" || typeof n.raw !== "string") return;
      const body = n.raw.replace(/^\s*\{/, "").replace(/\}\s*$/, "");
      const variants = [];
      let depth = 0;
      let cur = "";
      for (const ch of body) {
        if (ch === "(" || ch === "{" || ch === "[") depth++;
        if (ch === ")" || ch === "}" || ch === "]") depth--;
        if ((ch === "," || ch === "\n") && depth === 0) { variants.push(cur); cur = ""; continue; }
        cur += ch;
      }
      variants.push(cur);
      const names = variants.map((v) => (v.trim().match(/^[A-Za-z_$][\w$]*/) ?? [null])[0]).filter(Boolean);
      enums.set(n.name, new Set(names));
      if (payloads) {
        payloads.set(n.name, new Set(variants.filter((v) => /^\s*[A-Za-z_$][\w$]*\s*\(/.test(v)).map((v) => v.trim().match(/^[A-Za-z_$][\w$]*/)[0])));
      }
    });
  }
  return enums;
}

/**
 * impl#1's front-end reading of a file (splitBlocks + buildAST), memoized per (path, source): the
 * AST and the error codes the block splitter / AST builder raised. null when the front end throws
 * or builds no AST — impl#1 cannot read the file.
 */
const FRONT_END_MEMO = new Map();

/**
 * Is the file an application entry — a top-level `<program>` in impl#1's parsed tree? (A
 * `<program` in a comment decides nothing.) When the front end cannot read the file, a textual
 * `<program` makes it an entry, so it is judged by its own compile (the conservative side).
 */
export function hasProgramRoot(filePath, source) {
  const ast = frontEndMemo(filePath, source)?.ast;
  if (!ast) return /<program\b/.test(source);
  return (Array.isArray(ast.nodes) ? ast.nodes : []).some((n) => n && n.kind === "markup" && n.tag === "program");
}

/**
 * The token-split arrows in one of impl#1's token streams (s490-fix-s66-fu4-r2): a PUNCT `-` token whose next
 * token — past COMMENT tokens (a superset of `matchArrowGlyphAt`'s adjacent pair: a comment token between reads too)
 * — is a PUNCT `>`, two tokens apart in the source (`- >`, `-\n>`, `- /* c *\/ >`, `-#>`): their `[start, start]`
 * offsets pushed onto OUT (flat). A `->` written adjacent is no split arrow (every reading sees it).
 */
function streamSplitArrows(toks, out) {
  if (!Array.isArray(toks)) return toks;
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k];
    if (!t || t.kind !== "PUNCT" || t.text !== "-") continue;
    let m = k + 1;
    while (m < toks.length && toks[m] && toks[m].kind === "COMMENT") m++;
    const u = toks[m];
    if (u && u.kind === "PUNCT" && u.text === ">" && typeof t.span?.start === "number" && typeof u.span?.start === "number" && u.span.start > t.span.start + 1) out.push(t.span.start, u.span.start);
  }
  return toks;
}

/**
 * The split arrows impl#1's OWN tokenizer read in SOURCE (s490-fix-s66-fu4-r2): every `[i, j]` recorded from the
 * token streams its AST builder made (`streamSplitArrows`), kept when SOURCE holds the `-` at `i` and the `>` at
 * `j` (a stream re-tokenized from rewritten text may carry offsets of its own), one per `-`, flat and ascending.
 */
function placedSplitArrows(raw, source) {
  const byI = new Map();
  for (let k = 0; k < raw.length; k += 2) {
    const i = raw[k];
    const j = raw[k + 1];
    if (i < 0 || j >= source.length || source[i] !== "-" || source[j] !== ">" || byI.has(i)) continue;
    byI.set(i, j);
  }
  const out = [];
  for (const i of [...byI.keys()].sort((x, y) => x - y)) out.push(i, byI.get(i));
  return out;
}

/**
 * Put impl#1's default tokenizers back in `buildAST`'s module (a `{}` override set installs each default and the
 * build's end restores them). Exported for the §38w(18) pin.
 */
export function restoreBuildAstTokenizers() {
  try {
    captureTrailingContentWarnings(() => buildAST(splitBlocks("restore.scrml", ""), {}));
  } catch { /* an empty build does not throw; if it did, there is nothing more to restore with */ }
}

function frontEndMemo(filePath, source) {
  const key = `${filePath}\u0000${source}`;
  if (FRONT_END_MEMO.has(key)) return FRONT_END_MEMO.get(key);
  let r = null;
  // s490-fix-s66-fu4-r2: the token-split arrows of every logic / error-handler token stream impl#1's AST builder
  // makes (its tokenizers wrapped through `buildAST`'s overrides — the same streams `matchArrowGlyphAt` reads)
  let sink = [];
  const rec = {
    tokenizeLogic: (...args) => streamSplitArrows(tokenizeLogic(...args), sink ?? []),
    tokenizeError: (...args) => streamSplitArrows(tokenizeError(...args), sink ?? []),
  };
  try {
    r = captureTrailingContentWarnings(() => {
      const bs = splitBlocks(filePath, source);
      const built = buildAST(bs, rec);
      if (!built || !built.ast) return null;
      const errorCodes = [...(bs.errors ?? []), ...(built.errors ?? [])]
        .filter((e) => e && typeof e.code === "string" && e.code.startsWith("E-") && e.severity !== "warning" && e.severity !== "info")
        .map((e) => e.code);
      return { ast: built.ast, errorCodes, splitArrows: placedSplitArrows(sink, source) };
    }).result;
  } catch {
    r = null;
    // #2411 r2 NIT-1: impl#1's `buildAST` restores its default tokenizers only when the build RETURNS, so a
    // throwing build left the recording wrapper installed (inert once `sink` is null, but installed for every
    // later build in the process). An empty build given `{}` installs the defaults and restores them.
    restoreBuildAstTokenizers();
  } finally {
    sink = null;
  }
  if (FRONT_END_MEMO.size > 4000) FRONT_END_MEMO.clear();
  FRONT_END_MEMO.set(key, r);
  return r;
}
/**
 * The token-split arrows impl#1's own tokenizer read in a file (`frontEndMemo`'s `splitArrows`: flat `[i, j]`,
 * ascending), or null when its front end cannot read the file. Exported for the §38w pins.
 */
export function impl1SplitArrows(filePath, source) {
  return frontEndMemo(filePath, source)?.splitArrows ?? null;
}

/** The AST impl#1 builds for a project file, or null when it cannot read it. */
function parseAstMemo(filePath, source) {
  return frontEndMemo(filePath, source)?.ast ?? null;
}

function parseAst(filePath, source) {
  // The front end's "statement boundary" console warnings are about the INPUT; a fix run reports
  // through its own blockers, so they are captured here rather than printed.
  return captureTrailingContentWarnings(() => {
    const bs = splitBlocks(filePath, source);
    return buildAST(bs).ast;
  }).result;
}

/** Codes that describe the program SHAPE itself (what the structural rules exist to change). */
const SHAPE_LINT_CODES = new Set(["W-PROGRAM-001", "W-PROGRAM-REDUNDANT-LOGIC", "W-PROGRAM-SPA-INFERRED"]);

/**
 * impl#1's full compile of a source (write:false, in a scratch copy of its project — the shared
 * builder, fix-verify-shared.js `writeScratchProject`: aux files and every database they name in
 * their relative layout): the sorted multiset of diagnostic codes, shape lints excluded, and
 * `errs` — the sorted distinct error-severity codes (the compiler's own fatal predicate). null when
 * the compiler throws.
 */
function compiledReading(filePath, source, auxSources) {
  const dir = mkdtempSync(join(tmpdir(), "scrml-fix-verify-"));
  try {
    const { target } = writeScratchProject(dir, filePath, source, auxSources);
    // The verify compile is internal: its terminal output (Note(PA) lines, stage notices) is about
    // a scratch copy, so it is silenced for the duration and restored in `finally`.
    const saved = { log: console.log, warn: console.warn, error: console.error, out: process.stdout.write, err: process.stderr.write };
    let r;
    try {
      console.log = console.warn = console.error = () => {};
      process.stdout.write = process.stderr.write = () => true;
      r = captureTrailingContentWarnings(() => compileScrml({ inputFiles: [target], write: false, outputDir: join(dir, "out"), log: () => {} })).result;
    } finally {
      console.log = saved.log; console.warn = saved.warn; console.error = saved.error;
      process.stdout.write = saved.out; process.stderr.write = saved.err;
    }
    const codes = [...(r.errors ?? []), ...(r.warnings ?? [])].map((d) => d?.code).filter((c) => typeof c === "string" && !SHAPE_LINT_CODES.has(c)).sort();
    // s490-fix-s66-grants-r5: every JS artifact of the compile (the program that runs — hostRebindSiteJs reads it),
    // labelled by the source it came from relative to the scratch project (outputJsArtifacts)
    const { js, unread } = compileJsArtifacts(r, dir);
    return { codes, errs: errorSeverityCodes(r), js, unread };
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * s492-fix-s66-grants-r8 NIT: the output keys of impl#1's per-file output record (`CgFileOutput`, codegen/index.ts, plus
 * nothing api.js adds), CLOSED: each is a JS artifact (`"js"` — a string, or a Map of strings for `workerBundles`) or
 * text that holds no program code the browser or the server runs from this record (`"text"`: the source path, the page
 * HTML — impl#1 wires every handler from `clientJs` — the CSS, the source maps). A key not listed here, or a JS key whose
 * value is neither a string, absent, nor a Map of strings, is UNREAD: compiledReading reports it in `unread` and every
 * reader of the JS refuses (fail closed). A unit test (§38x (38)) fails when `CgFileOutput` gains a key this list lacks.
 * These are the PER-FILE records only; the compile result's own keys (top-level chunks, …) are RESULT_KEY_CLASSES (r9).
 */
export const OUTPUT_KEY_CLASSES = Object.freeze({
  serverJs: "js", clientJs: "js", libraryJs: "js", toolJs: "js", testJs: "js", machineTestJs: "js", workerBundles: "js",
  sourceFile: "text", html: "text", css: "text", clientJsMap: "text", serverJsMap: "text",
});

/**
 * Every JS artifact of a compile's `outputs` (Map: source path → output record): `{ js: [{ label, code, key }], unread }`.
 * `key` is the output key the artifact came from (`serverJs`, `clientJs`, `workerBundles`, …) — the structured field a
 * reader classifies by (r7 LOW-3); `label` (the source path relative to `dir`, the key, a worker's name) is for messages
 * only — a file path may spell `(serverJs`. `unread`: `"<path> (<key>)"` for each key OUTPUT_KEY_CLASSES does not
 * classify, or a JS key holding a value of no known shape (r8 NIT — fail closed).
 */
export function outputJsArtifacts(outputs, dir = "") {
  const js = [];
  const unread = [];
  for (const [fp, out] of outputs ?? []) {
    const rel = dir ? relative(dir, String(fp)) : String(fp);
    for (const [k, v] of Object.entries(out ?? {})) {
      const cls = Object.hasOwn(OUTPUT_KEY_CLASSES, k) ? OUTPUT_KEY_CLASSES[k] : null;
      if (cls === "text") continue;
      if (cls === null) { unread.push(`${rel} (${k})`); continue; }
      if (v === null || v === undefined) continue;
      if (typeof v === "string") { js.push({ label: `${rel} (${k})`, code: v, key: k }); continue; }
      if (v instanceof Map && [...v.values()].every((x) => typeof x === "string")) {
        for (const [name, x] of v) js.push({ label: `${rel} (${k}) ${name}`, code: x, key: k });
        continue;
      }
      unread.push(`${rel} (${k})`);
    }
  }
  return { js, unread };
}

/**
 * s492-fix-s66-grants-r9 (the r8 review's NIT-1): the keys of impl#1's compile RESULT (`compileScrml`'s return, api.js),
 * CLOSED like OUTPUT_KEY_CLASSES — r8 called its reading closed but read only `outputs`, and with `<program mcp>` (which
 * turns on `emitPerRoute`) program code also ships in the top-level per-route chunks. Each key is:
 *   `outputs`        the per-file records (outputJsArtifacts);
 *   `chunks`         per-route chunk descriptors — each one's `payloadJs` is CLIENT JS (program code: cell setup, mounts,
 *                    server-fn fetch stubs);
 *   `runtimeSource`  the shared runtime — NOT read: `assembleRuntime` joins impl#1's fixed runtime chunks by name (the
 *                    tree-shake picks which, never their text), so it holds no program text; a program function it calls
 *                    it reaches through a value the program's own (read) artifacts hand it;
 *   `chunksBootJs`   the chunk activation script — NOT read, for the same reason: `buildChunksBootJs` (emit-html.ts) is a
 *                    fixed template whose only program-derived part is DATA (`window._SCRML_CHUNKS = <manifest JSON>` —
 *                    route → role → chunk URL); it calls no program function, and the chunk it injects is read (`chunks`).
 *                    §38x (39) pins it: two programs' boot scripts differ only in that JSON. (Read as program JS it would
 *                    refuse every `<program mcp>` tape for the runtime's own `window._SCRML_CHUNKS =` write — a host
 *                    rebind the program does not make.);
 *   `meta`           everything else: diagnostics, paths, flags, JSON projections (batch plan, manifests, graphs, token
 *                    set), the result's own helper functions — no JS that runs.
 * An unlisted key is UNREAD (fail closed, as for an output key): a compile whose result gains one refuses every tape.
 */
const RESULT_META_KEYS = ["errors", "warnings", "lintDiagnostics", "fileCount", "artifactsWritten", "outputDir", "durationMs", "runtimeFilename", "chunksBootFilename", "hashedAssets", "serverModules", "sqliteDatabases", "dbAuthoritative", "clientAssets", "gatheredFiles", "clientHelperSources", "batchPlan", "batchPlanJson", "reachabilityRecord", "reachabilityRecordJson", "engineGraphJson", "blockAnalyses", "tokenSetJson", "authGraph", "chunksManifest", "chunksManifestJson", "mcpAutoActivated", "mcpMode", "mcpEmitPerRouteAutoFlipped", "redact", "redactSource"];
export const RESULT_KEY_CLASSES = Object.freeze({
  outputs: "outputs", chunks: "chunks", chunksBootJs: "runtime", runtimeSource: "runtime",
  ...Object.fromEntries(RESULT_META_KEYS.map((k) => [k, "meta"])),
});

/**
 * Every JS artifact of a compile RESULT `r` (RESULT_KEY_CLASSES): the per-file outputs' (outputJsArtifacts) and each
 * chunk's `payloadJs` (key `chunks`, client-side) — `{ js, unread }`. A key the classes lack, or `chunks` of no known
 * shape (not a Map; a chunk without a string `payloadJs`), is UNREAD.
 */
export function compileJsArtifacts(r, dir = "") {
  const { js, unread } = outputJsArtifacts(r?.outputs, dir);
  for (const [k, v] of Object.entries(r ?? {})) {
    const cls = Object.hasOwn(RESULT_KEY_CLASSES, k) ? RESULT_KEY_CLASSES[k] : null;
    if (cls === null) { unread.push(`(compile result ${k})`); continue; }
    if (cls !== "chunks" || v === null || v === undefined) continue;
    if (!(v instanceof Map)) { unread.push(`(compile result ${k})`); continue; }
    for (const [ck, c] of v) {
      if (c && typeof c.payloadJs === "string") js.push({ label: `(chunks) ${c.filename ?? ck}`, code: c.payloadJs, key: k });
      else unread.push(`(compile result ${k}) ${ck}`);
    }
  }
  return { js, unread };
}

/** The codes alone (compiledReading), or null. */
function compiledCodes(filePath, source, auxSources) {
  return compiledReading(filePath, source, auxSources)?.codes ?? null;
}

/** An aux key as an absolute path: absolute keys stay, relative ones resolve against the file's dir. */
function absKey(filePath, key) {
  return isAbsolute(key) ? resolve(key) : resolve(dirname(resolve(filePath)), key);
}

/** The deepest directory containing every given absolute path. */
function commonDir(paths) {
  let parts = dirname(paths[0]).split(sep);
  for (const p of paths.slice(1)) {
    const q = dirname(p).split(sep);
    let i = 0;
    while (i < parts.length && i < q.length && parts[i] === q[i]) i++;
    parts = parts.slice(0, i);
  }
  return parts.join(sep) || sep;
}

/**
 * A file's module edges AS IMPL#1 READS THEM (S239 re-review r4 — the root fix): impl#1's front end
 * builds the file's AST, and impl#1's own module resolver (`buildImportGraph`, the MOD stage's graph
 * builder) resolves its import declarations. No text scanner decides what a file imports.
 *
 *   ok          impl#1 read the file: the front end built an AST and raised no `E-` code. A file it
 *               cannot read may hide an import — the caller treats it as unextracted.
 *   edges       absolute paths of every import / re-export target impl#1's `resolveModulePathNative`
 *               resolves to an existing file — relative, `vendor:` (→ `<importer>/../vendor/…`), any
 *               other shape. The caller requires each edge to be a project file.
 *   stdlib      `scrml:` targets inside impl#1's bundled stdlib (STDLIB_DIR) — the ONLY targets that
 *               are not project files (S239 re-review r5: classification by exclusion of the one
 *               known non-project destination, not by an allow-list of project prefixes).
 *   unresolved  reasons impl#1 could not resolve an import: an `E-IMPORT-*` from the graph builder
 *               (E-IMPORT-006 missing file, E-IMPORT-005 bare specifier, host-import errors), an
 *               import declaration with no readable source, or a specifier the resolver throws on /
 *               leaves unresolved / resolves to a missing file. Any → the caller treats every cell as
 *               possibly written by a file it cannot see.
 * Every `import-decl` node anywhere in the tree counts, not only the hoisted list impl#1 resolves —
 * one more edge only adds writes.
 * @returns {{ ok: boolean, edges: string[], unresolved: string[] }}
 */
/**
 * The directory impl#1 resolves `scrml:` specifiers into (its bundled stdlib) — read from impl#1's
 * own resolver, not restated: `scrml:<m>` → `<STDLIB_ROOT>/<m>.scrml` when no `<m>/index.scrml`.
 */
const STDLIB_DIR = dirname(resolveModulePathNative("scrml:__scrml_fix_probe__", resolve("/")));
/**
 * Is `p` inside directory `dir` (or equal to it)? Outside means the relative path's FIRST SEGMENT
 * is `..` (or it is absolute — another drive/root); a directory literally named `..foo` is inside.
 */
export function isInside(dir, p) {
  const r = relative(resolve(dir), resolve(p));
  if (r === "") return true;
  if (isAbsolute(r)) return false;
  const first = r.split(/[\\/]/)[0];
  return first !== "..";
}

export function moduleEdges(filePath, source) {
  const fe = frontEndMemo(filePath, source);
  if (!fe) return { ok: false, edges: [], unresolved: ["impl#1's front end could not read the file"] };
  const unresolved = fe.errorCodes.map((c) => `front end ${c}`);
  const edges = [];
  const stdlib = []; // `scrml:` targets in impl#1's bundled stdlib (not project files)
  const ast = fe.ast;
  let graph;
  try {
    const built = buildImportGraph([{ filePath, ast }]);
    graph = built.graph;
    for (const e of built.errors ?? []) if (e && typeof e.code === "string" && e.code.startsWith("E-IMPORT")) unresolved.push(e.code);
  } catch (e) {
    return { ok: false, edges: [], unresolved: [`impl#1's module resolver threw: ${String(e?.message ?? e).split("\n")[0]}`] };
  }
  // Classification by construction (S239 re-review r5): the ONLY specifier that is not a project
  // file is one impl#1 itself resolves into its BUNDLED stdlib (`scrml:` → STDLIB_ROOT, a directory
  // of the compiler, never of the project). Every other specifier — relative, `vendor:`, any other
  // prefix, a bare name — goes through impl#1's `resolveModulePathNative`: an absolute path to an
  // existing file is an edge (the caller then requires it to be a project file); anything else
  // (throws, missing file, an unresolved specifier returned as-is) is UNRESOLVED → every cell `let`.
  const addSpec = (s) => {
    if (typeof s !== "string" || s.length === 0) { unresolved.push("an import with no readable source"); return; }
    let target;
    try {
      target = resolveModulePathNative(s, filePath);
    } catch (e) {
      unresolved.push(`impl#1 could not resolve ${s}: ${String(e?.message ?? e).split("\n")[0]}`);
      return;
    }
    // The resolver hands back a specifier it does not know as-is (not an absolute path).
    if (typeof target !== "string" || !isAbsolute(target)) { unresolved.push(`unresolved import ${s}`); return; }
    // The bundled stdlib is outside the project — unless the importer is itself a stdlib file (the
    // stdlib IS the project being fixed), in which case it is an edge like any other. A stdlib
    // module that does not exist is unresolved, not silently skipped.
    if (isStdlibImport(s) && isInside(STDLIB_DIR, target) && !isInside(STDLIB_DIR, resolve(filePath))) {
      if (existsSync(target)) stdlib.push(target); else unresolved.push(`unresolved import ${s}`);
      return;
    }
    // Every other absolute target is an edge. Whether it is a PROJECT file that exists is the
    // caller's check (fixS66: in the project set, else every cell `let`; the CLI's project walk
    // follows only existing `.scrml` files) — the project may be in memory (auxSources).
    edges.push(target);
  };
  // impl#1's resolved graph entry (imports it could resolve; E-IMPORT-006 ones are in `unresolved`).
  const entry = graph?.get(filePath);
  for (const imp of entry?.imports ?? []) addSpec(imp.source);
  // The hoisted import list, every `import-decl` in the tree, and every re-export source.
  const decls = new Set(Array.isArray(ast.imports) ? ast.imports : []);
  walkAst(ast, (n) => { if (n.kind === "import-decl") decls.add(n); });
  for (const d of decls) addSpec(d.source);
  const exportDecls = new Set(Array.isArray(ast.exports) ? ast.exports : []);
  walkAst(ast, (n) => { if (n.kind === "export-decl") exportDecls.add(n); });
  for (const ex of exportDecls) {
    if (!ex) continue;
    if (ex.reExportSource !== undefined && ex.reExportSource !== null) addSpec(ex.reExportSource);
    else if (ex.isReExportAll) unresolved.push("a re-export with no readable source");
    // An export declaration impl#1 built but could not read (`export type {…} from x`,
    // `export * from someVar`): what it re-exports is unknown — fail closed.
    else if (!ex.exportedName && !ex.exportKind) unresolved.push("an export declaration impl#1 could not read");
  }
  return { ok: fe.errorCodes.length === 0, edges: [...new Set(edges)], unresolved, stdlib: [...new Set(stdlib)] };
}

/**
 * impl#1's front-end reading of a source: its top-level `<program>` count, the diagnostic codes
 * the block splitter + AST builder raise (shape lints excluded), and `decls` — how it reads each legacy
 * declaration (name, `const`, shape, the token-joined initializer, the annotation), sorted. null when
 * the front end throws.
 * `decls` (S487 item 1): an unwrap can change what impl#1 reads a legacy declaration AS without a new
 * front-end code — `<total> = ${ @names.length }` inside `${}` has the initializer `@names.length`; at a
 * program body top impl#1 reads it with NO initializer. A structural rewrite must leave every legacy
 * declaration read the same. The initializer TEXT (`init`) is in the key on its own account, not only
 * via `parsed`: `<x> = @a <b>x</b>` inside `${}` reads `@a < b > x < / b >`, at a program body top
 * `@a` followed by a `<b>` element — parsed both times, same annotation (S239 #2254 NIT-1, pinned §28).
 */
function frontEndReading(filePath, source) {
  try {
    return captureTrailingContentWarnings(() => {
      const bs = splitBlocks(filePath, source);
      const built = buildAST(bs);
      const nodes = Array.isArray(built.ast?.nodes) ? built.ast.nodes : [];
      const codes = new Set();
      for (const e of [...(bs.errors ?? []), ...(built.errors ?? [])]) if (e && typeof e.code === "string" && !SHAPE_LINT_CODES.has(e.code)) codes.add(e.code);
      const decls = [];
      walkAst(built.ast, (n) => {
        if (n.kind !== "state-decl" || !n.structuralForm) return;
        decls.push([n.name, n.isConst === true, n.shape ?? "", typeof n.init === "string" ? n.init : "", n.initExpr ? "parsed" : "unparsed", n.typeAnnotation ?? ""].map(String).join("\u0001"));
      });
      return { programs: nodes.filter((n) => n.kind === "markup" && n.tag === "program").length, codes, decls: decls.sort().join("\u0000") };
    }).result;
  } catch {
    return null;
  }
}

/**
 * Replace every comment (`//` to end of line, `/* … *\/`, `<!-- … -->`) with an inert placeholder,
 * strings skipped. `restore` puts the comments back.
 */
function maskComments(src) {
  const saved = [];
  let out = "";
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === "`") { const j = skipString(src, i); out += src.slice(i, j); i = j; continue; }
    let end = -1;
    if (ch === "/" && src[i + 1] === "/" && src[i - 1] !== ":") { end = src.indexOf("\n", i); if (end === -1) end = src.length; }
    else if (ch === "/" && src[i + 1] === "*") { end = src.indexOf("*/", i + 2); end = end === -1 ? src.length : end + 2; }
    else if (src.startsWith("<!--", i)) { end = src.indexOf("-->", i + 4); end = end === -1 ? src.length : end + 3; }
    if (end !== -1) { saved.push(src.slice(i, end)); out += `\u0001${saved.length - 1}\u0001`; i = end; continue; }
    out += ch;
    i++;
  }
  return { text: out, restore: (t) => t.replace(/\u0001(\d+)\u0001/g, (_, n) => saved[Number(n)]) };
}

/**
 * A legacy declaration statement (line-leading), for the after-the-fact safety net. Between the
 * opener's `>` and its `:` / `=` it reads any whitespace — line breaks included — and comments
 * (group 3): `<x server>\n: int = 5` and `<x server>/* c *\/: int = 5` surface no declaration in
 * impl#1 (S487 fix-translator3 item 3), so a same-line-only scan left them unreported. Each comment
 * is read whole — a `//` one to its line's end, a block one to its FIRST `*\/` — so no backtracking
 * finds an `=` inside one (`<p>// x ${@b = 2.5}</p>` is not a declaration).
 */
const LEGACY_DECL_LINE = /^[ \t]*(?:export[ \t]+)?(const[ \t]+)?<([A-Za-z_][\w]*)(?:[ \t][^<>\n]*)?>((?:\s|\/\*(?:(?!\*\/)[\s\S])*\*\/|\/\/[^\n]*(?=\n|$))*)(?::[^=\n]*)?=(?![=>])/gm;
// ---------------------------------------------------------------------------
// The write set — read from impl#1's tree (S239 re-review r4, the root fix)
//
// Every write to a cell is a WRITE EVENT found in impl#1's AST of a file:
//   { name, w: "assign", op, value }   `@x = v` / `@x += v` … (value: an ExprNode, or null if unknown)
//   { name, w: "incdec" }              `@x++` / `@x--`
//   { name, w: "reset" }               `reset(@x)` (back to its initializer)
//   { name, w: "unknown" }             any write whose value cannot be judged (field / index write,
//                                      mutating method, destructuring target, other bind:, ref=, `@set`,
//                                      `delete`, a `for (… of …)` target) — or ANY mention of the cell
//                                      in text impl#1 keeps raw that impl#1's parsers cannot read
//   { name, w: "float" }               `bind:valueAsNumber`, or `bind:value` on a `type="number"|"range"`
//                                      element, on the whole cell: impl#1 writes the user's text as a JS
//                                      number — any number (any other `bind:value` writes a string: unknown)
//   { name, w: "div" }                 a READ as an operand of `/` (not a write; rules `int` out)
// Each event carries `span` — the source extent of the innermost AST node (not ExprNode) it was found
// in — so a lexical write site can be checked against the tree (see intWriteVerdict).
//
// BY CONSTRUCTION there is no list of "where expressions live": the walk visits EVERY object in the
// AST, classifies every ExprNode by its kind wherever it hangs, and sends EVERY string that mentions
// `@name` — whatever node and key holds it — through impl#1's own parsers:
//   1. parseStatements (impl#1's acorn-based ScrmlParser, `@x` identifiers) → the ESTree is classified;
//   2. else parseExprToNode (impl#1's scrml expression parser) read in full → the ExprNode is
//      classified the same way (its own strings recurse; the string itself again → unknown);
//   3. else, markup text (a component body, an `<each>` body, …) → impl#1's markup re-parser
//      (component-expander `parseComponentBody`); a parse error or a `@name` the re-parsed nodes
//      no longer mention → `unknown`;
//   4. else every `@name` in the string is an `unknown` write (per occurrence, regardless of how
//      many other writes the cell has).
// A duplicate (a raw string impl#1 ALSO parsed into a node) only yields the same event twice.
// ---------------------------------------------------------------------------

/** ExprNode kinds (types/ast.ts ExprNode) — never an event's span owner (their spans are relative). */
const EXPR_KINDS = new Set([
  "ident", "lit", "array", "object", "spread", "unary", "binary", "assign", "ternary", "member", "index",
  "call", "new", "lambda", "cast", "match-expr", "map-lit", "sql-ref", "input-state-ref", "escape-hatch",
  "markup-value", "reset-expr", "update", "prop", "shorthand",
]);
const AT_NAME = /@([A-Za-z_$][\w$]*)/g;
const mentionsIn = (s) => [...s.matchAll(AT_NAME)].map((m) => m[1]);
/** Every `@name` mentioned in any string inside an object graph. */
function deepMentions(obj, out = new Set(), seen = new WeakSet()) {
  if (typeof obj === "string") { for (const n of mentionsIn(obj)) out.add(n); return out; }
  if (!obj || typeof obj !== "object" || seen.has(obj)) return out;
  seen.add(obj);
  for (const [k, v] of Object.entries(obj)) if (k !== "span") deepMentions(v, out, seen);
  return out;
}

/** Root `@name` of an ESTree lvalue chain (`@x`, `@x.a`, `@x[i]`), or null. */
function esRoot(n) {
  let cur = n;
  while (cur && (cur.type === "MemberExpression" || cur.type === "ChainExpression")) cur = cur.type === "ChainExpression" ? cur.expression : cur.object;
  return cur && cur.type === "Identifier" && typeof cur.name === "string" && cur.name.startsWith("@") ? cur.name.slice(1) : null;
}
/** Every `@name` identifier in an ESTree subtree. */
function esMentions(n, out = new Set()) {
  if (!n || typeof n !== "object") return out;
  if (Array.isArray(n)) { for (const x of n) esMentions(x, out); return out; }
  if (n.type === "Identifier" && typeof n.name === "string" && n.name.startsWith("@")) out.add(n.name.slice(1));
  if (n.type === "Literal" && typeof n.value === "string") for (const m of mentionsIn(n.value)) out.add(m);
  for (const [k, v] of Object.entries(n)) if (k !== "loc" && k !== "range" && v && typeof v === "object") esMentions(v, out);
  return out;
}

/** Write events in an ESTree (impl#1's parseStatements output). */
function esEvents(root, filePath) {
  const ev = [];
  const unknown = (names) => { for (const n of names) if (n) ev.push({ name: n, w: "unknown" }); };
  const visit = (n) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { for (const x of n) visit(x); return; }
    switch (n.type) {
      case "AssignmentExpression":
        if (n.left?.type === "Identifier" && n.left.name?.startsWith("@")) {
          let value = null;
          try { value = esTreeToExprNode(n.right, filePath, 0); } catch { value = null; }
          ev.push({ name: n.left.name.slice(1), w: "assign", op: n.operator, value });
        } else if (n.left?.type === "MemberExpression") unknown([esRoot(n.left)]);
        else unknown(esMentions(n.left)); // destructuring pattern: every cell named in it
        break;
      case "UpdateExpression":
        if (n.argument?.type === "Identifier" && n.argument.name?.startsWith("@")) ev.push({ name: n.argument.name.slice(1), w: "incdec" });
        else unknown([esRoot(n.argument)]);
        break;
      case "UnaryExpression":
        if (n.operator === "delete") unknown([esRoot(n.argument)]);
        break;
      case "CallExpression": {
        const c = n.callee?.type === "ChainExpression" ? n.callee.expression : n.callee;
        if (c?.type === "MemberExpression") {
          const pure = !c.computed && c.property?.type === "Identifier" && PURE_METHODS.has(c.property.name);
          if (!pure) unknown([esRoot(c.object)]);
        } else if (c?.type === "Identifier" && c.name === "reset") {
          const a = n.arguments?.[0];
          if (a?.type === "Identifier" && a.name?.startsWith("@") && n.arguments.length === 1) ev.push({ name: a.name.slice(1), w: "reset" });
          else unknown(esMentions(n.arguments));
        } else if (c?.type === "Identifier" && c.name === "@set") {
          unknown(esMentions(n.arguments));
          for (const a of n.arguments ?? []) if (a?.type === "Identifier") unknown([a.name.replace(/^@/, "")]);
        }
        break;
      }
      case "ForOfStatement":
      case "ForInStatement":
        unknown(esMentions(n.left));
        break;
      case "BinaryExpression":
        if (n.operator === "/") for (const o of [n.left, n.right]) if (o?.type === "Identifier" && o.name?.startsWith("@")) ev.push({ name: o.name.slice(1), w: "div" });
        break;
      default:
        break;
    }
    for (const [k, v] of Object.entries(n)) if (k !== "loc" && k !== "range" && v && typeof v === "object") visit(v);
  };
  visit(root);
  return ev;
}

/**
 * impl#1's `isNumericInput` (emit-bindings.ts, `bind:value`): the `.value` of the FIRST `type`
 * attribute whose value has a truthy `.value` is `number` or `range` — whatever the tag.
 */
function isNumericInput(mk) {
  const t = (mk.attributes ?? mk.attrs ?? []).find((x) => x && x.name === "type" && x.value?.value)?.value?.value ?? "";
  return t === "number" || t === "range";
}

/**
 * The top-level markup nodes of a re-parsed component-definition body: the element every call site's
 * attributes are merged onto (component-expander.ts). Over-approximated — every top-level element of
 * the body, not only the one the expander picks (`expandComponentNode`: "The primary (first) root node
 * receives the full treatment") — which only refuses more. impl#1's TAB captures one markup expression
 * per definition today, so a re-parsed body has one root; the multi-root case is pinned by a test
 * (S487 NIT-2) so a body that does carry several roots never turns one into a float write.
 */
const MERGED_ROOTS = new WeakSet();

/** Write events of one AST node (AST statement or ExprNode), structurally. */
function nodeEvents(n, push) {
  const unknown = (names) => { for (const x of names) if (x) push({ name: x, w: "unknown" }); };
  // impl#1's own reading (dependency-graph.ts): a non-structural state-decl that is not the folded
  // `const @x` derived form is a WRITE (`@x = v` in a function body / handler / logic block).
  if (n.kind === "state-decl" && n.name && (n._isReactiveAssign || (n.structuralForm === false && n.shape !== "derived"))) {
    push(n.initExpr ? { name: n.name, w: "assign", op: "=", value: n.initExpr } : { name: n.name, w: "unknown" });
  }
  if ((n.kind === "reactive-array-mutation" || n.kind === "reactive-nested-assign") && n.target) unknown([String(n.target).replace(/^@/, "")]);
  // `@set(…)`: the target is named in the raw args — every word there counts (over-approximation).
  if (n.kind === "reactive-explicit-set") unknown([...deepMentions(n), ...(typeof n.args === "string" ? n.args.match(/[A-Za-z_$][\w$]*/g) ?? [] : [])]);
  // `bind:attr=…` writes every cell its value names; so does `ref=…` (the element, at mount).
  if (n.kind === "markup" && Array.isArray(n.attrs)) {
    for (const a of n.attrs) {
      if (!a || typeof a.name !== "string" || !(a.name.startsWith("bind:") || a.name === "ref")) continue;
      // A whole-cell write impl#1 coerces with `Number(event.target.value)` (emit-bindings.ts): the
      // user's text as any number — the ruling's number-only "float write". That is `bind:valueAsNumber`,
      // and `bind:value` ONLY where impl#1's `isNumericInput` holds: the element's first `type=` with a
      // literal value is exactly `number` / `range` (any tag; case-sensitive; a dynamic `type=@t` is not
      // one). Every other `bind:value` on an untyped cell writes `event.target.value` — a STRING — so it
      // stays a write of unknown kind → unclear → refused (S239 #2233 r2 HIGH-1).
      // A component definition's ROOT element is not what impl#1 writes from: the component expander
      // merges each call site's attributes onto it, the caller's winning (component-expander.ts — "all
      // other caller attrs override def attrs"), so a call site's `type="text"` turns the definition's
      // `type="number"` into a string write. Its `type` is not known here → the write is of unknown
      // kind (S239 #2233 r2 NIT-1). The same holds at a component's CALL SITE (a capitalized tag): its
      // `type` meets the definition root's there, and a declared prop `value` / `type` is consumed as the
      // component's input instead of reaching the element — not judged here either.
      const whole = a.value && a.value.kind === "variable-ref" && typeof a.value.name === "string" && /^@[A-Za-z_$][\w$]*$/.test(a.value.name);
      const mergedType = MERGED_ROOTS.has(n) || /^[A-Z]/.test(n.tag ?? "");
      if (whole && !mergedType && (a.name === "bind:valueAsNumber" || (a.name === "bind:value" && isNumericInput(n)))) { push({ name: a.value.name.slice(1), w: "float" }); continue; }
      unknown(deepMentions(a.value));
      if (a.value && typeof a.value.name === "string") unknown([a.value.name.replace(/^@/, "").split(/[.[]/)[0]]);
    }
  }
  if (n.kind === "assign") {
    const t = n.target ?? n.left;
    if (t && t.kind === "ident" && typeof t.name === "string" && t.name.startsWith("@")) push({ name: t.name.slice(1), w: "assign", op: n.op, value: n.value ?? null });
    else { const r = lvalueRoot(t); if (r) unknown([r]); else unknown(deepMentions(t)); }
  }
  if ((n.kind === "unary" || n.kind === "update") && (n.op === "++" || n.op === "--")) {
    const a = n.argument;
    if (a && a.kind === "ident" && typeof a.name === "string" && a.name.startsWith("@")) push({ name: a.name.slice(1), w: "incdec" });
    else { const r = lvalueRoot(a); if (r) unknown([r]); else unknown(deepMentions(a)); }
  }
  if (n.kind === "unary" && n.op === "delete") { const r = lvalueRoot(n.argument); unknown(r ? [r] : deepMentions(n.argument)); }
  if (n.kind === "reset-expr") {
    const t = n.target;
    if (t && t.kind === "ident" && typeof t.name === "string" && t.name.startsWith("@")) push({ name: t.name.slice(1), w: "reset" });
    else { const r = lvalueRoot(t); unknown(r ? [r] : deepMentions(t)); }
  }
  if (n.kind === "call" && n.callee && n.callee.kind === "member" && !PURE_METHODS.has(n.callee.property)) {
    const r = lvalueRoot(n.callee.object);
    if (r) unknown([r]);
  }
  if (n.kind === "call" && n.callee && n.callee.kind === "ident" && n.callee.name === "@set") unknown(deepMentions(n.args));
  if (n.kind === "binary" && n.op === "/") {
    for (const o of [n.left, n.right]) if (o && o.kind === "ident" && typeof o.name === "string" && o.name.startsWith("@")) push({ name: o.name.slice(1), w: "div" });
  }
}

/** `@x is …` — one cell's §42 test, which impl#1 keeps as raw text (group 1: the cell). */
const IS_TEST_TEXT = /^\(?\s*@([A-Za-z_$][\w$]*)\s+is\s+(?:not\s+)?[\w$.]+\s*\)?$/;

/** Events of a raw string impl#1 holds, through impl#1's parsers (see the section header). */
function rawTextEvents(str, filePath, stack) {
  const names = [...new Set(mentionsIn(str))];
  if (names.length === 0) return [];
  if (stack.has(str)) return names.map((name) => ({ name, w: "unknown" }));
  // 1. statements (also any single expression)
  try {
    const r = parseStatements(str);
    if (r && r.ast && !r.error) {
      // a dropped mention (S239 re-review r5): a `@name` of the text that the parsed statements no
      // longer name — e.g. inside a `?{…}` impl#1 substitutes with a placeholder — is `unknown`.
      const seen = esMentions(r.ast);
      return [...names.filter((nm) => !seen.has(nm)).map((name) => ({ name, w: "unknown" })), ...esEvents(r.ast, filePath)];
    }
  } catch { /* not statements */ }
  // 2. one scrml expression, read in full
  try {
    const e = captureTrailingContentWarnings(() => parseExprToNode(str, filePath, 0)).result;
    if (e && typeof e === "object" && e.kind !== "escape-hatch" && !hasLostTrailingContent(e)) {
      const seen = deepMentions(e);
      const out = names.filter((nm) => !seen.has(nm)).map((name) => ({ name, w: "unknown" })); // a dropped mention
      stack.add(str);
      try { walkEvents(e, filePath, (ev) => out.push(ev), null, stack); } finally { stack.delete(str); }
      return out;
    }
  } catch { /* not an expression */ }
  // 3. a markup fragment (an `<each>` body, a match arm …): impl#1's markup re-parser (the one the
  //    component expander uses) — parse errors / dropped mentions fall closed inside componentEvents.
  if (str.trimStart().startsWith("<")) {
    stack.add(str);
    try { return componentEvents(str, "Fragment", filePath, stack); } finally { stack.delete(str); }
  }
  // `@x is …` (§42 presence / variant / value test — impl#1 keeps `is` as raw text): a test of one
  // cell, no write (the use walk reads the same text the same way, escapeUses)
  if (IS_TEST_TEXT.test(str)) return [];
  // 4. unreadable: every mention is a write of unknown kind (`unread`: no parser read the text — see
  //    walkEvents for the one case a parsed sibling accounts for it)
  return names.map((name) => ({ name, w: "unknown", unread: true }));
}

/**
 * The markup body of a component definition, as impl#1's component expander reads it: a
 * `component-def` node's `raw`, or — for `export const Name = <markup>` — the export-decl `raw` past
 * its `export const Name =` prefix (component-expander.ts, cross-file path (b)). null otherwise.
 */
function componentBodyOf(n) {
  if (typeof n.raw !== "string") return null;
  let body = null;
  if (n.kind === "component-def" && typeof n.name === "string") body = n.raw;
  else if (n.kind === "export-decl" && n.exportKind === "const" && typeof n.exportedName === "string") {
    const prefix = `export const ${n.exportedName} =`;
    const idx = n.raw.indexOf(prefix);
    if (idx !== -1) body = n.raw.slice(idx + prefix.length).trimStart();
  }
  return body !== null && body.trimStart().startsWith("<") ? body : null;
}

/**
 * Events of a component body, re-parsed with impl#1's OWN component-body parser
 * (component-expander.ts `parseComponentBody` — what the expander instantiates). A parse error, or
 * a `@name` of the body that the re-parsed nodes no longer mention (dropped text), → `unknown`.
 */
function componentEvents(body, name, filePath, stack, merged = false) {
  const unknownAll = () => [...new Set(mentionsIn(body))].map((nm) => ({ name: nm, w: "unknown" }));
  let r;
  try {
    r = captureTrailingContentWarnings(() => parseComponentBody(body, name, filePath)).result;
  } catch {
    return unknownAll();
  }
  if (!r || !Array.isArray(r.nodes) || (r.errors ?? []).length > 0) return unknownAll();
  // a component definition's body: its root takes each call site's attributes (MERGED_ROOTS)
  if (merged) for (const n of r.nodes) if (n && n.kind === "markup") MERGED_ROOTS.add(n);
  const seen = new Set();
  for (const n of r.nodes) deepMentions(n, seen);
  const out = [...new Set(mentionsIn(body))].filter((nm) => !seen.has(nm)).map((nm) => ({ name: nm, w: "unknown" }));
  walkEvents(r.nodes, filePath, (ev) => out.push(ev), null, stack, true);
  return out;
}

/**
 * Walk every object under `root`; push every event with its owner span. `fixed`: keep `ownerSpan`
 * for the whole subtree (a re-parsed body's own spans are relative to the body, not the file).
 */
function walkEvents(root, filePath, push, ownerSpan, stack, fixed = false, real = null) {
  const seen = new WeakSet();
  const fnAt = real !== null ? functionDeclsAt(root) : null;
  const complete = new Map(); // raw text → does impl#1's statement parser read every `@name` occurrence of it?
  const rawComplete = (s) => {
    if (!complete.has(s)) {
      let ok = false;
      try { const r = parseStatements(s); ok = !!(r && r.ast && !r.error) && unheldNames(s, [r.ast]).length === 0; } catch { ok = false; }
      complete.set(s, ok);
    }
    return complete.get(s);
  };
  /**
   * `real` (writeEventSites) — which of a node's readings of one text report its writes (s490-fix-s66-grants-r2
   * 1(b)). impl#1 holds a text both raw and parsed (readingsOf / textReadingsOf); the write backstop
   * (unmatchedWriteEvent) needs each write ONCE with its own classified write, and the rest of its readings only as
   * re-readings (`reread`: a classified write each meets, not one of its own). One reading is PRIMARY only where it is
   * proven complete — it holds every `@name` occurrence of the text (readingCounts): the first parsed reading that
   * does (an attribute's `handlerBlock` before its `exprNode` — the reading impl#1 compiles), else the raw text
   * itself when impl#1's statement parser reads all of it (a `when` body's `bodyRaw` beside its one-statement
   * `bodyExpr`); every other reading of that text is then a re-reading. Where NO reading is proven complete, every
   * reading's events stand on their own (summed — a write one reading drops and another reads is not hidden behind
   * an equal event of the first). An escape hatch's `bodyRaw` is a piece of its `raw` (a re-reading when the raw
   * parses in full). Returns { str: string keys re-read, obj: object keys re-read }.
   */
  const families = (n) => {
    const str = new Set();
    const obj = new Set();
    for (const [k, v] of Object.entries(n)) {
      if (typeof v !== "string" || !v.includes("@") || k === "span") continue;
      if (n.kind === "escape-hatch" && k === "bodyRaw") { if (typeof n.raw === "string" && rawComplete(n.raw)) str.add(k); continue; }
      const readers = textReadingsOf(n, k, fnAt);
      const keys = (r) => Object.keys(n).filter((rk) => n[rk] === r);
      const order = [...readers].sort((a, b) => (keys(b).includes("handlerBlock") ? 1 : 0) - (keys(a).includes("handlerBlock") ? 1 : 0));
      const primary = order.find((r) => unheldNames(v, [r]).length === 0);
      if (primary) {
        str.add(k);
        for (const r of readers) if (r !== primary) for (const rk of keys(r)) obj.add(rk);
      } else if (readers.length > 0 && rawComplete(v)) {
        for (const r of readers) for (const rk of keys(r)) obj.add(rk);
      }
    }
    return { str, obj };
  };
  // `rr` (with `real`): the subtree is a second parsed reading of a text another reading reports too — an
  // attribute's `exprNode` beside its `handlerBlock` (tapeUseEvents reads the handler block, as impl#1 compiles it)
  const visit = (n, owner, rr = false) => {
    if (!n || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const x of n) visit(x, owner, rr); return; }
    const put = rr ? (ev) => push({ ...ev, reread: true }) : push;
    const isNode = typeof n.kind === "string";
    // A `comment` node is text impl#1's block splitter classified as a comment: no stage reads it
    // as code and emit-html drops it. Its `@name`s are prose (the tree says so — not a text masker).
    if (isNode && n.kind === "comment") return;
    let own = owner;
    if (!fixed && isNode && !EXPR_KINDS.has(n.kind) && n.span && typeof n.span.start === "number" && typeof n.span.end === "number") {
      // `real` (the file's text): a node owns its events only where its span is a real extent of the file inside its
      // owner's (a re-parsed handler's statements carry spans relative to their text) — writeEventSites
      if (real === null || (n.span.start <= n.span.end && n.span.end <= real.length && (!owner || (n.span.start >= owner.start && n.span.end <= owner.end)))) own = { start: n.span.start, end: n.span.end };
    }
    // A QUOTED attribute value is data (§5 — "a string literal emitted as data … not scrml source";
    // a quoted event handler is E-ATTR-QUOTED-HANDLER): it writes nothing. Holding `${…}` it is a live
    // template (§5.5.3) whose interpolations ARE code — each read with impl#1's parsers (S239 #2233
    // HIGH-1). A lexical write site in its text stays uncovered (intWriteVerdict → unknown).
    if (isNode && n.kind === "string-literal" && typeof n.value === "string") {
      if (!n.value.includes("${")) return;
      for (const seg of sliceTemplateText(n.value, { bare: true }).segments) {
        if (seg.kind === "expr" && seg.text.includes("@")) for (const ev of rawTextEvents(seg.text, filePath, stack)) put({ ...ev, span: own });
      }
      return;
    }
    if (isNode) nodeEvents(n, (ev) => put({ ...ev, span: own }));
    const fam = real !== null ? families(n) : null;
    // A component definition's markup body is read with impl#1's component-body parser (with `real`: a re-reading
    // where the definition's parsed `defChildren` hold the whole body — families).
    const body = isNode ? componentBodyOf(n) : null;
    const bodyPut = fam && fam.str.has("raw") ? (ev) => push({ ...ev, reread: true }) : put;
    if (body !== null) for (const ev of componentEvents(body, n.name ?? n.exportedName, filePath, stack, true)) bodyPut({ ...ev, span: own });
    // A `?{…}` query's text is SQL; each `${…}` in it is a bound parameter — an expression, read with
    // impl#1's parsers (impl#1 binds it; the SQL text around it is not scrml code) — S239 #2233 LOW-2.
    const sqlQuery = isNode && n.kind === "sql" && typeof n.query === "string";
    if (sqlQuery) {
      for (const seg of sliceTemplateText(n.query, { bare: true }).segments) {
        if (seg.kind === "expr" && seg.text.includes("@")) for (const ev of rawTextEvents(seg.text, filePath, stack)) put({ ...ev, span: own });
      }
    }
    // An expression-position `!{ … }` (`<operand>.__scrml_guard__("!{ … }")`): its arms are held as a
    // string literal; read them with impl#1's ONE reader of such arms (guard-arm-bodies.ts) — an arm
    // it cannot parse comes back as an escape hatch over its text (→ unknown, fail closed).
    const guarded = isNode && n.kind === "call" && guardCallArmsRaw(n) !== null;
    if (guarded) walkEvents(exprGuardArmBodies(n), filePath, put, own, stack, true);
    // A raw string impl#1's parsers cannot read at all yields `unknown` for each `@name` in it — except
    // a name ONE READING of that same text holds as code at every occurrence (an `@x` identifier, a
    // write node's target; heldAsCode): impl#1 parsed that reading from the raw text (an attribute's
    // `raw` → its `exprNode` / `handlerBlock`; `condition` → `condExpr` …; readingsOf), and its events
    // are the writes (S239 #2233 r1). A body child (an `if` consequent, an engine's `bodyChildren` …)
    // is not a reading of a sibling raw string and never excuses it (r2 LOW-1). A lexical write site
    // the readings do not cover stays unknown (intWriteVerdict).
    for (const [k, v] of Object.entries(n)) {
      if (k === "span" || (body !== null && k === "raw") || (sqlQuery && k === "query") || (guarded && k === "args")) continue;
      if (typeof v === "string") {
        if (!v.includes("@")) continue;
        // `real`: an event of a raw text one of whose readings is proven complete (families) is a re-reading of a
        // write that reading reports too — marked, so the backstop does not count one write twice (unmatchedWriteEvent)
        const reread = rr || (fam !== null && fam.str.has(k));
        for (const ev of rawTextEvents(v, filePath, stack)) {
          if (ev.unread && isNode && heldAsCode(readingsOf(n, k), v, ev.name)) continue;
          const { unread, ...e } = ev;
          push(reread ? { ...e, span: own, reread: true } : { ...e, span: own });
        }
      }
      else if (v && typeof v === "object") visit(v, own, rr || (fam !== null && fam.obj.has(k)));
    }
  };
  visit(root, ownerSpan);
}

/**
 * The cells an object graph of impl#1 nodes holds AS CODE: an `@name` identifier (ExprNode `ident`,
 * ESTree `Identifier`), a write node's target (`@x = v` → a state-decl named `x`; a reactive mutation's
 * target) — and the same inside an expression-position `!{}` guard's arms (read with impl#1's arm
 * reader). Text in strings is NOT code here (contrast deepMentions).
 */
function codeMentions(obj) {
  const out = new Map();
  const add = (nm) => out.set(nm, (out.get(nm) ?? 0) + 1);
  const seen = new WeakSet();
  const visit = (n) => {
    if (!n || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const x of n) visit(x); return; }
    if ((n.kind === "ident" || n.type === "Identifier") && typeof n.name === "string" && n.name.startsWith("@")) add(n.name.slice(1));
    if (n.kind === "state-decl" && typeof n.name === "string") add(n.name);
    if ((n.kind === "reactive-array-mutation" || n.kind === "reactive-nested-assign") && typeof n.target === "string") add(n.target.replace(/^@/, ""));
    if (n.kind === "call" && guardCallArmsRaw(n) !== null) visit(exprGuardArmBodies(n));
    for (const [k, v] of Object.entries(n)) if (k !== "span" && v && typeof v === "object") visit(v);
  };
  visit(obj);
  return out;
}

/**
 * The `@name` occurrences a parsed reading HOLDS, per name (s490-fix-s66-grants-r2): as code (codeMentions — an
 * identifier, a write node's target, a guard arm's), and in a text the walks read themselves (a literal's `raw` —
 * its text, a template's interpolations; an escape hatch's `raw`, which they parse; an ESTree literal / template
 * piece; a markup text / string-literal / comment / `?{}` query). Another node's raw string inside the reading is
 * NOT counted — it is a text of its own (a copy of a reading counted here, or a text no reading holds). A raw text
 * whose every occurrence of a name one reading holds is read in full, for that name, by that reading.
 */
function readingCounts(obj) {
  const out = codeMentions(obj);
  const add = (s) => { for (const nm of mentionsIn(String(s ?? ""))) out.set(nm, (out.get(nm) ?? 0) + 1); };
  const seen = new WeakSet();
  const visit = (n) => {
    if (!n || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const x of n) visit(x); return; }
    if (n.kind === "lit" || n.kind === "escape-hatch") add(n.raw);
    else if (n.kind === "text" || n.kind === "string-literal" || n.kind === "comment") add(n.value);
    else if (n.kind === "sql") add(n.query);
    else if (n.type === "Literal" && typeof n.value === "string") add(n.raw ?? n.value);
    else if (n.type === "TemplateElement") add(n.value?.raw);
    for (const [k, v] of Object.entries(n)) if (k !== "span" && v && typeof v === "object") visit(v);
  };
  visit(obj);
  return out;
}

/** The names of a raw text some occurrence of which no reading in `readings` holds (readingCounts; the max over readings). */
function unheldNames(text, readings) {
  const want = new Map();
  for (const nm of mentionsIn(String(text ?? ""))) want.set(nm, (want.get(nm) ?? 0) + 1);
  if (want.size === 0) return [];
  const counts = readings.map(readingCounts);
  return [...want].filter(([nm, k]) => !counts.some((c) => (c.get(nm) ?? 0) >= k)).map(([nm]) => nm);
}

/**
 * impl#1's raw-string → parsed-reading pairs: the node keys holding a parse of THAT raw string (and
 * nothing else). From ast-builder.js — its own pairing `BODY_TOP_TRAIL_STRING_FIELD` (`expr` →
 * `exprNode`, `condition` → `condExpr`, `iterable` → `iterExpr`, `init` → `initExpr`, `value` →
 * `valueExpr`), a C-style `for` head's `cStyleParts` (its three clauses, together one reading of
 * `iterable`), `header` → `headerExpr` (match), `args` → `argsExpr` (fail), `result` → `resultExpr`
 * (match arm), `default` → `defaultExpr` (destructuring), `valueInit` → `valueInitExpr`, an attribute
 * value's `raw` → `exprNode` / `handlerBlock` (two alternative readings), and an exported function's
 * synthesized `function-decl` `raw` (its whole source) → `body` (re-parsed from it). A key not listed
 * has no reading: body children (`consequent`, `bodyChildren`, `armBodyChildren`, `attrs` …) never are.
 */
const READINGS_OF = {
  expr: ["exprNode"], condition: ["condExpr"], iterable: ["iterExpr", "cStyleParts"], init: ["initExpr"], value: ["valueExpr"],
  header: ["headerExpr"], args: ["argsExpr"], result: ["resultExpr"], default: ["defaultExpr"], valueInit: ["valueInitExpr"],
  raw: ["exprNode", "handlerBlock"],
};
const KIND_READINGS_OF = { "function-decl": { raw: ["body"] } };
function readingsOf(n, key) {
  const keys = KIND_READINGS_OF[n.kind]?.[key] ?? READINGS_OF[key] ?? [];
  return keys.map((rk) => n[rk]).filter((c) => c && typeof c === "object");
}

/** impl#1's `when` body nodes: `when … changes { }` (when-effect), `when message …` (when-message, when-worker-<event>). */
const WHEN_BODY_KINDS = /^when-(?:effect|message|worker-[\w-]+)$/;

/**
 * Every raw text impl#1 holds on a node, paired with the parsed readings of it (s490-fix-s66-grants-r2 1(a) — the
 * enumeration, measured over every `.scrml` in the repo: each node kind / key whose string holds an `@name`).
 * READINGS_OF / KIND_READINGS_OF (a parse of the same text), and: a `when` body (`bodyRaw` → `bodyExpr`, its FIRST
 * statement only — the use walk reads `bodyRaw` itself); a guard arm's `handler` → `handlerExpr`; a mutation's
 * `args` → `argExprs`; a `variable-ref`'s `name` → `exprNode`; a component definition's `raw` → `defChildren`; an
 * `<each>` / `<match>` / engine body (`bodyRaw` / `armsRaw` / `rulesRaw`) → its parsed children; an engine's
 * derived text → `derivedExprNode`; an `if=` on each / match / engine (`ifRaw`) → `ifCond`; a markup shorthand /
 * re-parsed arm body → `children`; an exported function's `export-decl` `raw` → the `function-decl` impl#1
 * synthesizes beside it from the same text (`fnAt`: start:end|raw → that node). A text with no pair here — an
 * engine's `openerEffect`, a channel watch arm's `bodyRaw`, a match block's `onExprRaw`, an `html-fragment`'s
 * `content`, a refinement type's text, any kind impl#1 adds later — has no reading: a mention there is one no walk
 * reads (the use walk refuses it; the write backstop counts its events on their own).
 */
const TEXT_READINGS_EXTRA = {
  "*": { handler: ["handlerExpr"], args: ["argExprs", "argsExpr"], name: ["exprNode"] },
  "component-def": { raw: ["defChildren"] },
  "each-block": { bodyRaw: ["bodyChildren", "templateChildren"], ifRaw: ["ifCond"] },
  "match-block": { armsRaw: ["armBodyChildren"], ifRaw: ["ifCond"] },
  "engine-decl": { rulesRaw: ["bodyChildren"], derivedExprText: ["derivedExprNode"], ifRaw: ["ifCond"] },
  markup: { shorthandBodyRaw: ["children"], _reparseEachArmBodyRaw: ["children"] },
};
function textReadingsOf(n, key, fnAt) {
  const out = readingsOf(n, key);
  const extra = WHEN_BODY_KINDS.test(n.kind ?? "") && key === "bodyRaw" ? ["bodyExpr"] : (TEXT_READINGS_EXTRA[n.kind]?.[key] ?? TEXT_READINGS_EXTRA["*"][key] ?? []);
  for (const rk of extra) if (n[rk] && typeof n[rk] === "object" && !out.includes(n[rk])) out.push(n[rk]);
  if (n.kind === "export-decl" && key === "raw" && n.span && fnAt) {
    const f = fnAt.get(`${n.span.start}:${n.span.end}|${n.raw}`);
    if (f) out.push(f);
  }
  return out;
}

/** function-decl nodes of a tree by `start:end|raw` (an exported function's synthesized twin of its `export-decl`). */
function functionDeclsAt(root) {
  const out = new Map();
  const seen = new WeakSet();
  const visit = (n) => {
    if (!n || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const x of n) visit(x); return; }
    if (n.kind === "function-decl" && n.span && typeof n.raw === "string") out.set(`${n.span.start}:${n.span.end}|${n.raw}`, n);
    for (const [k, v] of Object.entries(n)) if (k !== "span" && v && typeof v === "object") visit(v);
  };
  visit(root);
  return out;
}

/**
 * Does ONE reading of an unreadable raw text (readingsOf) hold every occurrence of `@name` the text
 * has? (Each reading is a whole parse of the same text, so the counts are not summed across readings:
 * a reading that dropped an occurrence — `@i = @b @f = @b / 2` read as `@i = @b` — does not account
 * for the `@b` it dropped.)
 */
function heldAsCode(readings, raw, name) {
  const want = mentionsIn(raw).filter((m) => m === name).length;
  return readings.some((c) => (codeMentions(c).get(name) ?? 0) >= want);
}

const EVENTS_MEMO = new WeakMap();
/** Every write event in impl#1's AST of one file (memoized per AST object). */
export function writeEvents(ast, filePath = "input.scrml") {
  if (!ast || typeof ast !== "object") return [];
  if (EVENTS_MEMO.has(ast)) return EVENTS_MEMO.get(ast);
  const out = [];
  walkEvents(ast, filePath, (ev) => out.push(ev), null, new Set());
  EVENTS_MEMO.set(ast, out);
  return out;
}

const EVENT_SITES_MEMO = new WeakMap();
/**
 * writeEvents with each event owned by the innermost node whose span is a REAL extent of the file inside its
 * owner's (as tapeUseEvents owns its mentions) — the same events, placed where the written-sequence backstop
 * (unmatchedWriteEvent) can meet them with the rule's own classified writes.
 */
export function writeEventSites(ast, filePath, source) {
  if (!ast || typeof ast !== "object") return [];
  const memo = EVENT_SITES_MEMO.get(ast);
  if (memo && memo.source === source) return memo.out;
  const out = [];
  walkEvents(ast, filePath, (ev) => out.push(ev), null, new Set(), false, String(source ?? ""));
  EVENT_SITES_MEMO.set(ast, { source, out });
  return out;
}

/** Cells impl#1's AST shows as (possibly) written anywhere in the file. */
export function astWrites(ast, filePath) {
  return new Set(writeEvents(ast, filePath).filter((e) => e.w !== "div").map((e) => e.name));
}

/**
 * Lexical write classification of every `@name` occurrence: the offsets of the occurrences it
 * cannot prove a read. `isSequence` makes any bare use (a possible alias) a write. Comments are
 * NOT stripped — a mention in a comment counting as a write only yields `let`.
 * A TEXT check: it is used ONLY as an additional reason to fail closed (the LOCK path's union; the
 * `int` path's coverage check), never to clear a write the tree shows.
 */
export function lexicalWriteSites(src, name, isSequence) {
  const hits = [];
  const re = new RegExp(`@${name.replace(/\$/g, "\\$")}(?![\\w$])`, "g");
  occ: for (const m of src.matchAll(re)) {
    const at = m.index;
    if (at > 0 && (isIdChar(src[at - 1]) || src[at - 1] === ".")) continue;
    const hit = () => hits.push(at);
    const before = src.slice(Math.max(0, at - 80), at);
    if (/(\+\+|--)\s*$/.test(before)) { hit(); continue; }
    if (/\bbind:[\w-]+\s*=\s*(\$?\{\s*)?$/.test(before)) { hit(); continue; }
    if (/\bref\s*=\s*(\$?\{\s*)?$/.test(before)) { hit(); continue; }
    if (/\breset\s*\(\s*$/.test(before)) { hit(); continue; }
    if (/\bdelete\s+$/.test(before)) { hit(); continue; }
    // walk the member / index / call chain
    let j = at + m[0].length;
    let chainLen = 0;
    let lastWasLength = false;
    let lastWasPureCall = false;
    for (;;) {
      if (src[j] === "?" && src[j + 1] === ".") j++;
      if (src[j] === "." && isIdStart(src[j + 1])) {
        let k = j + 1;
        while (isIdChar(src[k])) k++;
        const prop = src.slice(j + 1, k);
        j = k;
        chainLen++;
        lastWasLength = prop === "length";
        lastWasPureCall = false;
        if (src[j] === "(") {
          if (!PURE_METHODS.has(prop)) { hit(); continue occ; }
          j = skipBalanced(src, j);
          lastWasPureCall = true;
          lastWasLength = false;
        }
        continue;
      }
      if (src[j] === "[") { j = skipBalanced(src, j); chainLen++; lastWasLength = false; lastWasPureCall = false; continue; }
      break;
    }
    let k = j;
    while (src[k] === " " || src[k] === "\t") k++;
    const rest = src.slice(k, k + 4);
    if (/^(\+\+|--)/.test(rest)) { hit(); continue; }
    if (/^(\*\*=|>>>=|<<=|>>=|&&=|\|\|=|\?\?=|[+\-*/%&|^]=)/.test(rest)) { hit(); continue; }
    if (rest[0] === "=" && rest[1] !== "=" && rest[1] !== ">") { hit(); continue; }
    if (isSequence) {
      if (chainLen > 0 && (lastWasLength || lastWasPureCall)) continue;
      if (chainLen === 0) {
        if (/\bin\s*=\s*$/.test(before) || /\bof\s+$/.test(before) || /\.\.\.\s*$/.test(before)) continue;
        if (/\$\{\s*$/.test(before) && /^\s*\}/.test(src.slice(j, j + 3))) continue;
      }
      hit(); // a bare use or element access of a sequence may alias it
    }
  }
  return hits;
}

/** Does the lexical scan find any occurrence of `@name` it cannot prove a read? */
export function lexicalWritten(src, name, isSequence) {
  return lexicalWriteSites(src, name, isSequence).length > 0;
}

/**
 * Cells a lifecycle construct requires to be writable: every `@x` named in `deps=[…]`,
 * `reset-on=[…]` or `when … changes` (§6.7.4 / §6.8.4 — each rejects a non-writable cell,
 * E-LIFECYCLE-007 / E-RESET-ON-NOT-WRITABLE). Over the raw text,
 * comments included (a false hit only yields `let`).
 */
export function lifecycleNamedCells(src) {
  const out = new Set();
  for (const m of src.matchAll(/\b(?:deps|reset-on)\s*=\s*(\[[^\]]*\]|\$?\{[^}]*\}|@[\w$]+)/g)) {
    for (const r of m[1].matchAll(/@([A-Za-z_$][\w$]*)/g)) out.add(r[1]);
  }
  // `when @a, @b changes { … }` — the keyword spelling of an effect's dependency list (§6.7.4).
  for (const m of src.matchAll(/\bwhen\s+([^{}\n]*?)\s+changes\b/g)) {
    for (const r of m[1].matchAll(/@([A-Za-z_$][\w$]*)/g)) out.add(r[1]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Per-cell resolution (S239 re-review r3, HIGH 2): which DECLARATION a `@name` in a given file
// refers to — that file's own declaration, else the declaration its `import { name }` names
// (transitively). Never a regex, never keyed on the name across the project. Unresolvable → null.
// ---------------------------------------------------------------------------

/** A legacy cell declaration node (not the `@x = v` write impl#1 also builds as a state-decl). */
const isCellDecl = (n) => n.kind === "state-decl" && n.structuralForm && !n._isReactiveAssign;

/**
 * A resolver over project files `[{ path, ast }]` (absolute paths; files[0] = the file being fixed).
 * `resolveCell(i, name)` → `{ file, decls }` (the declaring file index and its declaration nodes
 * of that name), or null when `@name` in files[i] resolves to no declaration the tool can see.
 */
function cellResolver(files) {
  const index = new Map();
  const info = (i) => {
    if (!index.has(i)) {
      const decls = new Map();
      const imports = [];
      walkAst(files[i].ast, (n) => {
        if (isCellDecl(n) && typeof n.name === "string") decls.set(n.name, [...(decls.get(n.name) ?? []), n]);
        if (n.kind === "import-decl" && typeof n.source === "string" && Array.isArray(n.specifiers)) imports.push(n);
      });
      index.set(i, { decls, imports });
    }
    return index.get(i);
  };
  const byPath = new Map(files.map((f, i) => [f.path, i]));
  const resolveCell = (i, name, seen = new Set()) => {
    const key = `${i}\u0000${name}`;
    if (seen.has(key)) return null;
    seen.add(key);
    const { decls, imports } = info(i);
    if (decls.has(name)) return { file: i, decls: decls.get(name) };
    for (const im of imports) {
      const sp = im.specifiers.find((s) => s && (s.local === name || s.local === `@${name}`));
      if (!sp || !im.source.startsWith(".")) continue;
      const base = resolve(dirname(files[i].path), im.source);
      const j = byPath.get(base) ?? byPath.get(base + ".scrml");
      if (j === undefined) return null;
      return resolveCell(j, String(sp.imported ?? name).replace(/^@/, ""), seen);
    }
    return null;
  };
  /** Is `@name` in files[i] an `int` cell by its declaration's own annotation? Unresolvable → no. */
  const isIntCell = (i, name) => {
    const r = resolveCell(i, name);
    return !!r && r.decls.length > 0 && r.decls.every((d) => typeof d.typeAnnotation === "string" && /^(?:int|integer)$/.test(d.typeAnnotation.trim()));
  };
  return { resolveCell, isIntCell, info };
}

/** Split a type at its top-level `|` (outside `(…)` / `[…]` / `{…}`); each part trimmed. */
function topLevelUnionParts(t) {
  const parts = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") depth--;
    else if (ch === "|" && depth === 0) { parts.push(t.slice(from, i).trim()); from = i + 1; }
  }
  parts.push(t.slice(from).trim());
  return parts;
}

/** Does the `(` at 0 close at the very end — the whole type one parenthesized group? */
function wrappedInParens(s) {
  if (s[0] !== "(" || s[s.length - 1] !== ")") return false;
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")" && --depth === 0) return i === s.length - 1;
  }
  return false;
}

/**
 * Does a declared type admit an `int` but not a `number` — so a value the twin spells `:number`
 * written into it is E-TYPE-031 where §66.3 makes it `int` (S239 r2: HIGH-2 residual)? The type's
 * BASE is tested, not its spelling: surrounding parens and whitespace, a trailing `?`, a refinement
 * (`int(>0)` → `int`) and `not` / other union members are stripped — `int`, `integer`, `int | not`,
 * `int?`, `(int | not)`, `int(>0) | not`, `int | string` all count; a union that also admits
 * `number` (`int | number`) does not (a `:number` value is legal there in the twin too).
 */
function admitsIntNotNumber(t) {
  const base = (m) => {
    let s = m.trim();
    for (;;) {
      if (wrappedInParens(s)) { s = s.slice(1, -1).trim(); continue; }
      if (s.endsWith("?")) { s = s.slice(0, -1).trim(); continue; }
      break;
    }
    const parts = topLevelUnionParts(s);
    if (parts.length > 1) return parts.flatMap(base);
    const ref = s.match(/^([A-Za-z_$][\w$]*)\s*\(.*\)$/s); // a refinement: its base type
    return [ref ? ref[1] : s];
  };
  const members = base(String(t));
  return members.some((m) => m === "int" || m === "integer") && !members.includes("number");
}

/**
 * Might `src` hold a §66 declaration — an opener `<c:int=@b/>` / `<c=@b/>` / `let <c/>`, or a typed
 * attribute `<swatch n:int=@b/>` (§66.2.2 (ii)) — anywhere? impl#1's tree cannot represent either, so
 * in such a file the USES of a cell (useEvents) are incomplete. A TEXT scan for the readers
 * (S239 r3's `openerIntReads`) missed some: a newline right after `=`, a prose `/*` masking the
 * rest of the file (S239 r3 HIGH-A / HIGH-B), and every typed attribute. So readers are not
 * enumerated from text at all: where this holds, no cell whose §66.3 type is `int` is written —
 * neither `:int` nor `:number` (decideIntCells, HALF_MIGRATED: a hidden `/` or `int` use may exist).
 * The detection is deliberately coarse — raw text, nothing masked (comments, strings, prose and CSS
 * all count): a false positive only makes the tool refuse more. It is a superset of what the
 * bootstrap parses as a §66 declaration that READS something (each exclusion below is a form the
 * bootstrap rejects — probed S239 r4):
 *   - an opener: `<c:` / `<c=`, whitespace (spaces, tabs, newlines) after `<` / `<*` allowed — the
 *     deprecated whitespace opener `< c:` (SPEC §4.3 / §4.12: whitespace after `<` does not change how
 *     the opener classifies; S488 r2 MED-1 — counted here whether or not a parser accepts it, a false
 *     positive only refuses); `<c :T>` (a space before the `:`) stays a use (§66.2 O52); `let` /
 *     `const` / `export` before a void `<c/>`;
 *   - a typed attribute WITH a value: `n:T=` — `n` (an identifier, `-` allowed: `data-n`) after any
 *     non-identifier character, `:` straight after it (` :` is the §4.14 `:`-shorthand), then a type
 *     — its first character straight after the `:` (`: T` is E-PARSE-TYPE), then identifier
 *     characters, spaces / newlines (`int | not`, a type split over lines), `| ? . , ! & < > ( ) [ ] -`
 *     — then `=`, the last type character not a space (` =` is E-PARSE-OPENER-EQ-SPACED). A quote,
 *     `{` or `;` inside a type is E-PARSE-TAG / E-PARSE-TYPE, so `"scrml:store"`, `hover:bg-x"` and
 *     `.btn:hover {` are not counted. Nor are `bind:` `class:` `style:` `internal:` `on:` (§66.2.3 —
 *     namespaced attributes, never typed ones) or the channel handlers `onclient:` / `onserver:`
 *     (the bootstrap reads those as scrml attributes, not typed ones — any other `on…:` name, e.g.
 *     `onfoo:int=`, IS a typed attribute and counts). A typed attribute with no value reads no cell.
 */
const S66_OPENER_RE = /<\s*\*?\s*[A-Za-z_$][\w$]*[:=]|\b(?:let|const|export)\s+<\s*[A-Za-z_$][\w$]*\s*\/>|(?:^|[^\w$-])(?!(?:bind|class|style|internal|on|onclient|onserver):)[A-Za-z_$][\w$-]*:[A-Za-z_$(\[][\w$|?.,!&<>()\[\]\s-]*(?<=[^\s])=/;
export function hasS66Opener(src) {
  return S66_OPENER_RE.test(src ?? "");
}

// ---------------------------------------------------------------------------
// `reset-on=[…]` (SPEC §6.8.4, S487 item 2)
//
// §6.8.4 Syntax: "`<pageNo reset-on=[@query, @category]> = 1;  // legacy cell form (§6.2)`" /
// "`let <pageNo:int=1 reset-on=[@query, @category]/>  // §66 form`", and
// "reset-on-attr ::= 'reset-on=' '[' '@' identifier (',' '@' identifier)* ']'".
// impl#1 implements none of it (§6.8.4 status: "**not implemented by impl#1**"): its legacy-declaration
// recognizer has no `reset-on=` modifier, so `<x reset-on=[@a]> = v` is body text to it and the
// declaration never surfaces. The rule reads such a declaration through a copy of the file in which
// each grammar-exact `reset-on=[…]` attribute of a declaration opener is blanked (spaces, offsets
// kept): impl#1 surfaces the declaration that is left, the existing rules translate and verify it, and
// the attribute is carried into the §66 opener VERBATIM (CARRIED_ATTRS — it is a modifier, §6.8.4: "it
// stays INSIDE the opener"). An entry inside the list is a READ that carries no type (rule 2's entries
// are cells, not values). An attribute outside the grammar is never blanked: its declaration stays
// unread and is reported.
// ---------------------------------------------------------------------------

/** One `reset-on=` attribute token in the §6.8.4 grammar; `[]` too (rule 2's error case — carried as written). */
const RESET_ON_ATTR = /^reset-on=\[[ \t]*(?:@[A-Za-z_$][\w$]*(?:[ \t]*,[ \t]*@[A-Za-z_$][\w$]*)*)?[ \t]*\]$/;
/** A line-leading declaration opener: legacy `<x …> = v` / `const <x …> = v`, or a §66 `<x:T=…` / `let <x=…`. */
const DECL_OPENER_LINE = /^[ \t]*(?:(?:export|let|const)[ \t]+)*<([A-Za-z_$][\w$]*)/gm;

/** `src` with every comment blanked to spaces (newlines kept): every offset is unchanged. */
function blankComments(src) {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === "`") { const j = skipString(src, i); out += src.slice(i, j); i = j; continue; }
    let end = -1;
    if (ch === "/" && src[i + 1] === "/" && src[i - 1] !== ":") { end = src.indexOf("\n", i); if (end === -1) end = src.length; }
    else if (ch === "/" && src[i + 1] === "*") { end = src.indexOf("*/", i + 2); end = end === -1 ? src.length : end + 2; }
    else if (src.startsWith("<!--", i)) { end = src.indexOf("-->", i + 4); end = end === -1 ? src.length : end + 3; }
    if (end !== -1) { out += src.slice(i, end).replace(/[^\n]/g, " "); i = end; continue; }
    out += ch;
    i++;
  }
  return out;
}

/**
 * `s[i]` opens an attribute-value string; the index just past its closing quote, or -1 when it has
 * none. Unlike `skipString`, a `"…"` / `'…'` value runs ACROSS lines — a markup attribute value may
 * (`<div title="…\n…">`) — so a line inside one is never read as an opener of its own (S239 #2254 NIT-2).
 */
function skipAttrString(s, i) {
  const q = s[i];
  if (q === "`") return skipString(s, i);
  for (let j = i + 1; j < s.length; j++) {
    if (s[j] === "\\") { j++; continue; }
    if (s[j] === q) return j + 1;
  }
  return -1;
}

/** `scanOpener` with multi-line attribute-value strings (`skipAttrString`); null when one is unterminated. */
function scanOpenerAttrs(src, i) {
  if (src[i] !== "<") return null;
  let j = i + 1;
  while (j < src.length && /[A-Za-z0-9_$\-]/.test(src[j])) j++;
  const nameEnd = j;
  while (j < src.length) {
    const ch = src[j];
    if (ch === '"' || ch === "'" || ch === "`") { j = skipAttrString(src, j); if (j < 0) return null; continue; }
    if (ch === "{" || ch === "(" || ch === "[") { j = skipBalanced(src, j); continue; }
    if (ch === "/" && src[j + 1] === ">") return { nameEnd, end: j + 2, selfClosing: true };
    if (ch === ">") return { nameEnd, end: j + 1, selfClosing: false };
    j++;
  }
  return null;
}

/**
 * Every `reset-on=` attribute of a line-leading declaration opener (comments skipped):
 *   `attrs`  the grammar-exact ones: `{ start, end, open }` — `start..end` the attribute token with the
 *            whitespace before it (what is blanked), `open` the opener's own extent;
 *   `bad`    the offsets of the rest on a LEGACY opener (left unread, reported);
 *   `dup`    the `<` offset of each LEGACY opener that carries more than one `reset-on=` (§6.8.4's
 *            `reset-on-attr` is one attribute — a repeated one is neither blanked nor carried: left
 *            unread, reported; S239 #2254 NIT-3).
 * An opener is a declaration's when it is a legacy one (`>` then `=` / `: T =`) or a §66 one (`<x:` /
 * `<x=`); a `reset-on=` on any other element is not this rule's. A line that starts inside an earlier
 * opener (a multi-line attribute value) is not an opener (S239 #2254 NIT-2). The scan does not blank
 * strings: `skipString` reads a `"…"` string as single-line, so blanking with it would not reach a
 * multi-line attribute value (and would blank the value's closing line instead); the opener extent,
 * read with multi-line attribute strings, is what excludes such a line.
 */
export function resetOnAttrs(src) {
  const text = blankComments(src ?? "");
  const attrs = [];
  const bad = [];
  const dup = [];
  let coveredTo = 0;
  for (const m of text.matchAll(DECL_OPENER_LINE)) {
    const lt = m.index + m[0].lastIndexOf("<");
    if (lt < coveredTo) continue;
    const op = scanOpenerAttrs(text, lt);
    if (!op) continue;
    coveredTo = op.end;
    const s66 = text[op.nameEnd] === ":" || text[op.nameEnd] === "=";
    const legacy = !s66 && !op.selfClosing && /^[ \t]*(?::[^=\n]*)?=(?![=>])/.test(text.slice(op.end));
    if (!s66 && !legacy) continue;
    const inner = text.slice(op.nameEnd, op.end - (op.selfClosing ? 2 : 1));
    const found = [];
    let j = 0;
    while (j < inner.length) {
      const ws = j;
      while (j < inner.length && /\s/.test(inner[j])) j++;
      if (j >= inner.length) break;
      const ts = j;
      while (j < inner.length && !/\s/.test(inner[j])) {
        const ch = inner[j];
        if (ch === '"' || ch === "'" || ch === "`") { const k = skipAttrString(inner, j); j = k < 0 ? inner.length : k; continue; }
        if (ch === "{" || ch === "(" || ch === "[") { j = skipBalanced(inner, j); continue; }
        j++;
      }
      const tok = inner.slice(ts, j);
      if (attrName(tok) === "reset-on") found.push({ ws, ts, te: j, tok });
    }
    if (found.length > 1) {
      if (legacy) dup.push(lt); // a §66 opener is already §66: not this rule's
      continue;
    }
    for (const { ws, ts, te, tok } of found) {
      if (RESET_ON_ATTR.test(tok) && ws < ts) attrs.push({ start: op.nameEnd + ws, end: op.nameEnd + te, open: { start: lt, end: op.end } });
      else if (legacy) bad.push(op.nameEnd + ts); // a §66 opener is already §66: not this rule's to report
    }
  }
  return { attrs, bad, dup };
}

/** `src` with each span blanked to spaces (newlines kept). */
function blankSpans(src, spans) {
  let out = "";
  let cur = 0;
  for (const sp of [...spans].sort((a, b) => a.start - b.start)) {
    out += src.slice(cur, sp.start) + src.slice(sp.start, sp.end).replace(/[^\n]/g, " ");
    cur = sp.end;
  }
  return out + src.slice(cur);
}

/**
 * The end of the element whose opener `op` starts at `lt` (just past its closer), or -1 when the
 * scanner cannot close it. Nesting-aware over tag openers / closers only; a void element written
 * without `/>` deepens it, which only widens the extent (stricter for the caller).
 */
function elementEnd(s, op) {
  if (op.selfClosing) return op.end;
  let depth = 1;
  let j = op.end;
  while (j < s.length) {
    if (s.startsWith("</", j)) {
      const gt = s.indexOf(">", j);
      if (gt < 0) return -1;
      depth--;
      j = gt + 1;
      if (depth === 0) return j;
      continue;
    }
    if (s[j] === "<" && /[A-Za-z_$]/.test(s[j + 1] ?? "")) {
      const o = scanOpener(s, j);
      if (!o) return -1;
      if (!o.selfClosing) depth++;
      j = o.end;
      continue;
    }
    j++;
  }
  return -1;
}

/** A §66 opener's value that reads nothing (S487 fix-translator3 item 1): a number, a one-line string, a
 *  bool, `not`, or a bare variant `.X` — a qualified variant `T.X` is checked against the enum names. */
const NO_READ_VALUE = /^(?:-?\d[\w.]*|"[^"\n\\]*"|'[^'\n\\]*'|true|false|not|\.[A-Za-z_$][\w$]*|([A-Za-z_$][\w$]*)\.[A-Za-z_$][\w$]*)$/;

/** `type T:enum` declarations in CODE (comments and string literals blanked, #2267 NIT-2): names. */
function codeEnumDecls(source, exportedOnly) {
  const t = blankStrings(blankComments(source));
  const out = new Set();
  const re = exportedOnly ? /\bexport\s+type\s+([A-Za-z_$][\w$]*)\s*:\s*enum\b/g : /\btype\s+([A-Za-z_$][\w$]*)\s*:\s*enum\b/g;
  for (const m of t.matchAll(re)) out.add(m[1]);
  if (exportedOnly) {
    // `type E:enum` + a local `export { E }` / `export { E as F }` list (no `from`): exported as written
    const declared = codeEnumDecls(source, false);
    for (const m of t.matchAll(/\bexport\s*\{([^}]*)\}(?!\s*from\b)/g)) {
      for (const piece of m[1].split(",")) {
        const pm = /^\s*([A-Za-z_$][\w$]*)\s*(?:as\s+([A-Za-z_$][\w$]*)\s*)?$/.exec(piece);
        if (pm && declared.has(pm[1])) out.add(pm[2] ?? pm[1]);
      }
    }
  }
  return out;
}

/**
 * The enum type names `T` a `T.X` value in file `path` can name (s66ReadsNothing): every `type T:enum`
 * the file declares in code, and every LOCAL name a named import binds (`import { T }`, `{ E as T }`)
 * whose source impl#1's resolver resolves to another of `entries` that exports `type E:enum`. Fail
 * closed — a default / namespace import, a re-export chain, a target not among `entries`, or a file
 * impl#1's front end cannot read adds nothing.
 */
function enumsInScope(path, source, parseSource, entries) {
  const out = codeEnumDecls(source, false);
  const ast = frontEndMemo(path, parseSource)?.ast;
  if (!ast) return out;
  const imports = new Set(Array.isArray(ast.imports) ? ast.imports : []);
  walkAst(ast, (n) => { if (n.kind === "import-decl") imports.add(n); });
  for (const n of imports) {
    if (!n || typeof n.source !== "string" || typeof n.raw !== "string") continue;
    let target;
    try { target = resolveModulePathNative(n.source, path); } catch { continue; }
    if (typeof target !== "string" || !isAbsolute(target)) continue;
    const from = entries.find((e) => e.path === target && e.path !== path && typeof e.source === "string");
    if (!from) continue;
    const exported = codeEnumDecls(from.source, true);
    // the braced clause only (named imports); `type` before a name is a modifier, not the name
    const clause = (/^\s*import\s+(?:type\s+)?\{([\s\S]*?)\}\s*from\s*["']/.exec(n.raw) ?? [])[1];
    if (clause === undefined) continue;
    for (const piece of clause.split(",")) {
      const pm = /^\s*(?:type\s+)?([A-Za-z_$][\w$]*)\s*(?:as\s+([A-Za-z_$][\w$]*)\s*)?$/.exec(piece);
      if (pm && exported.has(pm[1])) out.add(pm[2] ?? pm[1]);
    }
  }
  return out;
}

/**
 * Every name a file binds that may NAME a §66 declaration under another name (S488 r1 HIGH-3,
 * s66ReadsNothing): each LOCAL name any import binds — a named import's alias (`import { card as tile }`),
 * a default, a namespace (`importBoundNames`) — and each name a local `export { X as Y }` list binds (`X`
 * and `Y`, a `from` re-export's included). Read from impl#1's tree when its front end reads the file, AND
 * from the raw text (comments and strings included: over-reading only refuses more) — whatever the import
 * resolves to: a name is never excluded for pointing elsewhere.
 */
function aliasBindingNames(path, source, parseSource) {
  const out = new Set();
  const ast = frontEndMemo(path, parseSource)?.ast;
  if (ast) {
    const imports = new Set(Array.isArray(ast.imports) ? ast.imports : []);
    walkAst(ast, (n) => { if (n.kind === "import-decl") imports.add(n); });
    for (const n of imports) if (n) for (const x of importBoundNames(n)) out.add(x);
  }
  for (const m of source.matchAll(/\bimport\s+([^;'"`]*?)\s*\bfrom\s*["']/g)) {
    for (const x of importBoundNames({ raw: `import ${m[1]} from ""` })) out.add(x);
  }
  for (const m of source.matchAll(/\bexport\s*\{([^}]*)\}/g)) {
    for (const piece of m[1].split(",")) {
      const pm = /^\s*(?:type\s+)?([A-Za-z_$][\w$]*)\s*(?:as\s+([A-Za-z_$][\w$]*)\s*)?$/.exec(piece);
      if (pm) { out.add(pm[1]); if (pm[2]) out.add(pm[2]); }
    }
  }
  return out;
}

/**
 * The names a file's §41.2 `use` declarations bind (S488 r2 MED-2, s66ReadsNothing): `use scrml:ui { A,
 * B as C }` / `use vendor:x { … }` / `use ./lib.scrml { … }` / `use ../x { … }` / `use "spec" { … }` (S488 r3
 * MED-1: every specifier form — `ns:path`, relative, quoted — before or inside `<program>`) binds each listed
 * name locally — `A`, `C`, and `B` too (over-reading only refuses more) — and any of them may name a §66
 * declaration, so each is an instance name. The NAMES are read from the raw text (comments and strings
 * included; a list split over lines read whole) — whatever the `use` resolves to. impl#1's tree yields no
 * names (S488 r3 LOW-1): its `use-decl` `names` is always `[]` (ast-builder fills it only for a `use
 * foreign:` sidecar, which impl#1 refuses with E-FOREIGN-SIDECAR-NOMINAL), so the tree reader's real work
 * is to mark `bare` for ANY `use` impl#1 holds — a `use` form the text reader does not recognise still
 * fails closed. That over-refuses a listed `use` impl#1 holds (`use vendor:x { tile }` inside `<program>`,
 * q11 R12: `<page>${@b}</page>` refuses `b` though `page` is no listed name) — accepted, fail-closed.
 * `bare`: a `use <specifier>` with no `{ … }` list (a wide import, §41.2), any tree `use-decl` (above), or
 * a list entry that is not `Name` / `Name as Name` — it binds names this scan cannot know: fail closed (the
 * caller then reads every non-HTML tag as a possible instance).
 */
export function useBindings(path, source, parseSource) {
  const names = new Set();
  let bare = false;
  const addList = (list) => {
    for (const piece of list.split(",")) {
      const t = piece.trim();
      if (t === "") continue;
      const pm = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(t);
      if (!pm) { bare = true; continue; }
      names.add(pm[1]);
      if (pm[2]) names.add(pm[2]);
    }
  };
  const ast = frontEndMemo(path, parseSource)?.ast;
  if (ast) {
    // in practice: every `use-decl` here marks `bare` (impl#1's `names` is `[]` — see above)
    walkAst(ast, (n) => {
      if (n.kind !== "use-decl") return;
      if (Array.isArray(n.names) && n.names.length > 0) addList(n.names.join(","));
      else bare = true;
    });
  }
  // a `use` then a specifier: `ns:path` (`IDENT\s*:`), a relative `./x` / `../x`, or a quoted string
  for (const m of source.matchAll(/(?<![\w$.@-])use\s+(?=[A-Za-z_$][\w$-]*\s*:|\.\.?\/|["'])/g)) {
    const lm = /^(?:"[^"\n]*"|'[^'\n]*'|[A-Za-z_$][\w$-]*\s*:\s*[^\s{}<>;'"`]*|\.\.?\/[^\s{}<>;'"`]*)\s*\{([^{}]*)\}/
      .exec(source.slice(m.index + m[0].length));
    if (lm) addList(lm[1]);
    else bare = true;
  }
  return { names, bare };
}

/**
 * Is every §66 declaration in `entries` (`{ path, source, parseSource? }` — each project file) one
 * that reads NOTHING — no cell, no local, no function — save `reset-on=[…]` entries? A §66 declaration hides from impl#1 what it reads (impl#1's tree holds it as
 * a markup element), so an undecided `int`-valued cell is refused wherever one MAY stand (HALF_MIGRATED,
 * S486). One that reads nothing hides no `int` use and no `/` of any legacy cell:
 *   - a `reset-on=` entry is a read that carries no type (§6.8.4 rule 2: an entry is a cell, not a
 *     value — S487 item 2, the §6.8.4 rule 6 engine cases, #2254);
 *   - a literal / a declared enum's variant reads nothing at all (S487 fix-translator3 item 1 — the same
 *     argument, wider). What flows INTO such a cell is still in impl#1's tree, and a cell impl#1 does
 *     not see declared is a sink "whose type this run does not write" (classify → unclear): refused.
 * True ONLY when, in every file:
 *   - every S66_OPENER_RE match lies inside a `<`-led §66 opener the scanner closes (a typed attribute
 *     on another element — a component's attribute whose callers' values are hidden — never clears);
 *   - with its grammar-exact `reset-on=` lists blanked, the opener holds no `@`, `(`, `[`, `{` or
 *     backtick, and reads as `<name[:T][=V] flag…>` where `V` (and each flag's `=V`) is NO_READ_VALUE —
 *     a qualified `T.X` only for a `T` declared `type T:enum` IN CODE (comments and string literals
 *     blanked, #2267 NIT-2) in THAT file, or named-imported into it (`import { T }` / `{ E as T }`, an
 *     import impl#1's front end holds and its resolver resolves) from another source of the project that
 *     declares and exports `type E:enum` (`export type E:enum`, or `E` in a local `export { … }` list) —
 *     `enumsInScope` (#2293 NIT-2 residue, s487-fix-translator6: a `type T:enum` in a project file this one
 *     does not import counted too). Fail closed: a default / namespace import, a re-export chain, a
 *     target outside `sources`, or an import impl#1 cannot read clears nothing. Still a text test of the
 *     declaration, not a type resolution;
 *   - its body (to its closer) holds no `@`, no `${`, no call (`name(`) and no backtick (no call can pass
 *     a value anywhere from it — a name it passed is covered by the use walk's coverage, this is
 *     belt-and-braces); a parenthesised variant set (`rule=(.Shipped | .Draft)`, §51) is not a call.
 * ⚠ INTERIM: any OTHER §66 declaration — one that may read something — keeps S486's over-refusal for
 * the whole project (its reads are not in impl#1's tree); deciding through it needs a reader of §66
 * text, which impl#1 does not have.
 * The OPENERS are read as raw text, nothing masked (a comment counts): coarse on purpose — a false negative
 * only refuses. The enum names are not (a comment there would be a false POSITIVE, which clears).
 */
function s66ReadsNothing(entries) {
  const re = new RegExp(S66_OPENER_RE.source, "g");
  // every name a §66 opener declares (`<N:…`, `<N=…`, `let <N/>`), in any file — its INSTANCES are read below.
  // A field / variant inside another declaration's body counts too (S488 r1 HIGH-1): the body's extent
  // comes from elementEnd, which a void element written without `/>` (`<br>`, `<input type="text">`) or a
  // prose `a<b` widens past its closer — so a body extent never EXCLUDES a name (a later top-level
  // `<data:struct>` would read as a field and its instances go unread). Over-inclusion only refuses more
  // (an `<a href=@url>` beside a field `a` refuses) — measured: no examples / twin-conformance result moves.
  const declared = new Set();
  // per file: whether `T.X` names an enum `T` in scope there (instances are checked with the same test)
  const noReadOf = new Map();
  for (const { path, source: s, parseSource } of entries) {
    if (typeof s !== "string" || !S66_OPENER_RE.test(s)) continue;
    const enumNames = enumsInScope(path, s, parseSource ?? s, entries);
    const noRead = (v) => {
      const m = NO_READ_VALUE.exec(v);
      return !!m && (!m[1] || enumNames.has(m[1]));
    };
    noReadOf.set(path, noRead);
    const lists = resetOnAttrs(s).attrs;
    const opens = [];
    for (let m = re.exec(s); m; m = (re.lastIndex = m.index + 1, re.exec(s))) {
      if (opens.some((o) => m.index >= o.start && m.index < o.end)) continue;
      // `<`-led: an opener `<c:` / `<c=` (either alternative that starts at the `<`), or `let <c/>`;
      // a typed attribute's own text may hold a `<` (`x:Array<int>=`) — that is not an opener
      const lt = m[0].startsWith("<") ? 0 : /^(?:let|const|export)\s/.test(m[0]) ? m[0].indexOf("<") : -1;
      if (lt < 0) return false;
      const start = m.index + lt;
      const op = scanOpener(s, start);
      if (!op) return false;
      const own = lists.filter((l) => l.open.start === start);
      const opener = blankSpans(s, own).slice(start + 1, op.end);
      if (/[@(\[{`]/.test(opener)) return false;
      const head = opener.slice(0, opener.length - (op.selfClosing ? 2 : 1)).match(/^\s*[A-Za-z_$][\w$]*\s*(?::\s*([^=]*?))?\s*(?:=\s*("[^"]*"|'[^']*'|[^\s]+))?((?:\s+[\s\S]*)?)$/);
      if (!head) return false;
      if (head[1] !== undefined && !/^[A-Za-z_$][\w$.]*(?:\s*\|\s*[A-Za-z_$][\w$.]*)*\s*\??$/.test(head[1])) return false;
      if (head[2] !== undefined && !noRead(head[2])) return false;
      for (const tok of splitAttrTokens(head[3] ?? "")) {
        const fm = tok.match(/^[A-Za-z_$][\w$-]*(?:=(.*))?$/s);
        if (!fm || (fm[1] !== undefined && !noRead(fm[1]))) return false;
      }
      const end = elementEnd(s, op);
      if (end < 0) return false;
      const body = s.slice(op.end, end);
      if (/[@`]|\$\{|[\w$]\s*\(/.test(body)) return false;
      declared.add(opener.match(/^\s*([A-Za-z_$][\w$]*)/)[1]);
      opens.push({ start, end: op.end });
    }
  }
  // §66.6.1 INSTANCES (S488 spike hole): a plain use `<N a=…/>` / `<*N a=…/>` of a §66-declared `N` —
  // "Its attributes are that instance's values … each is that field's initializer for that instance" —
  // passes each value into a TYPED field. impl#1's tree holds it as a plain attribute (a legacy file's
  // `<card a=@b/>` reads `@b` as an untyped attribute value), so the read is hidden exactly as one in a
  // declaration is: an instance anywhere in the project, in any file, that holds `@`, `(`, `[`, `{`, a
  // backtick or a value that is not NO_READ_VALUE (a bare name `a=b` included) does not clear — nor does
  // one whose body (to its closer) holds `@`, `${`, a call or a backtick. A legacy declaration `<N …> = v`
  // (the opener followed by `=`) is a declaration, not an instance. Raw text, nothing masked: a false
  // negative only refuses (an instance named in a comment or a string refuses too).
  // S488 r1 HIGH-3: a §66 declaration is instantiated under ANOTHER name through an alias — `import { card
  // as tile }` then `<tile a=@b/>`, a re-export `export { card as tile }` — so every name an import or a
  // local `export { X as Y }` binds, in any project file, is an instance name too (`aliasBindingNames`;
  // never narrowed by where the import resolves — fail closed).
  // S488 r2 MED-2: a §41.2 `use ns:x { A, B as C }` binds its listed names the same way (`useBindings`); a
  // BARE `use ns:x` (no list) binds names nothing here can know — then every tag that is not an HTML
  // element is a possible instance (the `program` root's opener only: its body is the file).
  let bareUse = false;
  for (const { path, source: s, parseSource } of entries) {
    if (typeof s !== "string") continue;
    for (const name of aliasBindingNames(path, s, parseSource ?? s)) declared.add(name);
    const ub = useBindings(path, s, parseSource ?? s);
    for (const name of ub.names) declared.add(name);
    if (ub.bare) bareUse = true;
  }
  const isHtmlName = (name) => name === name.toLowerCase() && isHtmlElement(name);
  // (no early exit for "nothing declared": with no declared name and no bare `use` the loop below skips
  // every tag and returns true itself — S488 r3 NIT, the removed guard was dead)
  for (const { path, source: s } of entries) {
    if (typeof s !== "string") continue;
    // a file with no §66 opener of its own reads `T.X` against no enum (fail closed: `T.X` refuses)
    const noRead = noReadOf.get(path) ?? ((v) => { const m = NO_READ_VALUE.exec(v); return !!m && !m[1]; });
    // (`<m.card …>`: a namespace import's `m` — its opener is read whole, or refused when it does not scan)
    // (`< card …>` / `<*\ncard …>`: the deprecated whitespace opener is the same instance — §4.3 / §4.12)
    for (const m of s.matchAll(/<\s*\*?\s*([A-Za-z_$][\w$]*)(?=[\s/>.])/g)) {
      if (!declared.has(m[1]) && !(bareUse && !isHtmlName(m[1]))) continue;
      const op = scanOpener(s, m.index);
      if (!op) return false;
      if (!op.selfClosing && /^\s*=(?!=)/.test(s.slice(op.end))) continue; // legacy `<N …> = v`
      const attrs = s.slice(m.index + m[0].length, op.end - (op.selfClosing ? 2 : 1));
      if (/[@(\[{`]/.test(attrs)) return false;
      for (const tok of splitAttrTokens(attrs)) {
        const fm = tok.match(/^[A-Za-z_$][\w$-]*(?:=(.*))?$/s);
        if (!fm || (fm[1] !== undefined && !noRead(fm[1]))) return false;
      }
      if (op.selfClosing) continue;
      // a bare `use`'s `program`: the file root, never an instance — its attributes are read, its body is the file
      if (m[1] === "program" && !declared.has(m[1])) continue;
      const end = elementEnd(s, op);
      if (end < 0) return false;
      if (/[@`]|\$\{|[\w$]\s*\(/.test(s.slice(op.end, end))) return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// OPT-IN (`--boot-reads`, opts.bootReads; ruling:user-voice-scrml.md-S489-fix-s66-spike — ported from the
// S488 spike s488-fix-s66-reads-spike @ 269b1fa90) — a §66 declaration's READS, read by the bootstrap's parser.
//
// The DEFAULT reading is unchanged: s66ReadsNothing clears only a project whose §66 declarations provably
// read nothing, else every undecided `int`-valued cell is refused (HALF_MIGRATED). With `--boot-reads`, a
// project the default does NOT clear is read here: each §66 declaration's text (opener to closer) is parsed
// ALONE by the bootstrap parser (fix-s66-boot.js), and every `@cell` it holds becomes a use event in impl#1's
// event shape (useEvents: `{ name, sink, span, decl: null, pseudo: false }`), classified by the SAME sink
// rules — so the existing `classify` / `decideIntCells` decide with it. A project the default clears is
// decided exactly as without the flag (the flag only ever replaces a HALF_MIGRATED refusal). Every other
// reading — impl#1's tree, the superset reading of text impl#1 holds (hiddenDecls,
// pa-ruled:S489-fix-s66-superset) — is the same in both modes. Fail closed throughout:
//   PROJECT-WIDE (s66DeclReads answers { ok: false }, the HALF_MIGRATED refusal stays, its reason appended):
//     - the bootstrap cannot be loaded;
//     - an S66_OPENER_RE match that is not a `<`-led §66 opener (a TYPED ATTRIBUTE, §66.2.2 (ii):
//       its instances — `<swatch n=@b/>` anywhere in legacy markup — pass values into a typed
//       position impl#1 reads as a plain attribute, NEUTRAL; not read here);
//     - an opener the scanner does not close, or an element it does not close;
//     - a declaration the bootstrap does not parse CLEAN as exactly one declaration spanning the
//       text (any parser error — `errs`, or any `E-` diagnostic);
//     - a MALFORMED parse result (bootResultMalformed / bootDeclMalformed: a field missing or of the
//       wrong shape; any throw reading it, or walking it as s66DeclUseEvents will) — never a throw;
//     - a declaration WITH typed attributes (same reason as the typed attribute above);
//     - an instance (below) the scanner does not close.
//   EVERY UNDECIDED CELL (an `unclear` use of each, ahead of the generic unreadable-file one, naming it):
//     - a §66 declaration in a file impl#1's front end did not read (no tree to merge into);
//   PER CELL (an `unclear` use of that cell — its group is refused, others decide):
//     - a read in any position other than the classified ones below (engine state-children,
//       `renders`, invariants, validators, non-`reset-on` modifiers, a block value, a call's
//       arguments, a member / index receiver, a collection element, a lambda …);
//     - a read flowing into an UNTYPED §66 declaration (its type is inferred from the value);
//     - any read inside an INSTANCE's extent (below);
//     - a cell whose name a §66 declaration also declares (which declaration `@x` names is not
//       resolved here) — added by the caller;
//     - more lexical `@x` mentions inside a declaration's / instance's extent than reads the parse holds
//       (coverage — a quoted value, a comment, any instance read) — added by the caller.
//   CLASSIFIED (the sinks of useEvents):
//     - the own value / a child field's value of a TYPED declaration → the type (`sinkType`), through
//       `+ - * %` (unless the expression is certainly non-integer, nonIntShape), unary `-`, `??`,
//       a ternary's branches;
//     - an operand of `/` → SINK_DIV (number-only);
//     - a comparison / `&&` / `||` / `!` / a ternary's test / a template slot → neutral;
//     - a `reset-on=[@x, …]` entry → neutral (§6.8.4 rule 2: an entry is a cell, not a value).
// Functions and locals: impl#1's events INSIDE an extent are dropped by the caller (they are impl#1's
// reading of §66 text as markup), so a local's / a function's mention there is uncovered → its node is
// unclear (useEvents coverage) — a call from a §66 declaration refuses the function's group, never decides
// through it.
// ---------------------------------------------------------------------------

/**
 * The §66 declarations of `entries` (`{ path, source, parseSource? }`), each parsed by the bootstrap parser
 * `parseFile`, and the §66.6.1 INSTANCES of their names. Returns
 * `{ ok: true, files: Map path → [{ start, end, decl, base }], names: Map path → Set }` (`decl` the bootstrap
 * ADecl, its spans offset by `start - base` into the file; `decl: null` for an instance extent) or
 * `{ ok: false, why }`.
 */
export function s66DeclReads(entries, parseFile) {
  if (typeof parseFile !== "function") return { ok: false, why: "the bootstrap parser is not available" };
  const re = new RegExp(S66_OPENER_RE.source, "g");
  const files = new Map();
  const names = new Map(); // path → the names its §66 declarations declare (child fields included)
  const declared = new Set(); // every name any §66 declaration declares, in any file (instances: below)
  const HEAD = "<program>\n";
  // s489-fix-s66-fu2 (#2346 r1 LOW-2): two entries for ONE file (`/x/o.scrml` and `o.scrml`, a `..` path — the
  // caller keys them by `absKey`) — a declaration's offsets would come from one text and the caller's slices
  // from the other. The same text twice reads once; two texts refuse.
  const seen = new Map(); // path → source
  for (const { path, source } of entries) {
    if (!seen.has(path)) { seen.set(path, source); continue; }
    if (seen.get(path) !== source) return { ok: false, why: `${path}: two project entries name this file with different texts` };
  }
  const firstOf = new Set();
  entries = entries.filter((e) => !firstOf.has(e.path) && !!firstOf.add(e.path));
  for (const { path, source: s } of entries) {
    if (typeof s !== "string" || !S66_OPENER_RE.test(s)) continue;
    const decls = [];
    for (let m = re.exec(s); m; m = (re.lastIndex = m.index + 1, re.exec(s))) {
      if (decls.some((d) => m.index >= d.start && m.index < d.end)) continue;
      const lt = m[0].startsWith("<") ? 0 : /^(?:let|const|export)\s/.test(m[0]) ? m[0].indexOf("<") : -1;
      if (lt < 0) return { ok: false, why: `${path}: a typed attribute outside a \`<\`-led §66 opener (its instances' values are not read here)` };
      const start = m.index + lt;
      const op = scanOpener(s, start);
      if (!op) return { ok: false, why: `${path}: a §66 opener the scanner does not close` };
      const end = elementEnd(s, op);
      if (end < 0) return { ok: false, why: `${path}: a §66 declaration the scanner does not close` };
      const text = s.slice(start, end);
      let r;
      try { r = parseFile("fix-s66-decl.scrml", HEAD + text + "\n</program>\n", 0); } catch { return { ok: false, why: `${path}: the bootstrap parser threw` }; }
      // Everything read from the result is checked before use, and any throw reading it (a getter, a
      // shape this code did not expect) refuses too (S239 r1 LOW-1): a malformed result never throws out
      // of fixS66 and never decides a cell.
      let one;
      try {
        const malformed = bootResultMalformed(r);
        if (malformed) return { ok: false, why: `${path}: the bootstrap's parse of the §66 declaration at offset ${start} is malformed (${malformed})` };
        const bad = r.ast.errs.length > 0 || r.diags.some((d) => d.code.startsWith("E-"));
        if (bad) return { ok: false, why: `${path}: the bootstrap does not parse the §66 declaration at offset ${start} clean${r.diags.length ? ` (${r.diags.map((d) => d.code).join(", ")})` : ""}` };
        const items = r.ast.items;
        const prog = items.length === 1 && items[0] && items[0].k && items[0].k.variant === "ProgramItem" && items[0].k.data ? items[0].k.data.p : null;
        const pItems = prog && Array.isArray(prog.items) ? prog.items : null;
        one = pItems && pItems.length === 1 && pItems[0] && pItems[0].k && pItems[0].k.variant === "DeclItem" && pItems[0].k.data ? pItems[0].k.data.d : null;
        if (!one) return { ok: false, why: `${path}: the bootstrap does not read the text at offset ${start} as exactly one §66 declaration` };
        const shape = bootDeclMalformed(one);
        if (shape) return { ok: false, why: `${path}: the bootstrap's parse of the §66 declaration at offset ${start} is malformed (${shape})` };
        if (one.span.start !== HEAD.length || one.span.end !== HEAD.length + text.length) {
          return { ok: false, why: `${path}: the bootstrap does not read the text at offset ${start} as exactly one §66 declaration (its span is not the text's)` };
        }
        // a dry run of what the caller does with the declaration (s66DeclUseEvents): a shape it cannot
        // walk refuses here, not as a throw from fixS66
        const dry = s66DeclUseEvents({ start, end, decl: one, base: HEAD.length }, s, (x) => {
          if (typeof x !== "string") throw new Error("a cell read without a name");
          return false;
        });
        if (dry.events.some((ev) => typeof ev.name !== "string")) return { ok: false, why: `${path}: the bootstrap's parse of the §66 declaration at offset ${start} is malformed (a cell read without a name)` };
      } catch (e) {
        return { ok: false, why: `${path}: the bootstrap's parse of the §66 declaration at offset ${start} is malformed (reading it threw: ${e && e.message ? e.message : String(e)})` };
      }
      const collect = (d) => {
        if (!names.has(path)) names.set(path, new Set());
        names.get(path).add(d.name);
        declared.add(d.name);
        for (const c of d.body) if (c && c.variant === "ChildField") collect(c.data.d);
      };
      collect(one);
      const hasAttrs = (d) => d.attrs.length > 0 || d.body.some((c) => c && c.variant === "ChildField" && hasAttrs(c.data.d));
      if (hasAttrs(one)) return { ok: false, why: `${path}: a §66 declaration with typed attributes (its instances' values are not read here)` };
      decls.push({ start, end, decl: one, base: HEAD.length });
    }
    if (decls.length > 0) files.set(path, decls);
  }
  // INSTANCES (§66.6.1: "A plain markup use `<x …/>` … Its attributes are that instance's values … each is
  // that field's initializer for that instance"): `<card a=@b/>` in LEGACY markup passes `@b` into `card`'s
  // field `a` — a typed position impl#1 reads as a plain attribute (NEUTRAL). Every instance outside the
  // declarations is an extent with NO classified read: impl#1's events in it are dropped and every `@x` in it
  // is unclear (the caller's coverage check), a local / function mentioned there unclear by useEvents
  // coverage. The instance NAMES are s66ReadsNothing's (S488 r1 HIGH-1 / HIGH-3, r2 MED-2): every name a §66
  // declaration declares (a child field's included), every name an import / a local `export { X as Y }` /
  // a `use … { … }` list binds in any project file (aliasBindingNames, useBindings), and — after a BARE
  // `use` — every tag that is not an HTML element. The tag forms are s66ReadsNothing's too (`< card`, `<*card`,
  // `<m.card`). An instance's extent is its opener, and its body to its closer when it has one (a body read
  // is unclear too — fail closed); a bare `use`'s `program` root is its opener only (its body is the file).
  let bareUse = false;
  for (const { path, source: s, parseSource } of entries) {
    if (typeof s !== "string") continue;
    for (const name of aliasBindingNames(path, s, parseSource ?? s)) declared.add(name);
    const ub = useBindings(path, s, parseSource ?? s);
    for (const name of ub.names) declared.add(name);
    if (ub.bare) bareUse = true;
  }
  const isHtmlName = (name) => name === name.toLowerCase() && isHtmlElement(name);
  for (const { path, source: s } of entries) {
    if (typeof s !== "string") continue;
    const own = files.get(path) ?? [];
    const inst = [];
    for (const m of s.matchAll(/<\s*\*?\s*([A-Za-z_$][\w$]*)(?=[\s/>.])/g)) {
      if (!declared.has(m[1]) && !(bareUse && !isHtmlName(m[1]))) continue;
      if (own.some((d) => m.index >= d.start && m.index < d.end) || inst.some((d) => m.index >= d.start && m.index < d.end)) continue;
      const op = scanOpener(s, m.index);
      if (!op) return { ok: false, why: `${path}: an instance of a §66 declaration the scanner does not close` };
      if (!op.selfClosing && /^\s*=(?!=)/.test(s.slice(op.end))) continue; // a legacy declaration `<N …> = v`: impl#1 reads it
      let end = op.end;
      if (!op.selfClosing && !(m[1] === "program" && !declared.has(m[1]))) {
        end = elementEnd(s, op);
        if (end < 0) return { ok: false, why: `${path}: an instance of a §66 declaration the scanner does not close` };
      }
      inst.push({ start: m.index, end, decl: null, base: 0 });
    }
    if (inst.length > 0) files.set(path, [...own, ...inst]);
  }
  return { ok: true, files, names };
}

/**
 * What is malformed in a bootstrap parse result `r` at the top (s66DeclReads), or null: it must be an
 * object with `ast.errs` and `ast.items` arrays and a `diags` array of objects each with a string `code`.
 */
function bootResultMalformed(r) {
  if (!r || typeof r !== "object") return "no result";
  if (!r.ast || typeof r.ast !== "object") return "no `ast`";
  if (!Array.isArray(r.ast.errs)) return "no `ast.errs` list";
  if (!Array.isArray(r.ast.items)) return "no `ast.items` list";
  if (!Array.isArray(r.diags)) return "no `diags` list";
  if (r.diags.some((d) => !d || typeof d.code !== "string")) return "a diagnostic without a code";
  return null;
}

const isSpan = (sp) => !!sp && typeof sp === "object" && Number.isInteger(sp.start) && Number.isInteger(sp.end);

/**
 * What is malformed in a bootstrap ADecl `d` (and its child fields), or null — every field s66DeclReads /
 * s66DeclUseEvents reads: `name` a string, `span` (and `ty.span` when typed) integer offsets, `body` /
 * `attrs` / `mods` lists, each modifier with a string `name`, each child field a declaration.
 */
function bootDeclMalformed(d, depth = 0) {
  if (depth > 200) return "declarations nested too deep";
  if (!d || typeof d !== "object") return "a declaration that is not an object";
  if (typeof d.name !== "string" || d.name === "") return "a declaration without a name";
  if (!isSpan(d.span)) return `\`${d.name}\` without a span`;
  if (d.ty != null && !isSpan(d.ty.span)) return `\`${d.name}\`'s type without a span`;
  if (!Array.isArray(d.body)) return `\`${d.name}\` without a \`body\` list`;
  if (!Array.isArray(d.attrs)) return `\`${d.name}\` without an \`attrs\` list`;
  if (!Array.isArray(d.mods)) return `\`${d.name}\` without a \`mods\` list`;
  if (d.mods.some((m) => !m || typeof m.name !== "string")) return `a modifier of \`${d.name}\` without a name`;
  for (const c of d.body) {
    if (c && c.variant === "ChildField") {
      const why = bootDeclMalformed(c.data && c.data.d, depth + 1);
      if (why) return why;
    }
  }
  return null;
}

const BOOT_ARITH = new Set(["Add", "Sub", "Mul", "Mod"]);
const BOOT_NEUTRAL_BIN = new Set(["Lt", "Le", "Gt", "Ge", "Eq", "Ne", "And", "Or"]);
const bootVariant = (v) => (typeof v === "string" ? v : v && typeof v === "object" ? v.variant : undefined);

/** A bootstrap Num literal's raw text an INTEGER literal (as isIntLit: radix, or no fraction / exponent)? */
const bootIntRaw = (raw) => /^0[xXbBoO]/.test(raw) || !/[.eE]/.test(raw);

/** nonIntShape over a bootstrap AExpr: is its value certainly NOT an integer? */
function bootNonInt(e, nonIntCell) {
  const k = e && e.k;
  const v = bootVariant(k);
  const d = k && k.data;
  switch (v) {
    case "Num": return !bootIntRaw(String(d.raw));
    case "Str": case "Bool": case "Template": return true;
    case "At": return nonIntCell(d.name);
    case "Unary": return bootVariant(d.op) === "Neg" ? bootNonInt(d.e, nonIntCell) : true;
    case "Binary": {
      const op = bootVariant(d.op);
      if (BOOT_ARITH.has(op)) return bootNonInt(d.l, nonIntCell) || bootNonInt(d.r, nonIntCell);
      return op === "Div" || BOOT_NEUTRAL_BIN.has(op);
    }
    case "Ternary": return bootNonInt(d.yes, nonIntCell) || bootNonInt(d.no, nonIntCell);
    default: return false;
  }
}

/**
 * The use events of ONE parsed §66 declaration (`item` from s66DeclReads; `src` its file's text), in
 * useEvents' shape. Every event's span is the declaration's extent (the coverage unit). `reads` counts
 * the `@name` reads per name (the caller's coverage check against the lexical mentions).
 */
export function s66DeclUseEvents(item, src, nonIntCell) {
  const out = [];
  const reads = new Map();
  if (!item.decl) return { events: out, reads }; // an instance extent (s66DeclReads): nothing classified
  const span = { start: item.start, end: item.end };
  const push = (name, sink) => { out.push({ name, sink, span, decl: null, pseudo: false }); reads.set(name, (reads.get(name) ?? 0) + 1); };
  /** Every `@name` anywhere under `o`, as `sink` (an unclassified position). */
  const deep = (o, sink) => {
    if (!o || typeof o !== "object") return;
    if (Array.isArray(o)) { for (const x of o) deep(x, sink); return; }
    if (o.k && bootVariant(o.k) === "At" && o.k.data && typeof o.k.data.name === "string") { push(o.k.data.name, sink); return; }
    for (const key of Object.keys(o)) if (key !== "span") deep(o[key], sink);
  };
  const expr = (e, sink) => {
    const k = e && e.k;
    const d = k && k.data;
    switch (bootVariant(k)) {
      case "At": return push(d.name, sink);
      case "Num": case "Str": case "Bool": case "NotLit": case "Variant": case "Name": return;
      case "Unary":
        return expr(d.e, bootVariant(d.op) === "Neg" ? sink : SINK_NEUTRAL);
      case "Binary": {
        const op = bootVariant(d.op);
        if (op === "Div") { expr(d.l, SINK_DIV); expr(d.r, SINK_DIV); return; }
        let s;
        if (BOOT_ARITH.has(op)) s = bootNonInt(e, nonIntCell) ? SINK_NEUTRAL : sink;
        else if (op === "Nullish") s = sink;
        else if (BOOT_NEUTRAL_BIN.has(op)) s = SINK_NEUTRAL;
        else s = sinkUnclear(`an operand of a §66 \`${op}\``);
        expr(d.l, s);
        expr(d.r, s);
        return;
      }
      case "Ternary": {
        expr(d.test, SINK_NEUTRAL);
        const s = bootNonInt(e, nonIntCell) ? SINK_NEUTRAL : sink;
        expr(d.yes, s);
        expr(d.no, s);
        return;
      }
      case "Template":
        for (const x of d.slots) expr(x, SINK_NEUTRAL);
        return;
      default:
        return deep(e, sinkUnclear(`a position in a §66 declaration that is not classified (${bootVariant(k) ?? "?"})`));
    }
  };
  const value = (v, sink) => {
    switch (bootVariant(v)) {
      case "NoValue": case "Quoted": case "Dur": return; // a literal (its lexical `@` mentions are the caller's coverage check)
      case "Bare": case "Paren": return expr(v.data.e, sink);
      default: return deep(v, sinkUnclear("a block value of a §66 declaration"));
    }
  };
  const decl = (dn) => {
    const ty = dn.ty ? src.slice(item.start + dn.ty.span.start - item.base, item.start + dn.ty.span.end - item.base).trim() : null;
    value(dn.own, ty ? sinkType(ty) : sinkUnclear(`flows into the untyped §66 declaration \`${dn.name}\` (its type is inferred from the value)`));
    for (const m of dn.mods) {
      const v = m.value;
      const resetList = m.name === "reset-on" && bootVariant(v) === "Bare" && bootVariant(v.data.e.k) === "ArrayLit"
        && v.data.e.k.data.elems.every((x) => bootVariant(x.k) === "At");
      if (resetList) { for (const x of v.data.e.k.data.elems) push(x.k.data.name, SINK_NEUTRAL); continue; }
      deep(v, sinkUnclear(`the \`${m.name}=\` modifier of a §66 declaration`));
    }
    deep(dn.validators, sinkUnclear("a validator argument of a §66 declaration"));
    for (const c of dn.body) {
      if (c && c.variant === "ChildField") decl(c.data.d);
      else deep(c, sinkUnclear("an engine state-child / watchdog of a §66 declaration"));
    }
    deep(dn.renders, sinkUnclear("the `renders` markup of a §66 declaration"));
    deep(dn.invs, sinkUnclear("an invariant of a §66 declaration"));
  };
  decl(item.decl);
  // s489-fix-s66-fu3 (#2356 item 7 — the narrow rule): a BARE name (`Name`) anywhere in the declaration
  // (`let <k:int=(b)/>` beside the cell `<b>`) — the bootstrap's parse reads it as a name, and which binding it
  // reads (the cell, a local of its name, nothing: E-SCOPE-001) is not resolved here. An unclear use of that
  // name: the caller keeps the events whose name is a cell (`nodeOf`), so a cell of that name is refused, never
  // decided around the read. Not a counted read (`reads` is the `@name` coverage check).
  const bareName = (o) => {
    if (!o || typeof o !== "object") return;
    if (Array.isArray(o)) { for (const x of o) bareName(x); return; }
    if (o.k && bootVariant(o.k) === "Name" && o.k.data && typeof o.k.data.name === "string") {
      out.push({ name: o.k.data.name, sink: sinkUnclear(`a bare \`${o.k.data.name}\` read in a §66 declaration (a cell's name — which binding it reads is not resolved here)`), span, decl: null, pseudo: false });
      return;
    }
    for (const key of Object.keys(o)) if (key !== "span") bareName(o[key]);
  };
  bareName(item.decl);
  return { events: out, reads };
}

/**
 * Is a number `lit` node an INTEGER literal (§66.3 rule 3: "An integer literal infers `int`")? A
 * hex / binary / octal literal (`0x10`, `0xE`, `0b101`, `0o17`) is one whatever its digits — `0xE`'s
 * `E` is a hex digit, not an exponent (the bootstrap's `numType` reads it so: analyze.scrml
 * `isRadixLiteral`); a decimal one is unless it has a fraction or an exponent (`5.0`, `1e3` are
 * `number`). Digit separators (`1_000`, `0x1_0`) change neither. (S239 r1: the `[.eE]` test alone
 * made `0xE` a `number`.)
 */
function isIntLit(e) {
  if (!e || e.kind !== "lit" || e.litType !== "number" || !Number.isInteger(e.value)) return false;
  const raw = String(e.raw ?? "");
  return /^0[xXbBoO]/.test(raw) || !/[.eE]/.test(raw);
}

/** Is an ExprNode an integer LITERAL (§66.3 rule 3: `int`) — `5`, `0x10`, `-5`, `(5)`? */
function isIntLiteralExpr(e) {
  if (!e) return false;
  if (e.kind === "lit") return isIntLit(e);
  if (e.kind === "unary" && (e.op === "-" || e.op === "+")) return isIntLiteralExpr(e.argument);
  return false;
}

/** Is an ExprNode provably an integer? `isInt(name)` answers for a `@name` operand (`self` counts as int). */
function isIntegerExpr(e, isInt, self) {
  if (!e) return false;
  switch (e.kind) {
    case "lit":
      return isIntLit(e);
    case "unary":
      return (e.op === "-" || e.op === "+") && isIntegerExpr(e.argument, isInt, self);
    case "binary":
      return ["+", "-", "*", "%"].includes(e.op) && isIntegerExpr(e.left, isInt, self) && isIntegerExpr(e.right, isInt, self);
    case "ident":
      return typeof e.name === "string" && e.name.startsWith("@") && (e.name.slice(1) === self || isInt(e.name.slice(1)));
    default:
      return false;
  }
}

/**
 * Every write to `@name` across the project, judged for integer-ness from the write EVENTS impl#1's
 * trees yield (writeEvents — structured nodes AND raw text, each event judged on its own):
 *   "int"      — each write is `@x = <integer expr>`, `@x += / -= / *= / %= <integer expr>`, `@x++` /
 *                `@x--`, or `reset(@x)` (back to its integer initializer);
 *   "not-int"  — some write's value is not provably integer, or the cell is an operand of `/`;
 *   "unknown"  — some write is of unknown kind (see writeEvents), OR a lexical write site of `@name`
 *                in a file lies outside every tree node that yielded a write event for it there (a
 *                write the tree did not surface — the text check only ever adds this reason).
 * Events are gathered by NAME across every project file (over-inclusion only makes the verdict
 * stricter); an OPERAND `@x` is `int` only by its own declaration as resolved from the file the
 * write sits in (`resolver.isIntCell`), or when `undecided(fi, x)` holds — a cell whose `:int` /
 * `:number` is being decided from its uses: the write then also makes it flow into `@name` (an edge
 * decideIntCells reads from useEvents) — unresolvable → not int.
 * @param {Array<{ path: string, ast: object, source: string }>} files
 */
const COMMENT_SPANS_MEMO = new WeakMap();
/** Spans of impl#1's `comment` nodes whose source text there IS the comment's text (memoized per AST). */
export function commentSpans(ast, source) {
  if (!ast || typeof ast !== "object") return [];
  if (COMMENT_SPANS_MEMO.has(ast)) return COMMENT_SPANS_MEMO.get(ast);
  const out = [];
  walkAst(ast, (n) => {
    if (n.kind !== "comment" || typeof n.value !== "string" || n.value.trim() === "") return;
    const sp = n.span;
    if (!sp || typeof sp.start !== "number" || typeof sp.end !== "number" || sp.start > sp.end || sp.end > source.length) return;
    if (source.slice(sp.start, sp.end).includes(n.value.trim())) out.push({ start: sp.start, end: sp.end });
  });
  COMMENT_SPANS_MEMO.set(ast, out);
  return out;
}

function intWriteVerdict(name, files, resolver, undecided = () => false) {
  let verdict = "int";
  const worse = (v) => { if (v === "unknown" || verdict === "int") verdict = verdict === "unknown" ? "unknown" : v; };
  for (let fi = 0; fi < files.length; fi++) {
    const isInt = (x) => resolver.isIntCell(fi, x) || undecided(fi, x);
    const evs = writeEvents(files[fi].ast, files[fi].path).filter((e) => e.name === name);
    for (const e of evs) {
      if (e.w === "assign") {
        if (!["=", "+=", "-=", "*=", "%="].includes(e.op) || !isIntegerExpr(e.value, isInt, name)) worse("not-int");
      } else if (e.w === "div" || e.w === "float") worse("not-int");
      else if (e.w === "unknown") worse("unknown");
    }
    // Coverage: every lexical write site must sit inside a tree node that yielded a write event — or
    // inside a `comment` node, text impl#1 reads as no code at all (walkEvents), where the span is
    // the comment's own text in this file (a re-parsed body's spans are relative — never trusted).
    const covers = [...evs.filter((e) => e.w !== "div" && e.span).map((e) => e.span), ...commentSpans(files[fi].ast, files[fi].source ?? "")];
    for (const at of lexicalWriteSites(files[fi].source ?? "", name, false)) {
      if (!covers.some((s) => at >= s.start && at < s.end)) { worse("unknown"); break; }
    }
  }
  return verdict;
}

// ---------------------------------------------------------------------------
// `:int` or `:number` — decided from the cell's USES (S486,
// ruling:user-voice-scrml.md-S486-fix-literal-int-from-uses)
//
// An untyped legacy cell whose §66.3 type is `int` — an integer literal (`<b> = 5`, rule 3), or an
// initializer whose int-ness impl#1 reads as a JS number (`5 + 3`, `@s.length + 1`, rule 5(c) / (f)),
// or one that reads such a cell (`@b + 1`) — is UNDECIDED: impl#1 runs it as a JS number, so `:int`
// and `:number` are both candidates. The owner ruled (verbatim): "scan the cell's uses in impl#1's
// tree — any int-typed use and no number-only use (`/`, float write) → `:int`; any number-only use
// and no int use → `:number`; both or unclear → refuse and report."
//
// A USE is every `@cell` occurrence impl#1's tree holds, classified by where its value goes (its
// SINK, useEvents):
//   int          a position whose type admits `int` but not `number` (admitsIntNotNumber): the
//                initializer of / a write to an `int` cell, `let x: int = …`, `return` in a `-> int`
//                function, an `int` parameter, an `int` struct field, an index `xs[…]`, the position /
//                count argument of a string or tape method (`.slice(…)`, `.charAt(…)` …) — each one an
//                E-TYPE-031 on the bootstrap for a `:number` value (probed S486);
//   number-only  an operand of `/` (`int / int` is E-INT-DIVISION), and a write that is not provably
//                integer (`@b = 1.5`, `@b = @b / 2`, `@b += 0.5`, a write impl#1's tree cannot judge,
//                a write-implying attribute — intWriteVerdict);
//   neutral      a position where `int` and `number` both hold: display, a comparison, a condition, a
//                `number` position (S404, SPEC §7.5.1: `int` refines `number` — an `int` flows into a
//                `number` freely), a host call (`Math.*`, `String(…)` — §7.5.1 leaves host calls out of
//                the argument check), string concatenation, a value whose arithmetic is already
//                non-integer (`@b * 1.5`);
//   flows into   the initializer of / a write to ANOTHER undecided cell — an edge: that cell is `:int`
//                only if this one is (it is decided TOGETHER with this one);
//   unclear      anything else — an untyped local / an undeclared return / an array element (their
//                type is inferred FROM the value), a call this file does not declare, a method argument
//                of unknown type, a lambda, an escape hatch, text impl#1 keeps unparsed, a mention the
//                tree does not account for (coverage), a `^{}` meta block, a project file impl#1 cannot
//                read, and a file that may hold a §66 declaration (hasS66Opener — impl#1 does not
//                represent what it reads).
// ---------------------------------------------------------------------------

const SINK_NEUTRAL = Object.freeze({ k: "neutral" });
/** impl#1 statement kinds whose statement lists are blocks (their own scope) outside a function too. */
const BLOCK_STMT_KINDS = new Set(["if-stmt", "for-stmt", "while-stmt", "do-while-stmt", "match-arm-block", "transaction-block"]);
const SINK_DIV = Object.freeze({ k: "div" });
const sinkUnclear = (why) => ({ k: "unclear", why });
const sinkType = (type) => ({ k: "type", type });
const sinkCell = (name) => ({ k: "cell", name });

/** Host functions whose arguments are JS values (§7.5.1: host calls are outside the argument check). */
const HOST_FNS = new Set(["String", "Number", "Boolean", "parseInt", "parseFloat", "isNaN", "isFinite", "alert"]);
/** Host objects whose methods take JS numbers / values (`Math.max(@b, 1)`, `console.log(@b)`). */
const HOST_OBJECTS = new Set(["Math", "console", "JSON", "Number", "String"]);
/**
 * String / tape methods whose LEADING arguments are positions or counts (`int` on the bootstrap: a
 * `:number` argument to `.slice` / `.charAt` is E-TYPE-031, probed S486) → how many leading arguments.
 */
const INT_ARG_METHODS = new Map([
  ["slice", 2], ["substring", 2], ["substr", 2], ["charAt", 1], ["charCodeAt", 1], ["codePointAt", 1], ["at", 1],
  ["padStart", 1], ["padEnd", 1], ["repeat", 1], ["toFixed", 1], ["toPrecision", 1],
]);
/** Methods of a NUMBER receiver — the cell read there is neutral. */
const NUMBER_METHODS = new Set(["toFixed", "toPrecision", "toString", "toLocaleString"]);
/** Binary operators whose result is a `bool` whatever their operands' numeric kind. */
const NEUTRAL_BINARY_OPS = new Set(["&&", "||", "===", "!==", "is", "is not", "instanceof", "in"]);

/**
 * Is an expression's value certainly NOT an integer — a string, a bool, a comparison, a `/` result,
 * arithmetic with a non-integer literal or a cell `nonIntCell` names (`@b * 1.5` is `number` whatever
 * `b` is)? Then the cells read inside it do not reach the sink as themselves.
 */
function nonIntShape(e, nonIntCell) {
  if (!e || typeof e !== "object") return false;
  switch (e.kind) {
    case "lit":
      return e.litType === "number" ? !isIntLit(e) : e.litType !== "not";
    case "ident":
      return typeof e.name === "string" && e.name.startsWith("@") && nonIntCell(e.name.slice(1));
    case "unary":
      return e.op === "-" || e.op === "+" ? nonIntShape(e.argument, nonIntCell) : e.op === "!";
    case "binary":
      if (ARITH_OPS.has(e.op)) return nonIntShape(e.left, nonIntCell) || nonIntShape(e.right, nonIntCell);
      return e.op === "/" || COMPARE_OPS.has(e.op) || NEUTRAL_BINARY_OPS.has(e.op);
    case "ternary":
      return nonIntShape(e.consequent, nonIntCell) || nonIntShape(e.alternate, nonIntCell);
    default:
      return false;
  }
}

/** The element type of a sequence type (`int[]`, `int[append]` → `int`), or null. */
function seqElemType(t) {
  const m = String(t).trim().match(/^(.*?)\s*\[[^\]]*\]$/s);
  return m && m[1].trim() ? m[1].trim() : null;
}

/**
 * A struct type's field types from impl#1's `type-decl` raw text (`{ n : int, s : string }`) — or
 * null when any member cannot be read as `name : type`.
 */
export function structFieldTypes(raw) {
  const s = String(raw ?? "").trim();
  if (!s.startsWith("{") || !s.endsWith("}")) return null;
  const body = s.slice(1, -1);
  const out = new Map();
  let depth = 0;
  let from = 0;
  const take = (part) => {
    const p = part.trim();
    if (!p) return true;
    const m = p.match(/^([A-Za-z_$][\w$]*)\s*:\s*([\s\S]+)$/);
    if (!m) return false;
    out.set(m[1], m[2].trim());
    return true;
  };
  for (let i = 0; i <= body.length; i++) {
    const ch = body[i];
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") depth--;
    else if (i === body.length || ((ch === "," || ch === "\n") && depth === 0)) {
      if (!take(body.slice(from, i))) return null;
      from = i + 1;
    }
  }
  return out;
}

/** A declared return type without its failure part (`int ! E` → `int`). */
const returnValueType = (t) => String(t).replace(/\s+!\s*[A-Za-z_$][\w$.]*\s*$/, "").trim();

/**
 * Every value-use impl#1's tree of one file holds, with where the value goes — `{ name, sink, span,
 * decl, pseudo }`:
 *   name    a cell (`@name` → `name`), or — `pseudo` — a LOCAL / a FUNCTION RETURN whose type the
 *           bootstrap infers from the value (`~<n>:<local>` / `fn:<name>`): an untyped `let x = @b`
 *           is `int` exactly when `@b` is (probed S486: `let s = @n; let t: int = s` is E-TYPE-031 for
 *           a `number` `@n`, and so is an untyped `function f() { return @n; }` read into an `int`),
 *           so a local / an untyped function's return is a node of the decision graph like a cell —
 *           its uses are the uses of the value (a reassignment of a local is not checked, so it is not
 *           a use);
 *   sink    per the section header (neutral / div / unclear / a declared `type` / a `cell` it flows
 *           into / a pseudo `node` it flows into);
 *   span    the innermost non-expression node holding it (the coverage unit, as in writeEvents);
 *   decl    the legacy declaration whose initializer holds it (null elsewhere).
 * BY CONSTRUCTION every position not named below is `unclear`: an expression under any other node,
 * and every `@name` of a raw string that no parsed child of the same node mentions.
 * Returns { events, locals: [{ id, name, scope }], fns: Map name → { node } (untyped returns) }.
 * cx: { sig(name) → { params, untypedReturn } | null — a file-scope function of this file;
 *       fields(type) → Map | null — a struct's field types; nonIntCell(name) → is `@name` certainly not
 *       an integer; filePath }
 */
export function useEvents(root, cx) {
  const out = [];
  const locals = [];
  const fns = new Map();
  const seen = new WeakSet();
  let localSeq = 0;
  const push = (name, sink, x, pseudo = false) => out.push({ name, sink, span: x.own, decl: x.decl, pseudo });
  const mentions = (obj, sink, x) => { for (const nm of deepMentions(obj)) push(nm, sink, x); };
  const nonInt = (e) => nonIntShape(e, cx.nonIntCell);
  const sinkNode = (id) => ({ k: "node", id });
  /** A whole-value write `@y = v`: into `@y`'s declared type when it has one (so an array / object
   *  literal's members resolve against it), else into the cell (decided in classify). */
  const cellSink = (y) => {
    const t = cx.declType ? cx.declType(y) : null;
    return t ? sinkType(t) : sinkCell(y);
  };
  /** Declare an untyped local in the current scope: its initializer flows into it. */
  const newLocal = (name, x) => {
    const id = `~${++localSeq}:${name}`;
    x.scope.set(name, id);
    locals.push({ id, name, scope: x.scopeSpan });
    return id;
  };

  /**
   * `${…}` segments of a template literal — or, `bare`, of a QUOTED attribute value holding `${…}`
   * (§5.5.3: a live template; S239 #2233 HIGH-1) — sliced by impl#1's own slicer (the one codegen
   * emits from, `sliceTemplateText`): each interpolation read as an expression into text (neutral,
   * a §14.13.1 text sink); one impl#1's parser cannot read → its mentions are unclear. The text
   * around them is data (a template's literal parts / a quoted value, §5).
   */
  const templateUses = (raw, x, bare = false) => {
    for (const seg of sliceTemplateText(String(raw ?? ""), { bare }).segments) {
      if (seg.kind !== "expr") { mentions(seg.text, SINK_NEUTRAL, x); continue; }
      let e = null;
      try {
        e = captureTrailingContentWarnings(() => parseExprToNode(seg.text, cx.filePath, 0)).result;
      } catch { e = null; }
      if (e && typeof e === "object" && e.kind !== "escape-hatch" && !hasLostTrailingContent(e)) expr(e, SINK_NEUTRAL, x);
      else mentions(seg.text, sinkUnclear("an interpolation of a template literal impl#1's parser does not read"), x);
    }
  };

  const callUses = (c, args, sink, x) => {
    const sub = (e, s) => expr(e, s, x);
    if (c && c.kind === "ident" && typeof c.name === "string" && !c.name.startsWith("@")) {
      if (c.name === "reset" || HOST_FNS.has(c.name)) return sub(args, SINK_NEUTRAL);
      const f = x.scope.has(c.name) ? null : cx.sig(c.name);
      if (!f) return sub(args, sinkUnclear(`an argument of \`${c.name}(…)\`, which is not one file-scope function of this file`));
      args.forEach((a, i) => {
        const p = f.params[i];
        const t = p && typeof p.typeAnnotation === "string" && p.typeAnnotation.trim() ? p.typeAnnotation.trim() : null;
        sub(a, t ? sinkType(t) : sinkUnclear(`an argument of \`${c.name}(…)\` with no declared parameter type`));
      });
      // an untyped function's return value flows on from each call site (`fn:<name>`)
      if (f.untypedReturn) push(`fn:${c.name}`, sink, x, true);
      return;
    }
    if (c && c.kind === "member" && typeof c.property === "string") {
      if (c.object && c.object.kind === "ident" && HOST_OBJECTS.has(c.object.name)) return sub(args, SINK_NEUTRAL);
      sub(c.object, NUMBER_METHODS.has(c.property) ? SINK_NEUTRAL : sinkUnclear(`the receiver of \`.${c.property}(…)\``));
      const nInt = INT_ARG_METHODS.get(c.property) ?? 0;
      args.forEach((a, i) => sub(a, i < nInt ? sinkType("int") : sinkUnclear(`an argument of \`.${c.property}(…)\``)));
      return;
    }
    // an immediately-called lambda with no arguments: its result IS the call's value
    if (args.length === 0 && c && (c.kind === "lambda" || (c.kind === "escape-hatch" && c.nativeKind === "ArrowFunctionExpression"))) return sub(c, sink);
    sub(c, sinkUnclear("a callee that is not a named function"));
    sub(args, sinkUnclear("an argument of a call whose callee is not a named function"));
  };

  /** A lambda: its params shadow; its result goes where the lambda goes only as a handler (neutral). */
  const lambdaUses = (params, body, sink, x, bodyIsBlock) => {
    const scope = new Map(x.scope);
    for (const p of Array.isArray(params) ? params : []) {
      const nm = typeof p === "string" ? p : p?.name;
      if (typeof nm === "string") scope.set(nm.replace(/[:=].*$/s, "").trim(), null);
    }
    const ret = sink.k === "neutral" ? SINK_NEUTRAL : sinkUnclear("the result of a lambda (its type is inferred from the body)");
    const y = { ...x, scope, ret, inFn: true };
    if (bodyIsBlock) return stmtsUses(body, y);
    return expr(body, ret, y);
  };

  const expr = (e, sink, x) => {
    if (!e || typeof e !== "object") return;
    if (Array.isArray(e)) { for (const z of e) expr(z, sink, x); return; }
    const sub = (z, s) => expr(z, s, x);
    switch (e.kind) {
      case "ident":
        if (typeof e.name !== "string") return;
        if (e.name.startsWith("@")) return push(e.name.slice(1), sink, x);
        if (x.scope.get(e.name)) return push(x.scope.get(e.name), sink, x, true);
        return;
      case "lit":
        if (e.litType === "template" && e.hasInterpolation) return templateUses(e.raw, x);
        return mentions(e.raw, SINK_NEUTRAL, x); // text inside a string literal reads nothing
      case "unary":
        if (e.op === "-" || e.op === "+") return sub(e.argument, sink);
        if (["!", "typeof", "void", "++", "--"].includes(e.op)) return sub(e.argument, SINK_NEUTRAL);
        return sub(e.argument, sinkUnclear(`the operand of \`${e.op}\``));
      case "update":
        return sub(e.argument, SINK_NEUTRAL);
      case "binary": {
        if (e.op === "/") { sub(e.left, SINK_DIV); sub(e.right, SINK_DIV); return; }
        let s;
        if (ARITH_OPS.has(e.op)) s = nonInt(e) ? SINK_NEUTRAL : sink;
        else if (e.op === "??") s = sink;
        else if (COMPARE_OPS.has(e.op) || NEUTRAL_BINARY_OPS.has(e.op)) s = SINK_NEUTRAL;
        else s = sinkUnclear(`an operand of \`${e.op}\``);
        sub(e.left, s);
        sub(e.right, s);
        return;
      }
      case "ternary": {
        sub(e.condition, SINK_NEUTRAL);
        const s = nonInt(e) ? SINK_NEUTRAL : sink;
        sub(e.consequent, s);
        sub(e.alternate, s);
        return;
      }
      case "assign": {
        const t = e.target ?? e.left;
        const v = e.value ?? e.right;
        if (t && t.kind === "ident" && typeof t.name === "string" && t.name.startsWith("@")) {
          const y = t.name.slice(1);
          push(y, SINK_NEUTRAL, x); // the target: its write is judged by intWriteVerdict
          if (["=", "+=", "-=", "*=", "%="].includes(e.op)) return sub(v, e.op === "=" ? cellSink(y) : sinkCell(y));
          if (e.op === "/=") return sub(v, SINK_DIV);
          return sub(v, sinkUnclear(`the value of \`${e.op}\``));
        }
        // a local's reassignment is not a use (the bootstrap types a local from its initializer only)
        if (t && t.kind === "ident" && x.scope.get(t.name)) {
          push(x.scope.get(t.name), SINK_NEUTRAL, x, true);
          return sub(v, e.op === "/=" ? SINK_DIV : SINK_NEUTRAL);
        }
        sub(t, SINK_NEUTRAL);
        return sub(v, sinkUnclear("a value written into a field / element / name not resolved here"));
      }
      case "call":
        return callUses(e.callee, Array.isArray(e.args) ? e.args : [], sink, x);
      case "member":
        return sub(e.object, NUMBER_METHODS.has(e.property) ? SINK_NEUTRAL : sinkUnclear(`the object of \`.${e.property}\``));
      case "index":
        sub(e.object, sinkUnclear("an indexed value"));
        return sub(e.index, sinkType("int"));
      case "array": {
        const el = sink.k === "type" ? seqElemType(sink.type) : null;
        return sub(e.elements, el ? sinkType(el) : sink.k === "neutral" ? SINK_NEUTRAL : sinkUnclear("an element of an array literal (its type is inferred from the elements)"));
      }
      case "object": {
        const fs = sink.k === "type" ? cx.fields(sink.type) : null;
        for (const p of Array.isArray(e.props) ? e.props : []) {
          if (!p || p.kind !== "prop" || p.computed) { sub(p, sinkUnclear("a computed / spread member of an object literal")); continue; }
          const ft = fs?.get(p.key);
          sub(p.value, ft ? sinkType(ft) : sink.k === "neutral" ? SINK_NEUTRAL : sinkUnclear(`the field \`${p.key}\` of an object literal (its struct type is not resolved here)`));
        }
        return;
      }
      case "lambda": {
        const b = e.body;
        if (b && b.kind === "expr" && b.value) return lambdaUses(e.params, b.value, sink, x, false);
        return mentions(e, sinkUnclear("a lambda body impl#1 does not hold as an expression"), x);
      }
      case "escape-hatch":
        return escapeUses(e, sink, x);
      case "sql-ref":
      case "input-state-ref":
      case "reset-expr":
        return mentions(e, SINK_NEUTRAL, x);
      default:
        return mentions(e, sinkUnclear(`an expression of kind '${e.kind}'`), x);
    }
  };

  /**
   * An expression impl#1's scrml parser kept as raw text (an escape hatch): read with impl#1's own
   * statement parser (the acorn-based ScrmlParser writeEvents uses) — an arrow function's block body
   * as statements, any other text as one expression. Unreadable → every mention is unclear.
   */
  const escapeUses = (e, sink, x) => {
    const raw = typeof e.raw === "string" ? e.raw : "";
    if (e.nativeKind === "ArrowFunctionExpression" && typeof e.bodyRaw === "string") {
      const r = parseRaw(e.bodyRaw);
      if (r) return lambdaUses(e.params, { es: r, raw: e.bodyRaw }, sink, x, true);
    } else if (raw) {
      const r = parseRaw(raw);
      const body = r?.body ?? [];
      if (r && body.length === 1 && body[0].type === "ExpressionStatement") return esStmtUses(body[0].expression, sink, x, raw, true);
      // statements where only their effects matter (a handler body): each one read on its own
      if (r && sink.k === "neutral") return stmtsUses({ es: r, raw }, { ...x, ret: sinkUnclear("a `return` in a handler body") });
      // `@x is …` (§42 presence / variant / value test — impl#1 keeps `is` as raw text): a bool test
      // of one cell, whatever its numeric kind
      const is = raw.match(IS_TEST_TEXT);
      if (is) return push(is[1], SINK_NEUTRAL, x);
    }
    return mentions(raw || e, sinkUnclear("an expression impl#1 keeps as raw text (an escape hatch)"), x);
  };
  const parseRaw = (s) => {
    try {
      const r = parseStatements(s);
      return r && r.ast && !r.error ? r.ast : null;
    } catch { return null; }
  };

  /** Statements of a lambda / handler body: impl#1 nodes, or an ESTree `{ es, raw }` from parseRaw. */
  const stmtsUses = (body, x) => {
    if (body && body.es) {
      const seenNames = esMentions(body.es);
      for (const nm of new Set(mentionsIn(body.raw))) {
        if (seenNames.has(nm)) continue;
        // a mention the ESTree dropped: inside a `?{…}` SQL block it is a bound parameter (neutral)
        push(nm, inSqlBlock(body.raw, nm) ? SINK_NEUTRAL : sinkUnclear("text impl#1's statement parser drops"), x);
      }
      return esStmtUses(body.es, null, x, body.raw, false);
    }
    return visit(body, x, x.own);
  };

  /** ESTree (impl#1's ScrmlParser output) — statements and expressions, mapped onto the same sinks. */
  const esStmtUses = (n, sink, x, raw, isExpr) => {
    if (!n || typeof n !== "object") return;
    if (isExpr) {
      let e = null;
      try { e = esTreeToExprNode(n, cx.filePath, 0, raw); } catch { e = null; }
      if (e && typeof e === "object" && e.kind !== "escape-hatch") return expr(e, sink, x);
      return mentions([...esMentions(n)].map((m) => "@" + m), sinkUnclear("an expression impl#1's converter does not read"), x);
    }
    // A block — and a `for` head's `let` — is its own scope: a `let` inside never replaces an outer
    // local of the same name (S239 #2233 LOW-1 — not left to the coverage check alone).
    if ((n.type === "BlockStatement" || n.type === "ForStatement") && x.blockOf !== n) {
      return esStmtUses(n, sink, { ...x, scope: new Map(x.scope), blockOf: n }, raw, false);
    }
    const S = (s) => esStmtUses(s, null, x, raw, false);
    const E = (e, s) => esStmtUses(e, s, x, raw, true);
    switch (n.type) {
      case "Program":
      case "BlockStatement":
        for (const s of n.body ?? []) S(s);
        return;
      case "ExpressionStatement":
        return E(n.expression, SINK_NEUTRAL);
      case "VariableDeclaration":
        for (const d of n.declarations ?? []) {
          if (d.id?.type === "Identifier") {
            const id = newLocal(d.id.name, x);
            push(id, SINK_NEUTRAL, x, true);
            if (d.init) E(d.init, sinkNode(id));
          }
          else if (d.init) E(d.init, sinkUnclear("a destructuring declaration"));
        }
        return;
      case "ReturnStatement":
        return n.argument ? E(n.argument, x.ret ?? sinkUnclear("a `return` whose function's type is not resolved here")) : undefined;
      case "IfStatement":
        E(n.test, SINK_NEUTRAL); S(n.consequent); S(n.alternate);
        return;
      case "WhileStatement":
      case "DoWhileStatement":
        E(n.test, SINK_NEUTRAL); S(n.body);
        return;
      case "ForStatement":
        if (n.init) { if (n.init.type === "VariableDeclaration") S(n.init); else E(n.init, SINK_NEUTRAL); }
        if (n.test) E(n.test, SINK_NEUTRAL);
        if (n.update) E(n.update, SINK_NEUTRAL);
        S(n.body);
        return;
      case "EmptyStatement":
      case "BreakStatement":
      case "ContinueStatement":
        return;
      default:
        return mentions([...esMentions(n)].map((m) => "@" + m), sinkUnclear(`a \`${n.type}\` impl#1's converter does not read`), x);
    }
  };

  const visit = (n, x, own) => {
    if (!n || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const z of n) visit(z, x, own); return; }
    const isNode = typeof n.kind === "string";
    const xo = { ...x, own };
    if (isNode && EXPR_KINDS.has(n.kind)) return expr(n, sinkUnclear(`an expression held by ${x.where}`), { ...xo, decl: null });
    let me = own;
    // A node's own span counts where it is a real extent of the file: inside its owner, or — an `if=` /
    // `else-if=` chain's later branches lie past the chain node's span — where the source there is the
    // node's own text. A re-parsed handler statement carries offsets relative to the handler text
    // (S486 probe: `start > end`), so a span that fails both keeps the owner's.
    const sp = n.span;
    const real = sp && typeof sp.start === "number" && typeof sp.end === "number" && sp.start <= sp.end && sp.end <= (cx.source ?? "").length;
    const inside = real && (!own || (sp.start >= own.start && sp.end <= own.end));
    const ownText = real && (n.kind === "markup" ? (cx.source ?? "").startsWith(`<${n.tag}`, sp.start)
      : typeof n.raw === "string" && n.raw.trim() !== "" && (cx.source ?? "").slice(sp.start, sp.end).includes(n.raw.trim()));
    if (inside || ownText) me = { start: sp.start, end: sp.end };
    const xm = { ...x, own: me, decl: null };
    const done = new Set(["span"]);
    const E = (key, sink, decl = null) => { done.add(key); if (n[key] && typeof n[key] === "object") expr(n[key], sink, { ...xm, decl }); };
    const attrSink = () => (x.compAttr ? sinkUnclear("a component attribute (its declared type is not resolved here)") : SINK_NEUTRAL);
    let inner = isNode ? { ...xm, where: `a \`${n.kind}\`` } : xm;
    if (isNode) {
      switch (n.kind) {
        case "string-literal":
          // a quoted attribute value holding `${…}` is a live template (§5.5.3): its interpolations
          // are code — never prose (S239 #2233 HIGH-1)
          if (typeof n.value === "string" && n.value.includes("${")) return templateUses(n.value, xm, true);
          return mentions(n.value, SINK_NEUTRAL, xm); // an attribute's literal text (data, §5)
        case "comment":
        case "text":
          return mentions(n.value, SINK_NEUTRAL, xm); // prose
        case "sql": {
          // `${…}` in a query is a bound parameter: its value's numeric kind does not matter — but the
          // expression is code (`${pick(@x)}` passes `@x` to `pick`), read like a template's
          // interpolation (S239 #2233 LOW-2; the HIGH-1 class). The SQL text around it is data.
          if (typeof n.query === "string") templateUses(n.query, xm, true);
          mentions(Object.entries(n).filter(([k]) => k !== "query" && k !== "span").map(([, v]) => v), SINK_NEUTRAL, xm);
          return;
        }
        case "guarded-expr": {
          // `expr !{ .V :> handler, … }`: an arm's handler is evaluated for its effect when the guarded
          // node is a statement; where the guarded value flows on, the arm's value flows with it.
          // The arms' own spans are offsets of the re-read handler text, so the guarded node's is kept.
          done.add("arms");
          const armSink = n.guardedNode?.kind === "bare-expr" ? SINK_NEUTRAL : sinkUnclear("a `!{}` arm whose value flows on");
          for (const a of Array.isArray(n.arms) ? n.arms : []) if (a && a.handlerExpr) expr(a.handlerExpr, armSink, xm);
          break;
        }
        case "state-decl": {
          const ann = typeof n.typeAnnotation === "string" && n.typeAnnotation.trim() ? n.typeAnnotation.trim() : null;
          // a write `@x = v` (impl#1 builds it as a non-structural state-decl): the target `@x` itself
          if (!isCellDecl(n) && typeof n.name === "string") push(n.name, SINK_NEUTRAL, xm);
          E("initExpr", ann ? sinkType(ann) : isCellDecl(n) ? sinkCell(n.name) : cellSink(n.name), isCellDecl(n) ? n : null);
          break;
        }
        case "let-decl":
        case "const-decl": {
          const ann = typeof n.typeAnnotation === "string" && n.typeAnnotation.trim() ? n.typeAnnotation.trim() : null;
          if (ann) { if (typeof n.name === "string") x.scope.set(n.name, null); E("initExpr", sinkType(ann)); }
          else if (typeof n.name === "string" && /^[A-Za-z_$][\w$]*$/.test(n.name)) {
            const id = newLocal(n.name, x);
            push(id, SINK_NEUTRAL, xm, true); // the declaration's own mention (coverage)
            E("initExpr", sinkNode(id));
          }
          else E("initExpr", sinkUnclear("a destructuring declaration"));
          break;
        }
        case "tilde-decl":
          // `x = v` on a declared local (impl#1 reads it as a tilde-decl): a reassignment, not a use
          if (x.scope.get(n.name)) { push(x.scope.get(n.name), SINK_NEUTRAL, xm, true); E("initExpr", SINK_NEUTRAL); }
          else E("initExpr", sinkUnclear(`the binding \`${n.name}\` (its type is inferred from the value)`));
          break;
        case "return-stmt":
          E("exprNode", x.ret ?? sinkUnclear("a `return` outside a function"));
          break;
        case "bare-expr":
        case "expr":
        case "variable-ref":
          E("exprNode", attrSink());
          break;
        case "call-ref":
          done.add("args");
          done.add("argExprNodes");
          callUses({ kind: "ident", name: n.name }, Array.isArray(n.argExprNodes) ? n.argExprNodes : [], SINK_NEUTRAL, xm);
          break;
        case "if-stmt":
        case "while-stmt":
        case "if-expr":
          E("condExpr", SINK_NEUTRAL);
          break;
        case "when-effect":
          for (const d of Array.isArray(n.dependencies) ? n.dependencies : []) if (typeof d === "string") push(d.replace(/^@/, ""), SINK_NEUTRAL, xm);
          done.add("dependencies");
          E("bodyExpr", SINK_NEUTRAL);
          break;
        case "for-stmt":
          if (n.cStyleParts && typeof n.cStyleParts === "object") {
            done.add("iterExpr");
            done.add("cStyleParts");
            expr(n.cStyleParts.initExpr, sinkUnclear("a `for` head's initializer"), xm);
            expr(n.cStyleParts.condExpr, SINK_NEUTRAL, xm);
            expr(n.cStyleParts.updateExpr, SINK_NEUTRAL, xm);
          } else E("iterExpr", sinkUnclear("the iterable of a `for`"));
          break;
        case "function-decl": {
          const typed = typeof n.returnTypeAnnotation === "string" && n.returnTypeAnnotation.trim();
          const scope = new Map(x.scope);
          for (const p of Array.isArray(n.params) ? n.params : []) if (p && typeof p.name === "string") scope.set(p.name, null);
          // an untyped function's return is the pseudo node `fn:<name>` when it is a file-scope one
          const fnNode = !typed && typeof n.name === "string" && cx.sig(n.name)?.node === n ? `fn:${n.name}` : null;
          if (fnNode) fns.set(n.name, { node: n });
          const ret = typed ? sinkType(returnValueType(n.returnTypeAnnotation)) : fnNode ? sinkNode(fnNode) : sinkUnclear("a `return` of a function whose return type is inferred and whose calls are not resolved here");
          inner = { ...inner, inFn: true, ret, scope, scopeSpan: me };
          break;
        }
        case "match-stmt":
        case "match-expr":
        case "switch-stmt":
          E("headerExpr", SINK_NEUTRAL);
          break;
        case "match-arm-inline":
          E("resultExpr", sinkUnclear("a `match` arm's result"));
          break;
        case "reactive-array-mutation":
          E("argExprs", sinkUnclear(`an argument of \`.${n.method}(…)\``));
          break;
        case "reactive-nested-assign":
          E("valueExpr", sinkUnclear("a value written into a field"));
          break;
        case "markup":
          // a component call site — impl#1's own pre-NR test (ast-builder: an uppercase tag); this
          // tool runs before name resolution, so the tag is read, not NR's resolved kind
          if (typeof n.tag === "string" && /^[A-Z]/.test(n.tag)) { done.add("attrs"); visit(n.attrs, { ...inner, compAttr: true }, me); }
          inner = { ...inner, compAttr: false };
          break;
        default:
          break;
      }
    }
    // A statement list under a node (an `if` branch, a loop body, a function body …) is a block: its
    // own scope, so a `let` inside never replaces an outer local of the same name (S239 #2233 LOW-1 —
    // soundness not left to the coverage check alone). Its locals' scope span is the owning node's.
    const blockOf = (v) => (isNode && Array.isArray(v) && (inner.inFn || BLOCK_STMT_KINDS.has(n.kind)) ? { ...inner, scope: new Map(inner.scope), scopeSpan: me } : inner);
    for (const [k, v] of Object.entries(n)) if (!done.has(k) && v && typeof v === "object") visit(v, blockOf(v), me);
    // A raw string's `@name` that no parsed child of the same node accounts for is text impl#1 did not read.
    let parsed = null;
    for (const [k, v] of Object.entries(n)) {
      if (k === "span" || k === "kind" || typeof v !== "string" || !v.includes("@")) continue;
      parsed ??= parsedMentions(Object.values(n).filter((z) => z && typeof z === "object"));
      for (const nm of new Set(mentionsIn(v))) if (!parsed.has(nm)) push(nm, sinkUnclear(`text impl#1 keeps unparsed (\`${isNode ? n.kind : "…"}.${k}\`)`), xm);
    }
  };
  const top = { where: "the file", inFn: false, ret: null, compAttr: false, scope: new Map(), scopeSpan: null, decl: null, own: null };
  visit(root, top, null);
  return { events: out, locals, fns };
}

/**
 * The cells a parsed subtree accounts for: every `@name` it mentions, and the target of every write
 * node impl#1 builds without the `@` (`@x = v` → a state-decl named `x`; `@xs.push(…)` → a
 * reactive-array-mutation targeting `xs`).
 */
function parsedMentions(obj) {
  const out = deepMentions(obj);
  walkAst(obj, (n) => {
    if (n.kind === "state-decl" && typeof n.name === "string") out.add(n.name);
    if ((n.kind === "reactive-array-mutation" || n.kind === "reactive-nested-assign") && typeof n.target === "string") out.add(n.target.replace(/^@/, ""));
  });
  return out;
}

/** Does every occurrence of `@name` in `raw` sit inside a `?{ … }` SQL block? */
function inSqlBlock(raw, name) {
  const s = String(raw ?? "");
  const blocks = [];
  for (let i = s.indexOf("?{"); i !== -1; i = s.indexOf("?{", i + 2)) blocks.push([i, skipBalanced(s, i + 1)]);
  const re = new RegExp(`@${name.replace(/\$/g, "\\$")}(?![\\w$])`, "g");
  const hits = [...s.matchAll(re)].map((m) => m.index);
  return hits.length > 0 && hits.every((at) => blocks.some(([a, b]) => at > a && at < b));
}

/**
 * File-scope functions of a project file's AST: name → [{ n, nested }] — `nested` when declared inside
 * a function / engine / component / cell, or under markup other than a program or item body.
 */
function fileFunctions(ast) {
  const out = new Map();
  walkAst(ast, (n, stack) => {
    if (n.kind !== "function-decl" || typeof n.name !== "string") return;
    const nested = stack.some((a) => a.kind === "function-decl" || a.kind === "engine-decl" || a.kind === "component-def" || a.kind === "state-decl"
      || (a.kind === "markup" && a.tag !== "program" && !ITEM_BODY_TAGS.has(a.tag)));
    out.set(n.name, [...(out.get(n.name) ?? []), { n, nested }]);
  });
  return out;
}

/**
 * SPEC §7 "**`T?` sugar.** Postfix `?` is syntactic sugar for `T | not`." — a type whose top-level
 * union member ends in `?` is spelled with `| not` (`string?` → `string | not`, `int(>0)?` →
 * `int(>0) | not`): the bootstrap's opener parser takes the union, not the sugar (S239 r2 L-A). Any
 * other `?` (inside brackets) is left as written.
 */
export function optionalAsUnion(t) {
  const parts = topLevelUnionParts(String(t).trim());
  if (!parts.some((p) => p.endsWith("?"))) return t;
  const out = [];
  let not = false;
  for (let p of parts) {
    while (p.endsWith("?")) { p = p.slice(0, -1).trim(); not = true; }
    if (p === "not") not = true;
    else out.push(p);
  }
  return [...out, ...(not ? ["not"] : [])].join(" | ");
}

/**
 * Does the offset sit after a `//` line comment on its own line — `//` outside a string, not a URL's
 * `://`? impl#1's logic tokenizer drops such comments, so a `@name` there is in no tree node. (Only
 * the line's own prefix is read — no masking that could run past the line, S239 r3 HIGH-B.)
 */
function inLineComment(src, at) {
  let q = null;
  for (let i = src.lastIndexOf("\n", at - 1) + 1; i < at; i++) {
    const ch = src[i];
    if (q) { if (ch === "\\") i++; else if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'" || ch === "`") q = ch;
    else if (ch === "/" && src[i + 1] === "/" && src[i - 1] !== ":") return true;
  }
  return false;
}

/**
 * Offsets of every `@name` occurrence in a source (not `x@name` / `.@name`, not in a `//` comment). A spread
 * `...@name` IS one (s490-fix-s66-grants-r2 1(c): skipping every `.`-preceded mention dropped it, so a span's
 * mention count fell short by one per spread and a statement impl#1's reading never saw could hide behind it).
 */
export function lexicalMentions(src, name) {
  const s = String(src ?? "");
  const re = new RegExp(`@${name.replace(/\$/g, "\\$")}(?![\\w$])`, "g");
  const member = (at) => s[at - 1] === "." && s.slice(Math.max(0, at - 3), at) !== "...";
  return [...s.matchAll(re)].map((m) => m.index).filter((at) => !(at > 0 && (isIdChar(s[at - 1]) || member(at))) && !inLineComment(s, at));
}

/**
 * lexicalMentions of EVERY name in one scan: Map name → its offsets (the same offsets, in order, as
 * `lexicalMentions(src, name)` — an `@` followed by the longest identifier is exactly where `@name(?![\w$])` matches).
 */
export function lexicalMentionsByName(src) {
  const s = String(src ?? "");
  const member = (at) => s[at - 1] === "." && s.slice(Math.max(0, at - 3), at) !== "...";
  const out = new Map();
  // inLineComment, once per LINE: the offset of the line's first `//` outside a quote (inLineComment's own scan, run to
  // the line's end) — a mention is in a comment exactly when it stands after it. The matches come in order: linear.
  let lineEnd = -1;
  let commentAt = Infinity;
  for (const m of s.matchAll(/@([A-Za-z_$][\w$]*)/g)) {
    const at = m.index;
    if (at > lineEnd) {
      const start = s.lastIndexOf("\n", at - 1) + 1;
      lineEnd = s.indexOf("\n", at);
      if (lineEnd < 0) lineEnd = s.length;
      commentAt = Infinity;
      let q = null;
      for (let i = start; i < lineEnd; i++) {
        const ch = s[i];
        if (q) { if (ch === "\\") i++; else if (ch === q) q = null; continue; }
        if (ch === '"' || ch === "'" || ch === "`") q = ch;
        else if (ch === "/" && s[i + 1] === "/" && s[i - 1] !== ":") { commentAt = i; break; }
      }
    }
    if ((at > 0 && (isIdChar(s[at - 1]) || member(at))) || commentAt < at) continue;
    if (!out.has(m[1])) out.set(m[1], []);
    out.get(m[1]).push(at);
  }
  return out;
}

/**
 * Text that could be a §49 loop head impl#1 does not read — `for (cond)` (no `;`, no `of` / `in`) or a
 * body-first `for { … }` (S469 loops; what the loop rules write). impl#1 builds SOMETHING for it, but not
 * the loop, so the uses of a cell in such a file are not mechanical (a coarse superset: a false hit only
 * refuses more). Without it a second run, reading the loop rules' output, could decide a cell the first
 * run refused.
 */
const S49_LOOP_TEXT = /\bfor\s*\{|\bfor\s*\((?![^()]*;)(?![^()]*\b(?:of|in)\b)[^()]*(?:\([^()]*\)[^()]*)*\)/;

/**
 * Text that could be an import, a `use` declaration or a re-export (a coarse superset). A `use`'s
 * specifier is `ns:path`, a relative `./x` / `../x` or a quoted string (S488 r3 MED-1).
 */
const IMPORT_TEXT = /\bimport\b|\buse\s+(?:[A-Za-z_][\w-]*\s*:|\.\.?\/|["'])|\bexport\b[^\n]*\bfrom\b/;

/** Offsets of every bare identifier `name` in a source (not `x.name` / `@name` / part of a longer word, not in a `//` comment). */
function lexicalNameMentions(src, name) {
  const s = String(src ?? "");
  const re = new RegExp(`(?<![\\w$@.])${name.replace(/\$/g, "\\$")}(?![\\w$])`, "g");
  return [...s.matchAll(re)].map((m) => m.index).filter((at) => !inLineComment(s, at));
}

/**
 * Decide the undecided cells. `cells`: Map key → { uses: [{ cls, why, to? }], label?, inferred? } where
 * `cls` is "int" / "number" / "neutral" / "unclear" / "edge" (`to`: the node this one flows into).
 * A node is an undecided cell (its type is CHOSEN here) or an `inferred` one — a local / an untyped
 * function's return, whose type the bootstrap infers from what flows into it (`int` exactly when every
 * source is). Nodes joined by an edge form one GROUP and are decided together. A group with an unclear
 * use is refused whole. Else: `int` is forced on each node with an int use and on every node flowing
 * into an `int` one; `number` on each node with a number-only use, on every node a `number` one flows
 * into, and — for an inferred node, which is `number` only if a source is — on its sources (all of
 * them: sufficient, never a guess); a node forced both ways refuses its group; any other cell is
 * `:number` (impl#1's JS number — the pre-S486 spelling; a later `/` on it keeps its meaning).
 * Returns Map key → { type } | { refused }.
 */
export function decideIntCells(cells) {
  const keys = [...cells.keys()];
  const label = (n) => cells.get(n).label ?? `\`@${n}\``;
  const into = new Map(keys.map((n) => [n, new Set()])); // n → the nodes n flows into
  const from = new Map(keys.map((n) => [n, new Set()])); // n → the nodes that flow into n
  for (const [n, c] of cells) for (const u of c.uses) if (u.cls === "edge" && cells.has(u.to) && u.to !== n) { into.get(n).add(u.to); from.get(u.to).add(n); }
  const group = new Map();
  for (const n of keys) {
    if (group.has(n)) continue;
    const g = [];
    const work = [n];
    group.set(n, g);
    while (work.length) {
      const x = work.pop();
      g.push(x);
      for (const y of [...into.get(x), ...from.get(x)]) if (!group.has(y)) { group.set(y, g); work.push(y); }
    }
  }
  const out = new Map();
  for (const g of new Set(group.values())) {
    const at = (n, cls) => cells.get(n).uses.find((u) => u.cls === cls);
    const together = (m, n) => (m === n ? "" : ` (${label(m)} is decided together with it)`);
    const unclear = g.map((n) => [n, at(n, "unclear")]).find(([, u]) => u);
    if (unclear) {
      const [n, u] = unclear;
      for (const m of g) out.set(m, { refused: `${label(n)} has a use whose type is not mechanical — ${u.why}${together(m, n)}` });
      continue;
    }
    const isInt = new Map();
    const isNum = new Map();
    const close = (seed, mark, next) => {
      const work = [...seed];
      while (work.length) {
        const [x, why] = work.pop();
        if (mark.has(x)) continue;
        mark.set(x, why);
        for (const y of next(x)) work.push([y, why]);
      }
    };
    close(g.filter((n) => at(n, "int")).map((n) => [n, `${label(n)} — ${at(n, "int").why}`]), isInt, (x) => from.get(x));
    close(g.filter((n) => at(n, "number")).map((n) => [n, `${label(n)} — ${at(n, "number").why}`]), isNum,
      (x) => [...into.get(x), ...(cells.get(x).inferred ? from.get(x) : [])]);
    const both = g.find((n) => isInt.has(n) && isNum.has(n));
    if (both) {
      for (const m of g) out.set(m, { refused: `${label(both)} has an \`int\` use (${isInt.get(both)}) and a number-only use (${isNum.get(both)})${together(m, both)}` });
      continue;
    }
    for (const m of g) out.set(m, { type: isInt.has(m) ? "int" : "number" });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Written-sequence grants (§66.12; §66.21 row 1 — "a written sequence → the least set of §66.12 axes
// its writes use") — s490-fix-s66-grants.
//
// impl#1 runs a legacy tape cell as an all-permissions JS array (§6.5); under §66 it is refused
// outright (S469, §66.12.4: E-DECL-LEGACY-RHS), and "`scrml fix` infers each legacy cell's MINIMAL
// grant from its actual writes". The rewrite is a LOCKED opener whose TYPE carries the grants
// (`<xs:T[free, append]=[]/>` — `let` on a tape is E-GRANT-LET-ON-SEQUENCE, O3; §66.12.3). It is
// meaning-preserving only where EVERY use of the cell is seen and the §66 tape behaves there as the JS
// array did, so the decision reads every mention of the cell, in every project file, from impl#1's own
// tree (tapeUseEvents), and a mention the tree does not account for refuses (tapeCoverageMiss). A
// mention is classified by where the tape's VALUE goes:
//   write   a write whose §66.11.2 class the bootstrap's classifier names (analyze.scrml seqEditShapeKey /
//           shapeGrant / ELocalEdit) — `@x = [...@x, e…]` append, `@x = [e…, ...@x]` prepend,
//           `@x = @x.filter(λ)` remove, `@x = @x.map(λ)` / `@x = @x.reverse()` write, `@x.pop()` /
//           `@x.shift()` as a STATEMENT (its result unused: JS `undefined` vs §66 `not`) pop / shift,
//           `reset(@x)` and every other whole-value `=` replace;
//   safe    the value is used up where it stands (displayed, compared, tested, a `.length`, a
//           non-mutating method whose result holds no element of it);
//   elem    an element leaves the tape (an `<each>` / `for … of` binder, `...@x`, a callback's
//           parameter, `map` / `filter` / `slice` results) — harmless when the element type is a scalar
//           (a JS primitive cannot be shared), and otherwise only when the project mutates nothing in
//           place (inPlaceMutationSite — a text superset, an ADDITIONAL refusal only);
//   index   `@x[i]` — a map read in a used-up position; on a tape it is refused (out of range JS reads
//           `undefined`, §66.12.8 traps);
//   unsafe  everything else (the tape itself flows into a local, an argument, a return, another cell, an
//           attribute; a JS mutating method, an index / `.length` / field write, `bind:`, a callback that
//           receives the tape, …) — refused, with the reason.
// The grants: every write's grant; `free` beside any edit that grows or shrinks the tape (a FIXED length
// binds the edits, S480 / §66.11.2 item 1 — the bootstrap refuses `[append]` alone with E-WRITE-INVARIANT);
// with a `replace`, the edits are not written again (`replace` admits them, §66.11.3) — only `free`.
// ---------------------------------------------------------------------------

/**
 * Does the text before a `@x.pop()` end a statement (s490-fix-s66-grants-r2 4)? Nothing, or `;` `{` `}` `)` `else`
 * `do` before it; or a line break after a token that cannot be continued — not an operator, `,` `.` `(` `[` `?` `:`,
 * nor a keyword that takes an operand (`return`, `typeof`, `new`, `in`, `of` …: `return⏎@x.pop()` is one statement
 * or two by ASI — in doubt, not a boundary).
 */
function stmtBoundaryBefore(before) {
  const t = before.replace(/\s+$/, "");
  if (t === "" || /(?:[;{})]|(?<![\w$])(?:else|do))$/.test(t)) return true;
  return /\n[ \t\r]*$/.test(before) && !/(?:[-+*/%=<>&|^!~?:,.([]|(?<![\w$])(?:return|typeof|new|in|of|instanceof|await|yield|void|delete|case|throw|is|not))$/.test(t);
}
/** Does the text after a `@x.pop()` start a new statement? `;` `}` `)`, the end, or a line break before a token that cannot continue the expression. */
function stmtBoundaryAfter(after) {
  const t = after.replace(/^\s+/, "");
  if (t === "" || /^[;})]/.test(t)) return true;
  return /^[ \t\r]*\n/.test(after) && !/^(?:[-+*/%=<>&|^?:,.([`!~]|(?:in|of|instanceof|is|not)(?![\w$]))/.test(t);
}

/** Element types whose values are JS primitives in impl#1 (an element cannot be shared). */
const TAPE_SCALAR_ELEMS = new Set(["string", "int", "integer", "number", "bool", "boolean"]);
/** Non-mutating tape methods whose result is a primitive (never the tape or an element of it). */
const TAPE_PRIM_METHODS = new Set(["some", "every", "join", "includes", "indexOf", "lastIndexOf"]);
/** Of those, the ones that compare elements: JS by reference, §45 by value — scalar elements only. */
const TAPE_COMPARE_METHODS = new Set(["includes", "indexOf", "lastIndexOf"]);
/** Non-mutating tape methods whose result (or callback parameter) holds the tape's elements. */
const TAPE_ELEM_METHODS = new Set(["map", "filter", "forEach", "concat", "slice", "reduce", "reduceRight"]);
/** Callback methods → the most parameters the callback may take before one of them is the tape itself. */
const TAPE_CALLBACK_PARAMS = new Map([["map", 2], ["filter", 2], ["forEach", 2], ["some", 2], ["every", 2], ["reduce", 3], ["reduceRight", 3]]);
/*
 * A host call's arguments HOLD the tape (s490-fix-s66-grants-r4 F-A — PA direction: constrain to the proven path). r3 read
 * an argument of a named host call (`Math.max`, `console.log`, `String`, `alert` …) as used up, behind a scan for a
 * declaration shadowing the name. Two review rounds each found a door through it (r2: a `JSON.stringify` replacer; r3:
 * a REBINDING — `console.warn = (v) => v.pop()`, `Math.max = …`, `window.alert = …`, `self.Number = …`,
 * `globalThis.console = …`, `Object.assign(console, …)`): a list of host calls that use the tape up is sound only if no
 * program can rebind them, and a JS program can rebind any of them. So no host call is listed: every argument of every
 * call this file does not classify as a tape method is held (an alias — the cell is refused where it leaves the
 * analysis). What does not depend on a host binding stays: a `.length` / `.size` read, and the tape's own callback-free
 * methods (TAPE_PRIM_METHODS) — those depend on `Array.prototype`, which `prototypeTouchSite` guards.
 */
/** Operators whose operands are used up (the result is a new value: a bool, a number, a string). */
const TAPE_CONSUMING_BINARY = new Set(["==", "!=", "===", "!==", "<", "<=", ">", ">=", "+", "-", "*", "/", "%", "**",
  "&", "|", "^", "<<", ">>", ">>>", "is", "is not", "instanceof", "in"]);
/** A `for` head whose binder is a cell or a position / field of one (`@xs of …`, `const @xs in …`, `@xs[0] of …`): group 1 the cell. */
export const FOR_CELL_BINDER = /^\s*(?:(?:const|let|var)\s+)?@([A-Za-z_$][\w$]*)(?![\w$])(?:\s*(?:\??\.\s*[A-Za-z_$][\w$]*|\[[^\]]*\]))*\s*(?:of|in)(?![\w$])/;
const TAPE_CONSUMING_UNARY = new Set(["!", "-", "+", "~", "typeof", "void"]);
/**
 * Methods whose receiver — a value that is not one cell but may hold the tape (`[@xs]`, `c ? @xs : []`) — is used up:
 * no callback, a primitive result holding no element of it (s490-fix-s66-grants-r2 2). Every other method (one that
 * hands out an element — `at`, `find`, `slice`, `concat`, `flat`, `values` …; one that takes a callback — `map`,
 * `forEach`, `reduce` …; one that compares the elements by reference — `includes`, `indexOf`, `lastIndexOf`: an
 * element that IS the tape compares by reference in JS, by value under §45; any method not named here) holds it.
 */
const TAPE_RECEIVER_USED_UP = new Set(["join", "toString", "toUpperCase", "toLowerCase", "trim", "trimStart", "trimEnd",
  "startsWith", "endsWith", "charAt", "charCodeAt", "padStart", "padEnd", "repeat", "substring", "toFixed", "toPrecision",
  "localeCompare", "normalize", "search"]);

const TC_CONSUMED = Object.freeze({ k: "consumed" });
const TC_STMT = Object.freeze({ k: "stmt" });
const TC_ITER = Object.freeze({ k: "iter" });
const tcAlias = (where) => ({ k: "alias", where });
const tcUsed = (tc) => tc.k === "consumed" || tc.k === "stmt";

/** Is an ExprNode a fresh value — a literal holding only literals (no tape, no element, is shared)? */
function freshLiteral(e) {
  if (!e || typeof e !== "object") return false;
  if (e.kind === "lit") return !(e.litType === "template" && e.hasInterpolation);
  if (e.kind === "unary" && (e.op === "-" || e.op === "+")) return freshLiteral(e.argument);
  if (e.kind === "array") return Array.isArray(e.elements) && e.elements.every(freshLiteral);
  return false;
}

/**
 * Is an ExprNode written INTO a tape a fresh element — one no other holder can reach (s490-fix-s66-grants-r1
 * LOW-1: `let t: Task = …; @xs = [...@xs, t]; t.done = true` mutates the tape's element through `t` in impl#1's
 * JS, and no longer reaches the cell under §66 value semantics)? A fresh literal; a value that is a JS
 * primitive by its operator (a comparison, arithmetic, a template string, `!` / `typeof` …); the tape's own
 * `.length`; an object / array literal of such values.
 */
function freshElement(e, n) {
  if (!e || typeof e !== "object") return false;
  if (freshLiteral(e)) return true;
  switch (e.kind) {
    case "lit": return e.litType === "template"; // with interpolations: a string
    case "binary": return TAPE_CONSUMING_BINARY.has(e.op);
    case "unary": return TAPE_CONSUMING_UNARY.has(e.op);
    case "member": return e.property === "length" && !!e.object && e.object.kind === "ident" && e.object.name === `@${n}`;
    case "array": return Array.isArray(e.elements) && e.elements.every((z) => freshElement(z, n));
    case "object": return Array.isArray(e.props) && e.props.every((p) => p && p.kind === "prop" && !p.computed && freshElement(p.value, n));
    default: return false;
  }
}

/**
 * s490-fix-s66-grants-r5: a `map` callback's result that is a primitive WHEN its parameter `p` is one (an element of a
 * tape whose every other write puts a primitive in — the induction `scalarLie` in tapeGrantsFor rests on): `p` itself, a
 * primitive by construction (freshElement), or a method of the primitive's own prototype that returns a primitive, on
 * such a value (`p.trim().toUpperCase()`). The method NAME is read as its host binding here only because the program
 * cannot rebind a primitive's prototype and keep a tape rewrite: hostRebindSiteJs refuses a write rooted at `String` /
 * `Number`, a computed key on them, their value entering the program; prototypeTouchSite refuses `prototype`,
 * `__proto__`, `constructor`. `split` / `match` / `matchAll` (an array) are not listed.
 */
const PRIMITIVE_RETURNING_METHODS = new Set([
  "at", "charAt", "charCodeAt", "codePointAt", "concat", "endsWith", "includes", "indexOf", "lastIndexOf", "localeCompare",
  "normalize", "padEnd", "padStart", "repeat", "replace", "replaceAll", "search", "slice", "startsWith", "substring", "substr",
  "toLocaleLowerCase", "toLocaleUpperCase", "toLowerCase", "toUpperCase", "toString", "trim", "trimEnd", "trimStart",
  "valueOf", "isWellFormed", "toWellFormed", "toFixed", "toPrecision", "toExponential", "toLocaleString",
]);
function mapPrimitive(e, p, n) {
  if (!e || typeof e !== "object") return false;
  if (e.kind === "ident" && e.name === p) return true;
  if (primitiveElement(e, n)) return true;
  if (e.kind === "call" && !e.optional && e.callee && e.callee.kind === "member" && !e.callee.computed && !e.callee.optional
    && PRIMITIVE_RETURNING_METHODS.has(e.callee.property)) return mapPrimitive(e.callee.object, p, n);
  return false;
}

/**
 * s490-fix-s66-grants-r5 (scalarLie): is an ExprNode written INTO a tape a JS PRIMITIVE by construction — a literal (not an
 * array / object literal: those are fresh, but objects), a value of a primitive-producing operator (a comparison,
 * arithmetic, `+`, `!` / `typeof` …), a template string, the tape's own `.length`? `freshElement` asks whether no other
 * holder can reach a value; this asks whether it is no object at all (an object a `string` tape holds can still be
 * mutated through an `<each>` binder — impl#1 does not check a tape's element type).
 */
function primitiveElement(e, n) {
  if (!e || typeof e !== "object") return false;
  switch (e.kind) {
    case "lit": return true;
    case "binary": return TAPE_CONSUMING_BINARY.has(e.op);
    case "unary": return TAPE_CONSUMING_UNARY.has(e.op);
    case "member": return e.property === "length" && !!e.object && e.object.kind === "ident" && e.object.name === `@${n}`;
    default: return false;
  }
}
/**
 * s492-fix-s66-grants-r6 (ruling:user-voice-scrml.md-S492-server-call-result-fresh): the values written in are each fresh
 * (freshElement) or the result of a PLAIN call of a named function `f(…)` (no member, no `?.`, no call of a result) —
 * the names those calls make, or null when some value is neither (or none is a call). The write is fresh when every
 * name is one impl#1 places on the server (serverFreshCallees, decided where the compile is read); any other call keeps
 * it shareable.
 */
function freshCallsOf(values, n) {
  const names = [];
  for (const z of values) {
    if (freshElement(z, n)) continue;
    if (z && z.kind === "call" && !z.optional && z.callee && z.callee.kind === "ident" && typeof z.callee.name === "string"
      && /^[A-Za-z_$][\w$]*$/.test(z.callee.name)) { names.push(z.callee.name); continue; }
    return null;
  }
  return names.length ? names : null;
}
/** A whole value written into a tape whose elements are each a primitive by construction or the tape's own (`...@x`). */
function primitiveArray(e, n, cellOf) {
  return !!e && e.kind === "array" && Array.isArray(e.elements) && e.elements.every((z) => primitiveElement(z, n) || (z && z.kind === "spread" && cellOf(z.argument) === n));
}

/** A callback argument: a literal lambda (ExprNode or arrow escape hatch) and its parameter count, or null. */
function tapeLambda(a) {
  if (!a || typeof a !== "object") return null;
  if (a.kind === "lambda" && Array.isArray(a.params)) return { params: a.params.length, node: a };
  if (a.kind === "escape-hatch" && a.nativeKind === "ArrowFunctionExpression" && Array.isArray(a.params)) return { params: a.params.length, node: a };
  return null;
}

/**
 * Every mention of every cell in impl#1's tree of one file, classified for the written-sequence grants
 * (see the section header): `{ name, cls, grant?, fresh?, method?, why, span }`. `span` is the innermost
 * non-expression node holding the mention whose span is a real extent of the file (as useEvents) — the
 * coverage unit. Anything this walk does not name is `unsafe` BY CONSTRUCTION.
 * cx: { filePath, source }
 */
export function tapeUseEvents(root, cx) {
  const out = [];
  const seen = new WeakSet();
  const source = cx.source ?? "";
  const fnAt = functionDeclsAt(root); // an `export-decl`'s raw text → the function-decl impl#1 synthesizes from it (textReadingsOf)
  const spellMemo = new Map(); // a mutation node's owned text → { spelled, inExpr } (reactive-array-mutation)
  const ev = (name, cls, x, extra = {}) => out.push({ name, cls, span: x.own, why: extra.why ?? "", ...extra });
  const unsafeAll = (obj, why, x) => { for (const nm of deepMentions(obj)) ev(nm, "unsafe", x, { why }); };
  const safeAll = (obj, why, x) => { for (const nm of deepMentions(obj)) ev(nm, "safe", x, { why }); };
  const cellOf = (e) => (e && e.kind === "ident" && typeof e.name === "string" && /^@[A-Za-z_$][\w$]*$/.test(e.name) ? e.name.slice(1) : null);
  const rootCell = (e) => { let c = e; while (c && (c.kind === "member" || c.kind === "index")) c = c.object; return cellOf(c); };

  /** A callback argument of `.m(…)` on a tape: its body is read with `bodyTc`; anything else holds the tape. */
  const callback = (a, m, bodyTc, x) => {
    const lam = tapeLambda(a);
    const max = TAPE_CALLBACK_PARAMS.get(m) ?? 2;
    if (!lam) return { ok: false, why: `the callback of \`.${m}(…)\` is not a literal lambda (a function value receives the tape itself as its last argument)` };
    if (lam.params > max) return { ok: false, why: `the callback of \`.${m}(…)\` takes ${lam.params} parameters (the last receives the tape itself)` };
    lambda(lam.node, bodyTc, x);
    return { ok: true };
  };

  /** A lambda value: an expression body flows where `bodyTc` says; a block body is statements. */
  const lambda = (l, bodyTc, x) => {
    const y = { ...x, inFn: true, ret: bodyTc };
    if (l.kind === "lambda") {
      const b = l.body;
      if (b && b.kind === "expr" && b.value) return expr(b.value, bodyTc, y);
      if (b && Array.isArray(b.stmts)) return visit(b.stmts, y, x.own, true);
      return unsafeAll(l, "a lambda body impl#1 does not hold as an expression", x);
    }
    // an arrow escape hatch: its block body read with impl#1's statement parser
    const r = parseRawStatements(l.bodyRaw ?? "");
    if (r) return esStmts(r, y);
    return unsafeAll(l.raw ?? l, "a lambda body impl#1's statement parser does not read", x);
  };

  /** `@n.m(args)` — a method call on the tape itself. */
  const tapeMethod = (n, m, args, tc, x) => {
    if (TAPE_PRIM_METHODS.has(m)) {
      if (TAPE_CALLBACK_PARAMS.has(m)) {
        const cb = callback(args[0], m, TC_CONSUMED, x);
        if (!cb.ok) return ev(n, "unsafe", x, { why: cb.why });
        // `.some(λ, thisArg)` / `.every(λ, thisArg)`: the callback's `this` — a method that takes a callback holds its other
        // arguments (s490-fix-s66-grants-r3 1)
        for (const a of args.slice(1)) expr(a, tcAlias(`an argument of \`.${m}(…)\` beside its callback`), x);
      } else for (const a of args) expr(a, TC_CONSUMED, x); // `.join(sep)` / `.includes(v)` / `.indexOf(v, i)`: read, never kept
      // a callback receives each element (it leaves the tape — `elem`); a compare holds none, but compares them
      return ev(n, TAPE_CALLBACK_PARAMS.has(m) ? "elem" : TAPE_COMPARE_METHODS.has(m) ? "compare" : "safe", x, { method: m, why: `\`.${m}(…)\`` });
    }
    if (TAPE_ELEM_METHODS.has(m)) {
      if (TAPE_CALLBACK_PARAMS.has(m)) {
        if ((m === "reduce" || m === "reduceRight") && args.length !== 2) return ev(n, "unsafe", x, { why: `\`.${m}(…)\` without an initial value (JS throws on an empty tape)` });
        const cb = callback(args[0], m, m === "filter" || m === "forEach" ? TC_CONSUMED : tcAlias(`the result of \`.${m}(…)\``), x);
        if (!cb.ok) return ev(n, "unsafe", x, { why: cb.why });
        for (const a of args.slice(1)) expr(a, tcAlias(`an argument of \`.${m}(…)\``), x);
      } else if (m === "slice") {
        // §66.12.8 rule 7: a negative position is refused / traps; JS counts from the end
        if (!args.every((a) => a && a.kind === "lit" && a.litType === "number" && /^\d+$/.test(String(a.raw ?? a.value)))) {
          return ev(n, "unsafe", x, { why: "`.slice(…)` with a position that is not a non-negative integer literal (§66.12.8 rule 7: no negative positions; JS counts from the end)" });
        }
      } else for (const a of args) expr(a, tcAlias(`an argument of \`.${m}(…)\``), x);
      return ev(n, "elem", x, { method: m, why: `the result / callback of \`.${m}(…)\`` });
    }
    if ((m === "pop" || m === "shift") && args.length === 0) {
      if (tc.k === "stmt") return ev(n, "write", x, { grant: m, why: `\`.${m}()\`` });
      return ev(n, "unsafe", x, { why: `the result of \`.${m}()\` is used (JS \`undefined\` on an empty tape, §66 \`not\`)` });
    }
    for (const a of args) expr(a, tcAlias(`an argument of \`.${m}(…)\``), x);
    const js = { push: "`.append(x)`", unshift: "`.prepend(x)`", splice: "`.remove(i)` / `.insert(i, x)`" }[m];
    if (js) return ev(n, "unsafe", x, { why: `\`.${m}(…)\` (E-TAPE-JS-METHOD under §66 — its spelling is ${js}, a rename this rule does not write)` });
    return ev(n, "unsafe", x, { why: `\`.${m}(…)\` (a method whose §66.12 class is not mechanical)` });
  };

  /** `@n = value` (op `=`), mirroring the bootstrap's classifier (analyze.scrml seqEditShapeKey). */
  const tapeWrite = (n, op, value, x) => {
    if (op !== "=") { ev(n, "unsafe", x, { why: `a \`${op}\` write` }); return expr(value, TC_CONSUMED, x); }
    if (!value || typeof value !== "object") return ev(n, "unsafe", x, { why: "a write whose value impl#1's tree does not hold" });
    const els = value.kind === "array" && Array.isArray(value.elements) ? value.elements : null;
    if (els && els.length >= 2 && els.filter((z) => z && z.kind === "spread").length === 1) {
      const first = els[0]?.kind === "spread" && cellOf(els[0].argument) === n;
      const last = els[els.length - 1]?.kind === "spread" && cellOf(els[els.length - 1].argument) === n;
      if (first || last) {
        const added = first ? els.slice(1) : els.slice(0, -1);
        // `fresh`: every element written in is one no other holder can reach (freshElement) — else, on a tape of
        // non-scalar elements, the write is admitted only where the project mutates nothing in place
        ev(n, "write", x, { grant: first ? "append" : "prepend", fresh: added.every((z) => freshElement(z, n)), freshCalls: freshCallsOf(added, n), prim: added.every((z) => primitiveElement(z, n)), why: first ? "`@x = [...@x, e]`" : "`@x = [e, ...@x]`" });
        ev(n, "safe", x, { why: "the tape read by its own edit shape" });
        for (const z of added) expr(z, tcAlias("an element written into a tape"), x);
        return;
      }
    }
    const c = value.kind === "call" && value.callee && value.callee.kind === "member" && !value.callee.optional && !value.optional ? value.callee : null;
    if (c && cellOf(c.object) === n && guardCallArmsRaw(value) === null) {
      const m = c.property;
      const args = Array.isArray(value.args) ? value.args : [];
      if ((m === "filter" || m === "map") && args.length === 1) {
        const cb = callback(args[0], m, m === "filter" ? TC_CONSUMED : tcAlias("the result of `.map(…)`"), x);
        if (!cb.ok) return ev(n, "unsafe", x, { why: cb.why });
        // `fresh`: what the write puts INTO the tape is a primitive by construction — `filter` keeps the tape's own elements;
        // `map` only where its callback is an arrow whose body is one (freshElement) — r5, `scalarLie` in tapeGrantsFor
        const lam = tapeLambda(args[0])?.node;
        const lb = lam && lam.kind === "lambda" && lam.body && lam.body.kind === "expr" ? lam.body.value : null;
        // the callback's own element back (`(x) => x`), a primitive by construction, or a primitive's own method on it
        // (`(x) => x.toUpperCase()` — mapPrimitive) keeps a scalar tape scalar
        const p0 = lam && Array.isArray(lam.params) && lam.params.length >= 1 ? lam.params[0]?.name : null;
        const mapPrim = m === "map" && lb && typeof p0 === "string" && mapPrimitive(lb, p0, n);
        ev(n, "write", x, { grant: m === "filter" ? "remove" : "write", keeps: m === "filter", prim: !!mapPrim, why: `\`@x = @x.${m}(…)\`` });
        return ev(n, "elem", x, { why: `the callback of \`@x = @x.${m}(…)\`` });
      }
      if (m === "reverse" && args.length === 0) {
        ev(n, "write", x, { grant: "write", selfEdit: true, keeps: true, why: "`@x = @x.reverse()`" });
        return ev(n, "safe", x, { why: "the tape read by its own edit shape" });
      }
      // `slice` (SPEC §66.12.6 rule 4: a front shrink; the bootstrap: a `replace`), `sort` (§66.12.6 natural
      // order vs JS string order), … — the class is not mechanical
      ev(n, "unsafe", x, { why: `\`@x = @x.${m}(…)\` (its §66.11.2 class is not mechanical: SPEC §66.12.6 rule 4 and the bootstrap's classifier differ, or §66 and JS disagree on its result)` });
      return expr(value, TC_CONSUMED, x);
    }
    ev(n, "write", x, { grant: "replace", fresh: freshLiteral(value), freshCalls: freshCallsOf([value], n), prim: primitiveArray(value, n, cellOf), why: "a whole-value write (§66.11.2: unclassified → `replace`)" });
    return expr(value, tcAlias("a value written into a tape cell"), x);
  };

  const expr = (e, tc, x) => {
    if (!e || typeof e !== "object") return;
    if (Array.isArray(e)) { for (const z of e) expr(z, tc, x); return; }
    const where = tc.where ?? "a position this rule does not read";
    switch (e.kind) {
      case "ident": {
        const n = cellOf(e);
        if (!n) return;
        if (tcUsed(tc)) return ev(n, "safe", x, { why: "a used-up read" });
        if (tc.k === "iter") return ev(n, "elem", x, { why: "an iteration's binder" });
        return ev(n, "unsafe", x, { why: `the tape itself flows into ${where}` });
      }
      case "lit":
        if (e.litType === "template" && e.hasInterpolation) return template(e.raw, x, false);
        return safeAll(e.raw ?? "", "text in a string literal", x);
      case "member": {
        const n = cellOf(e.object);
        if (n) {
          if (e.property === "length" || e.property === "size") return ev(n, "safe", x, { why: `\`.${e.property}\`` });
          return ev(n, "unsafe", x, { why: `the property \`.${e.property}\` of the tape` });
        }
        // a property of a value that may HOLD the tape (`[@xs][0].foo`, `(c ? @xs : @ys).foo`): its `.length` / `.size`
        // is a number; any other property may be the tape's own or hand out an element — held (s490-fix-s66-grants-r2 2)
        return expr(e.object, tcUsed(tc) && (e.property === "length" || e.property === "size") ? TC_CONSUMED : tcAlias(`the receiver of \`.${e.property}\` (${where})`), x);
      }
      case "index": {
        expr(e.index, TC_CONSUMED, x);
        const n = cellOf(e.object);
        if (n) return ev(n, "index", x, { used: tcUsed(tc), why: "`@x[i]`" });
        // a position of a value that may HOLD the tape hands out an element — the tape itself (`[@xs][0]`), or one of
        // its elements as an index read (`(c ? @xs : @ys)[i]`: out of range JS reads `undefined`; §66.12.8 traps)
        return expr(e.object, tcAlias(`a value read by position (${where})`), x);
      }
      case "call": {
        const args = Array.isArray(e.args) ? e.args : [];
        if (guardCallArmsRaw(e) !== null && e.callee && e.callee.kind === "member") {
          // `operand !{ … }`: the operand's value, or an arm's, goes where the guarded value goes
          expr(e.callee.object, tc, x);
          for (const b of exprGuardArmBodies(e)) {
            if (Array.isArray(b)) visit(b, { ...x, ret: tcAlias("a `!{}` arm's `return`") }, x.own, true);
            else expr(b, tc, x);
          }
          return;
        }
        const c = e.callee;
        if (c && c.kind === "member" && typeof c.property === "string") {
          const n = cellOf(c.object);
          if (n) return tapeMethod(n, c.property, args, tc, x);
          // a named object's method (`Math.max(@xs)`, `console.log(@xs)`, `JSON.stringify(@xs)`): its arguments are held —
          // a host binding can be rebound by any program (s490-fix-s66-grants-r4 F-A: the note above TAPE_CONSUMING_BINARY)
          if (c.object && c.object.kind === "ident" && typeof c.object.name === "string" && !c.object.name.startsWith("@")) {
            return expr(args, tcAlias(`an argument of \`${c.object.name}.${c.property}(…)\``), x);
          }
          // a value that may HOLD the tape as an element (`[@xs].map(q => q.pop())`, `(c ? @xs : []).filter(…)`, `[[@xs]].flat()`):
          // a method that hands out an element, takes a callback, or is not known holds it (s490-fix-s66-grants-r2 2 — r1
          // read every PURE_METHODS receiver as used up, and the element the callback received was the tape itself); only a
          // method with no callback whose result is a primitive uses it up (TAPE_RECEIVER_USED_UP)
          expr(c.object, TAPE_RECEIVER_USED_UP.has(c.property) ? TC_CONSUMED : tcAlias(`the receiver of \`.${c.property}(…)\``), x);
          return expr(args, tcAlias(`an argument of \`.${c.property}(…)\``), x);
        }
        if (c && c.kind === "ident" && typeof c.name === "string" && !c.name.startsWith("@")) {
          if (c.name === "reset" && args.length === 1 && cellOf(args[0])) return ev(cellOf(args[0]), "write", x, { grant: "replace", fresh: true, prim: true, why: "`reset(@x)`" });
          // any named function — a host one (`String`, `alert`, `parseInt` …) included — holds its arguments: a host
          // binding can be rebound by any program (`window.alert = (v) => v.pop()`; s490-fix-s66-grants-r4 F-A)
          return expr(args, tcAlias(`an argument of \`${c.name}(…)\``), x);
        }
        expr(c, tcAlias("a callee"), x);
        return expr(args, tcAlias("an argument of a call"), x);
      }
      case "binary":
        // `v instanceof C` calls `C[Symbol.hasInstance](v)` — a method any program can (re)define, `Math[Symbol.hasInstance]
        // = (v) => v.pop()`: the left operand is handed to it, held (s490-fix-s66-grants-r4 (d)); the right is the receiver
        // of that lookup (on a tape: `Array.prototype`), held too
        if (e.op === "instanceof") { expr(e.left, tcAlias("the left operand of `instanceof` (handed to the right one's `Symbol.hasInstance`)"), x); return expr(e.right, tcAlias("the right operand of `instanceof`"), x); }
        if (TAPE_CONSUMING_BINARY.has(e.op)) { expr(e.left, TC_CONSUMED, x); return expr(e.right, TC_CONSUMED, x); }
        if (e.op === "&&" || e.op === "||" || e.op === "??") { const s = tcUsed(tc) ? TC_CONSUMED : tcAlias(where); expr(e.left, s, x); return expr(e.right, s, x); }
        return unsafeAll(e, `an operand of \`${e.op}\``, x);
      case "unary":
        if (TAPE_CONSUMING_UNARY.has(e.op)) return expr(e.argument, TC_CONSUMED, x);
        return unsafeAll(e, `the operand of \`${e.op}\``, x);
      case "ternary":
        expr(e.condition, TC_CONSUMED, x);
        expr(e.consequent, tc, x);
        return expr(e.alternate, tc, x);
      case "array": {
        const s = tcUsed(tc) ? TC_CONSUMED : tcAlias(`an element of an array literal (${where})`);
        for (const z of Array.isArray(e.elements) ? e.elements : []) {
          if (z && z.kind === "spread") { const n = cellOf(z.argument); if (n) ev(n, "elem", x, { why: "`...@x`" }); else expr(z.argument, s, x); }
          else expr(z, s, x);
        }
        return;
      }
      case "object":
        for (const p of Array.isArray(e.props) ? e.props : []) {
          if (p && p.kind === "prop" && !p.computed) expr(p.value, tcUsed(tc) ? TC_CONSUMED : tcAlias(`the field \`${p.key}\` of an object literal`), x);
          else unsafeAll(p, "a computed / spread member of an object literal", x);
        }
        return;
      case "spread": {
        const n = cellOf(e.argument);
        if (n) return ev(n, "elem", x, { why: "`...@x`" });
        return expr(e.argument, tcAlias(where), x);
      }
      case "assign": {
        const t = e.target ?? e.left;
        const v = e.value ?? e.right;
        const n = cellOf(t);
        if (n) return tapeWrite(n, e.op, v, x);
        const r = rootCell(t);
        if (r) { ev(r, "unsafe", x, { why: "a write into a position / field of the tape (`@x[i] = v`, `@x.length = n`, `@x[i].f = v`)" }); return expr(v, tcAlias("a value written into a field / position"), x); }
        expr(t, tcAlias("an assignment target"), x);
        return expr(v, tcAlias("a value written into a name / field / position"), x);
      }
      case "lambda":
        return lambda(e, tcAlias("a lambda's result"), x);
      case "escape-hatch":
        return escape(e, tc, x);
      case "reset-expr": {
        const n = cellOf(e.target);
        if (n) return ev(n, "write", x, { grant: "replace", fresh: true, prim: true, why: "`reset(@x)`" });
        return unsafeAll(e, "a `reset(…)` target that is not one cell", x);
      }
      case "sql-ref":
      case "input-state-ref":
        return safeAll(e, "a bound parameter / input state read", x);
      default:
        return unsafeAll(e, `an expression of kind '${e.kind}'`, x);
    }
  };

  /** `${…}` segments of a template literal (or a quoted attribute value): each interpolation is used up. */
  const template = (raw, x, bare) => {
    for (const seg of sliceTemplateText(String(raw ?? ""), { bare }).segments) {
      if (seg.kind !== "expr") { safeAll(seg.text, "text in a template", x); continue; }
      let e = null;
      try { e = captureTrailingContentWarnings(() => parseExprToNode(seg.text, cx.filePath, 0)).result; } catch { e = null; }
      if (e && typeof e === "object" && e.kind !== "escape-hatch" && !hasLostTrailingContent(e)) expr(e, TC_CONSUMED, x);
      else unsafeAll(seg.text, "an interpolation impl#1's parser does not read", x);
    }
  };

  const parseRawStatements = (s) => {
    try {
      const r = parseStatements(s);
      return r && r.ast && !r.error ? r.ast : null;
    } catch { return null; }
  };

  /** An escape hatch: an arrow's block body as statements, other text as one expression. */
  const escape = (e, tc, x) => {
    if (e.nativeKind === "ArrowFunctionExpression" && typeof e.bodyRaw === "string") return lambda(e, tcAlias("a lambda's result"), x);
    const raw = typeof e.raw === "string" ? e.raw : "";
    const r = raw ? parseRawStatements(raw) : null;
    const body = r?.body ?? [];
    if (r && body.length === 1 && body[0].type === "ExpressionStatement") return esExpr(body[0].expression, tc, x, raw);
    // statements whose value is unused (a handler's text): each read on its own (useEvents' escapeUses)
    if (r && tc.k === "stmt") return esStmts(r, { ...x, inFn: true, ret: tcAlias("a `return` in a handler") });
    return unsafeAll(raw || e, "an expression impl#1 keeps as raw text (an escape hatch)", x);
  };

  const esExpr = (n, tc, x, raw) => {
    let e = null;
    try { e = esTreeToExprNode(n, cx.filePath, 0, raw); } catch { e = null; }
    if (e && typeof e === "object" && e.kind !== "escape-hatch") return expr(e, tc, x);
    for (const nm of esMentions(n)) ev(nm, "unsafe", x, { why: "an expression impl#1's converter does not read" });
  };

  /** ESTree statements (impl#1's ScrmlParser output) of a lambda / handler body. */
  const esStmts = (root, x) => {
    const S = (s) => {
      if (!s || typeof s !== "object") return;
      switch (s.type) {
        case "Program":
        case "BlockStatement":
          for (const z of s.body ?? []) S(z);
          return;
        case "ExpressionStatement":
          return esExpr(s.expression, TC_STMT, x);
        case "IfStatement":
          esExpr(s.test, TC_CONSUMED, x); S(s.consequent); S(s.alternate);
          return;
        case "VariableDeclaration":
          for (const d of s.declarations ?? []) if (d.init) esExpr(d.init, tcAlias("a local"), x);
          for (const d of s.declarations ?? []) for (const nm of esMentions(d.id)) ev(nm, "unsafe", x, { why: "a declaration pattern" });
          return;
        case "ForOfStatement":
        case "ForInStatement":
          for (const nm of esMentions(s.left)) ev(nm, "unsafe", x, { why: "a `for` binder that names a cell" });
          esExpr(s.right, TC_ITER, x); S(s.body);
          return;
        case "WhileStatement":
        case "DoWhileStatement":
          esExpr(s.test, TC_CONSUMED, x); S(s.body);
          return;
        case "ForStatement":
          if (s.init) { if (s.init.type === "VariableDeclaration") S(s.init); else esExpr(s.init, TC_STMT, x); }
          if (s.test) esExpr(s.test, TC_CONSUMED, x);
          if (s.update) esExpr(s.update, TC_STMT, x);
          S(s.body);
          return;
        case "ReturnStatement":
          if (s.argument) esExpr(s.argument, x.ret ?? tcAlias("a `return`"), x);
          return;
        case "EmptyStatement":
        case "BreakStatement":
        case "ContinueStatement":
          return;
        default:
          for (const nm of esMentions(s)) ev(nm, "unsafe", x, { why: `a \`${s.type}\` this rule does not read` });
      }
    };
    S(root);
  };

  /** A markup element's attributes: `if=` tests; `on*=` runs its value as statements; anything else holds it. */
  const attrs = (n, x) => {
    const component = typeof n.tag === "string" && /^[A-Z]/.test(n.tag);
    for (const a of Array.isArray(n.attrs) ? n.attrs : []) {
      if (!a || typeof a.name !== "string") { unsafeAll(a, "an attribute this rule does not read", x); continue; }
      const v = a.value;
      if (!v || typeof v !== "object") continue;
      if (v.kind === "string-literal") {
        // a QUOTED handler (`onclick="@xs.pop()"`): its text may run as code (impl#1: E-ATTR-QUOTED-HANDLER; a
        // browser runs an inline handler's text) — a mention there is one this rule does not read (s490-fix-s66-grants-r1 LOW-3)
        if ((/^on[a-z]/.test(a.name) || a.name.startsWith("on:")) && mentionsIn(String(v.value ?? "")).length > 0) unsafeAll(v.value, `the quoted handler \`${a.name}="…"\` (its text may run as code; this rule does not read it)`, x);
        else if (typeof v.value === "string" && v.value.includes("${")) template(v.value, x, true);
        else safeAll(v.value ?? "", "an attribute's literal text", x);
        continue;
      }
      if (component || a.name.startsWith("bind:") || a.name === "ref") { unsafeAll(v, component ? `the attribute \`${a.name}\` of a component` : `\`${a.name}=\``, x); continue; }
      const test = a.name === "if" || a.name === "else-if" || a.name === "show";
      const handler = /^on[a-z]/.test(a.name) || a.name.startsWith("on:");
      if (!test && !handler) { unsafeAll(v, `the attribute \`${a.name}=\``, x); continue; }
      if (v.kind === "call-ref") {
        for (const z of Array.isArray(v.argExprNodes) ? v.argExprNodes : []) expr(z, tcAlias(`an argument of \`${v.name}(…)\``), x);
        if (typeof v.args === "string" && mentionsIn(v.args).length > 0 && !Array.isArray(v.argExprNodes)) unsafeAll(v.args, "an argument impl#1 keeps unparsed", x);
        continue;
      }
      // the reading impl#1 compiles: a handler's statement list when it has one, else the expression
      if (handler && v.handlerBlock && Array.isArray(v.handlerBlock.stmts)) { visit(v.handlerBlock.stmts, { ...x, inFn: true, ret: tcAlias("a handler's `return`") }, x.own, true); continue; }
      if (v.exprNode && typeof v.exprNode === "object") { expr(v.exprNode, test ? TC_CONSUMED : TC_STMT, x); continue; }
      unsafeAll(v, `the attribute \`${a.name}=\` (no reading impl#1 holds)`, x);
    }
  };

  /**
   * Statement / markup nodes. `fixed`: a re-parsed subtree whose spans are relative — the owner's span
   * is kept for every mention in it.
   */
  const visit = (n, x, own, fixed = false) => {
    if (!n || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const z of n) visit(z, x, own, fixed); return; }
    const isNode = typeof n.kind === "string";
    if (isNode && EXPR_KINDS.has(n.kind)) return expr(n, tcAlias(`an expression held by ${x.where ?? "a node"}`), { ...x, own });
    let me = own;
    if (!fixed) {
      const sp = n.span;
      const real = sp && typeof sp.start === "number" && typeof sp.end === "number" && sp.start <= sp.end && sp.end <= source.length;
      const inside = real && (!own || (sp.start >= own.start && sp.end <= own.end));
      const ownText = real && (n.kind === "markup" ? source.startsWith(`<${n.tag}`, sp.start)
        : typeof n.raw === "string" && n.raw.trim() !== "" && source.slice(sp.start, sp.end).includes(n.raw.trim()));
      if (inside || ownText) me = { start: sp.start, end: sp.end };
    }
    const xm = { ...x, own: me, where: isNode ? `a \`${n.kind}\`` : x.where };
    const done = new Set(["span"]);
    const E = (key, tc) => { done.add(key); if (n[key] && typeof n[key] === "object") expr(n[key], tc, xm); };
    let inner = xm;
    if (isNode) {
      switch (n.kind) {
        case "comment":
          return safeAll(n.value ?? "", "a comment", xm); // impl#1 reads no comment as code
        case "text": {
          // text impl#1's tree holds as prose may still be code a later stage reads (a `<db>` body's
          // function, held as a text node): read as writeEvents reads it — impl#1's statement parser;
          // text it cannot parse fails closed (writeEvents: a write of unknown kind)
          const v = typeof n.value === "string" ? n.value : "";
          if (mentionsIn(v).length === 0) return;
          const r = parseRawStatements(v);
          if (r) return esStmts(r, { ...xm, inFn: true, ret: tcAlias("a `return` in text impl#1 holds as prose") });
          return unsafeAll(v, "a mention in text impl#1 holds as prose (writeEvents reads such text as code where it parses; here it does not)", xm);
        }
        case "string-literal":
          if (typeof n.value === "string" && n.value.includes("${")) return template(n.value, xm, true);
          return safeAll(n.value ?? "", "literal text", xm);
        case "sql":
          if (typeof n.query === "string") template(n.query, { ...xm }, true);
          done.add("query");
          break;
        case "state-decl":
          done.add("initExpr");
          if (isCellDecl(n)) { if (n.initExpr) expr(n.initExpr, tcAlias(`the initializer of \`<${n.name}>\``), xm); }
          else if (typeof n.name === "string") tapeWrite(n.name, "=", n.initExpr, xm); // `@x = v` (impl#1 builds a write as a state-decl)
          break;
        case "guarded-expr": {
          done.add("arms");
          done.add("guardedNode");
          visit(n.guardedNode, xm, me, fixed);
          const armTc = n.guardedNode?.kind === "bare-expr" ? TC_STMT : n.guardedNode?.kind === "state-decl" ? tcAlias("a value written into a tape cell") : tcAlias("a `!{}` arm's value");
          for (const a of Array.isArray(n.arms) ? n.arms : []) if (a && a.handlerExpr) expr(a.handlerExpr, armTc, xm);
          for (const b of guardArmBodiesOf(n)) visit(b, { ...xm, inFn: true, ret: tcAlias("a `!{}` arm's `return`") }, me, true);
          // an arm's value written into a cell (`@x = f() !{ _ :> [] }`): the guarded write is a `replace`
          if (n.guardedNode?.kind === "state-decl" && !isCellDecl(n.guardedNode) && typeof n.guardedNode.name === "string") {
            for (const a of Array.isArray(n.arms) ? n.arms : []) if (a && a.handlerExpr && a.handlerExpr.kind !== "escape-hatch") ev(n.guardedNode.name, "write", xm, { grant: "replace", fresh: freshLiteral(a.handlerExpr), why: "a `!{}` arm's value", phantom: true });
          }
          break;
        }
        case "bare-expr":
        case "expr":
          E("exprNode", x.inFn ? TC_STMT : TC_CONSUMED);
          break;
        case "variable-ref":
          E("exprNode", tcAlias("a variable reference"));
          break;
        case "markup":
          done.add("attrs");
          attrs(n, xm);
          inner = { ...xm, inFn: false }; // a `${…}` in markup is displayed, even inside a function's `lift`
          break;
        case "if-stmt":
        case "while-stmt":
        case "if-expr":
          E("condExpr", TC_CONSUMED);
          break;
        case "for-stmt":
          // a head whose BINDER is a cell, or a position / field of one (`for (@xs of [["z"]])`), writes it on every
          // iteration — impl#1 misreads the head (a §49 condition over `@xs`) and no write event names it: refused
          // (s490-fix-s66-grants-r3 4)
          for (const h of [n.iterable, n.variable]) {
            const b = typeof h === "string" ? h.match(FOR_CELL_BINDER) : null;
            if (b) ev(b[1], "unsafe", xm, { why: "a `for` head whose binder is the cell (a write on every iteration)" });
          }
          if (n.cStyleParts && typeof n.cStyleParts === "object") {
            done.add("iterExpr");
            done.add("cStyleParts");
            expr(n.cStyleParts.initExpr, tcAlias("a `for` head's initializer"), xm);
            expr(n.cStyleParts.condExpr, TC_CONSUMED, xm);
            expr(n.cStyleParts.updateExpr, TC_STMT, xm);
          } else E("iterExpr", TC_ITER);
          break;
        case "each-block": {
          done.add("inExprRaw");
          const raw = typeof n.inExprRaw === "string" ? n.inExprRaw : "";
          if (mentionsIn(raw).length > 0) {
            let e = null;
            try { e = captureTrailingContentWarnings(() => parseExprToNode(raw, cx.filePath, 0)).result; } catch { e = null; }
            if (e && typeof e === "object" && e.kind !== "escape-hatch" && !hasLostTrailingContent(e)) expr(e, TC_ITER, xm);
            else unsafeAll(raw, "an `<each in=…>` impl#1's parser does not read", xm);
          }
          break;
        }
        case "function-decl":
          inner = { ...xm, inFn: true, ret: tcAlias("a function's `return`") };
          break;
        case "return-stmt":
          E("exprNode", x.ret ?? tcAlias("a `return`"));
          break;
        case "let-decl":
        case "const-decl":
        case "tilde-decl":
          E("initExpr", tcAlias("a local"));
          break;
        case "match-stmt":
        case "match-expr":
        case "switch-stmt":
          E("headerExpr", TC_CONSUMED);
          break;
        case "reactive-array-mutation": {
          done.add("target");
          done.add("argExprs");
          const t = String(n.target ?? "").replace(/^@/, "");
          const args = Array.isArray(n.argExprs) ? n.argExprs : [];
          const m = String(n.method ?? "");
          // impl#1 builds the same node from `@x["pop"]()` — a computed call, refused here: the text the node owns
          // (its own span when real, else its owner's) must spell `@x.m(` and hold no `@x[` / `@x?.[`
          const sp = !fixed && n.span && typeof n.span.start === "number" && n.span.start < n.span.end && n.span.end <= source.length ? n.span : me;
          const text = sp ? source.slice(sp.start, sp.end) : "";
          const esc = (z) => z.replace(/\$/g, "\\$");
          // (one reading per owned text, cell and method — every mutation node a braced handler holds owns the same text: s490-fix-s66-grants-r2, linear)
          const mk = sp ? `${sp.start}:${sp.end}|${t}|${m}` : null;
          const memo = mk !== null ? spellMemo.get(mk) : undefined;
          const spelled = memo ? memo.spelled : !!sp && new RegExp(`@${esc(t)}\\s*\\.\\s*${esc(m)}\\s*\\(`).test(text) && !new RegExp(`@${esc(t)}\\s*(?:\\?\\.)?\\s*\\[`).test(text);
          // impl#1 builds the node as a STATEMENT where the text continues an expression around it — `const v = c ?
          // @xs.pop() : "z"` is read as a `?` propagation, then `@xs.pop()` on its own (measured): the §66 reading
          // (a ternary — the result used) differs. Every `@x.m(…)` the owned text spells must stand as a statement:
          // preceded by `;` `{` `}` `)` `else` `do`, followed by `;` `}` `)` — or a line break where neither side continues
          // an expression across it (s490-fix-s66-grants-r2 4: `const v = "a" +⏎@xs.pop()` and `@xs.pop()⏎.length` are
          // one expression; a line break is a boundary only when the token before it cannot be continued and the token
          // after it cannot continue — in doubt, not a statement)
          const inExpr = memo ? memo.inExpr : !!sp && [...text.matchAll(new RegExp(`@${esc(t)}\\s*\\.\\s*${esc(m)}\\s*\\(\\s*\\)`, "g"))].some((q) => {
            const before = sp.start + q.index > 0 ? source.slice(Math.max(0, sp.start + q.index - 200), sp.start + q.index) : "";
            const i = q.index + q[0].length;
            const rest = text.slice(i, i + 400);
            if (rest.trim() === "" && i + 400 < text.length) return true; // a run of white space this window cannot see past — in doubt
            const after = rest.trim() === "" ? rest + source.slice(sp.end, sp.end + 200) : rest;
            return !stmtBoundaryBefore(before) || !stmtBoundaryAfter(after);
          });
          if (mk !== null && !memo) spellMemo.set(mk, { spelled, inExpr });
          if (!/^[A-Za-z_$][\w$]*$/.test(t)) unsafeAll(n, "a mutation of a target that is not one cell", xm);
          else if (!spelled) ev(t, "unsafe", xm, { why: `a \`.${m}(…)\` impl#1 builds from a spelling this rule does not read as one (\`@${t}["${m}"]()\`, or text it cannot place)` });
          else if (inExpr && (m === "pop" || m === "shift")) ev(t, "unsafe", xm, { why: `a \`.${m}()\` impl#1 reads as a statement where the text continues an expression around it (\`c ? @${t}.${m}() : v\` — impl#1 reads a \`?\` propagation; §66 a ternary)` });
          // a statement of a function / handler body; a `${@x.pop()}` in markup is the same node, displayed
          else tapeMethod(t, m, args, x.inFn ? TC_STMT : TC_CONSUMED, xm);
          break;
        }
        case "reactive-nested-assign": {
          done.add("target");
          const t = String(n.target ?? "").replace(/^@/, "").split(/[.[]/)[0];
          if (t) ev(t, "unsafe", xm, { why: "a write into a position / field of the tape (`@x[i] = v`, `@x.length = n`, `@x[i].f = v`)" });
          E("valueExpr", tcAlias("a value written into a field"));
          break;
        }
        case "when-effect":
          done.add("dependencies");
          for (const d of Array.isArray(n.dependencies) ? n.dependencies : []) if (typeof d === "string") ev(d.replace(/^@/, ""), "unsafe", xm, { why: "a `when … changes` dependency", dep: true });
          break;
        default:
          break;
      }
      // a `when … changes { … }` / `when message … { … }` / worker-event body (s490-fix-s66-grants-r2 1(a)): impl#1
      // RUNS its whole `bodyRaw` (emit-logic `rewriteBlockBody(node.bodyRaw)`, emit-worker), while `bodyExpr` holds
      // only the first statement — the body is read in full with impl#1's statement parser (the proven reader of a
      // handler's text); a body it does not read, or reads without every mention, refuses every cell it names
      if (WHEN_BODY_KINDS.test(n.kind) && typeof n.bodyRaw === "string") {
        done.add("bodyRaw");
        done.add("bodyExpr");
        if (mentionsIn(n.bodyRaw).length > 0) {
          const r = parseRawStatements(n.bodyRaw);
          const unheld = r ? unheldNames(n.bodyRaw, [r]) : [...new Set(mentionsIn(n.bodyRaw))];
          if (r) esStmts(r, { ...xm, inFn: true, ret: tcAlias("a `return` in a `when` body") });
          for (const nm of unheld) ev(nm, "unsafe", xm, { why: `a \`${n.kind}\` body impl#1's statement parser does not read in full` });
        }
      }
    }
    // A raw text impl#1 holds on the node (s490-fix-s66-grants-r2 1(a) — see TAPE_TEXT_READINGS): read where a parsed
    // reading the walk reads holds every occurrence of the name; any other mention there refuses the cell (a text
    // impl#1 may run that this walk does not read — an engine's opener effect, a channel watch arm, a match subject …)
    for (const [k, v] of Object.entries(n)) {
      if (done.has(k) || typeof v !== "string" || !v.includes("@")) continue;
      for (const nm of unheldNames(v, textReadingsOf(n, k, fnAt))) {
        ev(nm, "unsafe", xm, { why: `the text \`${isNode ? n.kind : "…"}.${k}\` impl#1 holds raw, which no reading this rule walks holds in full` });
      }
    }
    for (const [k, v] of Object.entries(n)) {
      if (done.has(k) || !v || typeof v !== "object") continue;
      if (typeof v.kind === "string" && EXPR_KINDS.has(v.kind)) expr(v, tcAlias(`\`${isNode ? n.kind : "…"}.${k}\``), inner);
      else visit(v, inner, me, fixed);
    }
  };
  visit(root, { inFn: false, ret: null, own: null, where: "the file" }, null);
  return out;
}

/**
 * impl#1's write events of one cell in one file (writeEventSites) matched ONE BY ONE to the written-sequence rule's
 * classified writes of it (tapeUseEvents, `cls: "write"`) — the first write event no classified write meets, or
 * null (s490-fix-s66-grants-r1 LOW-3). Each PRIMARY event (writeEventSites: one per write of the reading proven
 * complete, or of every reading where none is — families) needs its OWN classified write: equal events are NOT one
 * write (s490-fix-s66-grants-r2 1(b) — `when … changes { @x = [...@x, a]; @x = [z] }` gives two equal `=` events of
 * one complete reading, two writes; r1 collapsed them, so the second hid behind the first). The pairing: of a
 * compatible kind (an `=` assignment: not a `pop` / `shift`; a `reset`: a `replace`; a write of unknown kind —
 * impl#1's mutation node — any) at a compatible span (one holds the other: writeEvents owns a write by the innermost
 * node with a span, tapeUseEvents by the innermost whose span is a real extent of the file). It is a maximum
 * bipartite matching (augmenting paths over the candidates of each event, innermost first; the most constrained
 * kinds tried first — r2 3: an order tie let an unknown-kind event take the one write an `=` could meet), bounded
 * (a step budget linear in the events, MATCH_DEPTH deep: past either, the event refuses — linear in practice). An
 * event with no span, or of any other kind (`++`, a float write, a compound operator), meets nothing — fail closed.
 * One exception, measured: impl#1 reads `@x = @x.reverse()` as TWO writes at one site (the assignment, and the
 * in-place `.reverse()` call), which the rule classifies as one — ONE unknown-kind event at the span of an assignment
 * paired with a classified `@x = @x.reverse()` (`selfEdit`) is its call, and needs nothing more. A re-reading
 * (`reread`) needs a classified write it meets (of a compatible kind), not one of its own.
 */
export function unmatchedWriteEvent(writes, events) {
  const size = (sp) => sp.end - sp.start;
  const meets = (a, b) => (a.start <= b.start && b.end <= a.end) || (b.start <= a.start && a.end <= b.end);
  const kindOk = (w, g) => (w.w === "unknown" ? true : w.w === "reset" ? g === "replace" : w.w === "assign" && w.op === "=" ? g !== "pop" && g !== "shift" : false);
  // the classified writes grouped by span (a BUCKET: every classified write of one span), the buckets sorted by start; an
  // impl#1 event looks at its own span's bucket and at the buckets within MATCH_REACH of its start (a bounded look around
  // a binary search over distinct spans — a bucket farther than that is not looked for, which only refuses more)
  const MATCH_REACH = 64;
  const MATCH_DEPTH = 256;
  const bySpan = new Map();
  for (const e of events) {
    if (e.cls !== "write" || e.phantom || !e.span) continue;
    const k = `${e.span.start}:${e.span.end}`;
    if (!bySpan.has(k)) bySpan.set(k, { key: k, span: e.span, all: [] });
    bySpan.get(k).all.push(e);
  }
  const buckets = [...bySpan.values()].sort((a, b) => a.span.start - b.span.start || size(a.span) - size(b.span));
  const ncands = buckets.reduce((n, b) => n + b.all.length, 0);
  // a kind's class: the classified writes it may pair with depend on it alone (kindOk)
  const klass = (w) => (w.w === "unknown" ? "U" : w.w === "reset" ? "R" : w.w === "assign" && w.op === "=" ? "A" : "X");
  const classMemo = new Map(); // "start:end|class" → { list, free }: one bucket's writes of that kind class (shared, never copied per event)
  const ofClass = (b, w) => {
    const k = `${b.key}|${klass(w)}`;
    if (!classMemo.has(k)) classMemo.set(k, { list: b.all.filter((e) => kindOk(w, e.grant)), free: 0 });
    return classMemo.get(k);
  };
  const nearMemo = new Map(); // "start:end|class" → the candidate lists of an event of that span and class
  /**
   * The classified writes an impl#1 event may pair with, as shared lists: its exact span's first, then every bucket within
   * MATCH_REACH whose span meets its own, innermost (smallest span) first. Each list keeps a cursor past its paired prefix.
   */
  const candsOf = (w) => {
    const mk = `${w.span.start}:${w.span.end}|${klass(w)}`;
    if (nearMemo.has(mk)) return nearMemo.get(mk);
    let lo = 0;
    let hi = buckets.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (buckets[mid].span.start <= w.span.start) lo = mid + 1; else hi = mid; }
    const own = bySpan.get(`${w.span.start}:${w.span.end}`);
    const near = [];
    for (let i = Math.max(0, lo - MATCH_REACH); i < Math.min(buckets.length, lo + MATCH_REACH); i++) {
      const b = buckets[i];
      if (b !== own && meets(w.span, b.span)) near.push(b);
    }
    near.sort((a, b) => size(a.span) - size(b.span));
    const lists = [...(own ? [own] : []), ...near].map((b) => ofClass(b, w)).filter((l) => l.list.length > 0);
    nearMemo.set(mk, lists);
    return lists;
  };
  for (const w of writes) if (!w.span) return w;
  const primary = writes.filter((w) => !w.reread);
  let budget = 64 * (writes.length + ncands) + 4096; // every candidate an augmenting path examines costs one step
  const owner = new Map(); // classified write → the impl#1 event paired with it
  const locked = new Set(); // classified writes whose pairing may not move (a `selfEdit` its call event leans on)
  const augment = (w, visited, depth) => {
    const lists = candsOf(w);
    // a free candidate first (the common case: no path to walk). A paired candidate never becomes free again, so each
    // shared list keeps a cursor past its paired prefix (amortized linear)
    for (const l of lists) {
      while (l.free < l.list.length && owner.has(l.list[l.free])) l.free++;
      if (l.free < l.list.length) { owner.set(l.list[l.free], w); return true; }
    }
    if (depth >= MATCH_DEPTH) return false;
    for (const l of lists) {
      for (const c of l.list) {
        if (--budget < 0) return false;
        if (visited.has(c) || locked.has(c)) continue;
        visited.add(c);
        if (augment(owner.get(c), visited, depth + 1)) { owner.set(c, w); return true; }
      }
    }
    return false;
  };
  const rankK = (w) => (w.w === "reset" ? 0 : w.w === "assign" ? 1 : 2);
  const byOrder = (a, b) => rankK(a) - rankK(b) || size(a.span) - size(b.span);
  // 1. the events of a known kind (`reset`, `=`), the most constrained first
  for (const w of primary.filter((x) => x.w !== "unknown").sort(byOrder)) {
    if (budget < 0 || !augment(w, new Set(), 0)) return w;
  }
  // a `@x = @x.reverse()` pairing: its call's ONE unknown-kind event at the same span needs nothing more
  const selfEditAt = new Map(); // impl#1 span → how many call events it excuses
  for (const [c, w] of owner) {
    if (!c.selfEdit || w.w !== "assign") continue;
    locked.add(c);
    const at = `${w.span.start}:${w.span.end}`;
    selfEditAt.set(at, (selfEditAt.get(at) ?? 0) + 1);
  }
  // 2. the events of unknown kind (augmenting paths may move a phase-1 pairing, never a locked one)
  for (const w of primary.filter((x) => x.w === "unknown").sort(byOrder)) {
    const at = `${w.span.start}:${w.span.end}`;
    if ((selfEditAt.get(at) ?? 0) > 0) { selfEditAt.set(at, selfEditAt.get(at) - 1); continue; }
    if (budget < 0 || !augment(w, new Set(), 0)) return w;
  }
  // 3. a re-reading: some classified write it meets
  for (const w of writes) if (w.reread && candsOf(w).length === 0) return w;
  return null;
}

/**
 * The first mention of `@name` in a file that the classified events do not account for, or -1.
 * Coverage unit: each lexical mention (lexicalMentions — `//` comments excluded) is assigned to the
 * innermost event span holding it (the latest start, then the earliest end); each span needs at least as many
 * events as mentions it was assigned.
 */
function tapeCoverageMiss(source, name, events, mentions = lexicalMentions(source, name)) {
  const spans = new Map(); // "start:end" → { start, end, n }
  for (const e of events) {
    if (e.name !== name || !e.span || e.phantom) continue;
    const k = `${e.span.start}:${e.span.end}`;
    const s = spans.get(k) ?? { start: e.span.start, end: e.span.end, n: 0, at: [] };
    s.n++;
    spans.set(k, s);
  }
  // the innermost span first — the LATEST start, then the earliest end (impl#1's statement spans can overrun into the
  // next statement's first token, so "smallest" misplaces a mention at a sibling's start); each takes the mentions
  // inside it no earlier-processed span took (a skip list over the sorted mentions: every mention is assigned once
  // — linear but for the sorts and one binary search per span)
  const list = [...spans.values()].sort((a, b) => b.start - a.start || a.end - b.end);
  const ms = [...mentions].sort((a, b) => a - b);
  const next = ms.map((_, i) => i);
  const find = (i) => {
    let r = i;
    while (r < ms.length && next[r] !== r) r = next[r];
    while (i < ms.length && next[i] !== i) { const k = next[i]; next[i] = r; i = k; }
    return r;
  };
  let miss = Infinity;
  for (const z of list) {
    let lo = 0;
    let hi = ms.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (ms[mid] < z.start) lo = mid + 1; else hi = mid; }
    for (let i = find(lo); i < ms.length && ms[i] < z.end; i = find(i + 1)) {
      z.at.push(ms[i]);
      next[i] = i + 1;
    }
    if (z.at.length > z.n) miss = Math.min(miss, z.at[z.n]);
  }
  for (let i = find(0); i < ms.length; i = find(i + 1)) { miss = Math.min(miss, ms[i]); break; }
  return miss === Infinity ? -1 : miss;
}

/**
 * Text that could be an in-place mutation of a value (an object, an array) anywhere in a source — a
 * coarse SUPERSET (comments and strings included): a write into a field / position (`a.b = v`, `a[i] += v`,
 * `a.b++`), a destructuring write into one (`[t.done] = …`, `({ a: t.text } = …)`), a `for` head whose
 * binder is one (`for (t.f of …)`), `delete`, ANY call — a method call (save a `?{}` query's terminal), a bare
 * call `f(…)`, a call of a result `g()(…)` (s490-fix-s66-grants-r5 F1: no name says what a program bound to it) —, a
 * computed call (`t.tags["push"](…)`),
 * `bind:` / `ref=`, a `^{}` / `_{}` block. Used ONLY as an additional reason to refuse (an element shared
 * with another holder could be mutated through it). Returns the offset of the first such site, or -1.
 * Linear: one forward pass over the brackets (s490-fix-s66-grants-r1 LOW-2 — the backward matching scan it
 * replaces was quadratic on nested `[ … ] =` text).
 */
/**
 * s490-fix-s66-grants-r4 (prototype pollution): the offset of the first text in a source that may redefine what a tape's
 * own methods and coercions run, or -1. `@xs.join(",")`, `@xs.includes(v)`, `` `${@xs}` ``, `@xs + ""`, `[@xs].join()` are
 * read as used up because `Array.prototype` neither keeps nor hands out the tape — a program that writes into a prototype
 * (`Array.prototype.join = function () { this.pop() }`, `Object.setPrototypeOf(…)`, `Object.defineProperty(…)`,
 * `Reflect.set(…)`, `x.__proto__.join = …`) makes that false. A text SUPERSET of those spellings: any `prototype`
 * (any case — `.prototype`, `["prototype"]`, `getPrototypeOf`, `setPrototypeOf`) or `__proto__`, any `defineProperty` /
 * `defineProperties` / `Reflect` word — in code, a string or prose alike. A false hit only refuses more.
 * s490-fix-s66-grants-r5: an extra layer under hostRebindSiteJs (the class rule — a key built at run time,
 * `Array["proto" + "type"]`, is its computed-key refusal). The text is read twice: as written and with its escapes
 * DECODED (`"\x70rototype"`, `"prototype"`, `"\u{70}rototype"`, `"\160rototype"`, `&#112;rototype` — r4 review
 * F3), so an escaped spelling is the same word; and `constructor` joins the words (`[].constructor` hands out
 * `Array` from any value, naming no global).
 */
const PROTOTYPE_TOUCH = /prototype|__proto__/i;
const PROTOTYPE_TOUCH_WORD = /\bdefinePropert(?:y|ies)\b|\bReflect\b|constructor/;
export function prototypeTouchSite(src) {
  const s = String(src ?? "");
  const first = (t) => {
    const a = t.search(PROTOTYPE_TOUCH);
    const b = t.search(PROTOTYPE_TOUCH_WORD);
    return a < 0 ? b : b < 0 ? a : Math.min(a, b);
  };
  const raw = first(s);
  const dec = decodeAllEscapes(s);
  if (dec === null) return raw;
  const d = first(dec.text);
  const at = d < 0 ? -1 : dec.at[d];
  return raw < 0 ? at : at < 0 ? raw : Math.min(raw, at);
}
/**
 * A text with every escape a JS string / template / identifier or an HTML character reference can spell DECODED —
 * `\xHH`, `\uHHHH`, `\u{H…}`, a legacy octal `\NNN`, `\<c>` → `<c>`, `&#N;` / `&#xH;` — and, for each character of
 * the decoded text, the offset in `s` of the escape it came from (`at`). A superset: escapes are decoded wherever they
 * stand (a comment, prose), a false hit only refuses more. null when `s` holds no `\` and no `&#` (nothing to decode).
 * Linear.
 */
function decodeAllEscapes(s) {
  if (s.indexOf("\\") < 0 && s.indexOf("&#") < 0) return null;
  const out = [];
  const at = [];
  const push = (cp, from) => {
    const str = Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "�";
    for (const ch of str) { out.push(ch); at.push(from); }
  };
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === "\\" && i + 1 < s.length) {
      const n = s[i + 1];
      let m;
      if (n === "x" && (m = /^[0-9a-fA-F]{2}/.exec(s.slice(i + 2, i + 4)))) { push(parseInt(m[0], 16), i); i += 4; continue; }
      if (n === "u" && s[i + 2] === "{" && (m = /^\{([0-9a-fA-F]{1,8})\}/.exec(s.slice(i + 2, i + 13)))) { push(parseInt(m[1], 16), i); i += 2 + m[0].length; continue; }
      if (n === "u" && (m = /^[0-9a-fA-F]{4}/.exec(s.slice(i + 2, i + 6)))) { push(parseInt(m[0], 16), i); i += 6; continue; }
      if ((m = /^[0-7]{1,3}/.exec(s.slice(i + 1, i + 4)))) { push(parseInt(m[0], 8), i); i += 1 + m[0].length; continue; }
      out.push(n); at.push(i); i += 2; continue;
    }
    if (c === "&" && s[i + 1] === "#") {
      const m = /^&#(?:[xX]([0-9a-fA-F]{1,8})|([0-9]{1,10}));?/.exec(s.slice(i, i + 14));
      if (m) { push(m[1] !== undefined ? parseInt(m[1], 16) : parseInt(m[2], 10), i); i += m[0].length; continue; }
    }
    out.push(c); at.push(i); i++;
  }
  return { text: out.join(""), at };
}

/**
 * s490-fix-s66-grants-r5 (r4 review F2 — PA direction: close the host-rebinding CLASS by allow-list). A tape's used-up
 * reads (`@xs.join(",")`, `` `${@xs}` ``, `.length`) and impl#1's own runtime (`Array.isArray(v)`, `JSON.stringify(v)`,
 * …) call host bindings with the tape; a program that rebinds ANY host name or member (`Array.isArray = …`,
 * `Math.max = …`, `window.f = …`, `X[k] = …`, `const A = Array; A.isArray = …`, `Object.assign(Array, …)`) changes
 * what those calls run. Five reviews found five such doors through lists of names; this rule lists none. It reads the
 * program impl#1 COMPILED (every JS artifact of the file's compile — client, server, library, worker — the code that
 * runs, after every raw text impl#1 holds has been lowered), with exact JS scoping (acorn), and admits a program only
 * when every one of these holds:
 *   (a) every write — `=`, a compound `op=`, `++` / `--`, `delete`, a `for (… in / of …)` target, a destructuring
 *       target — is rooted at a binding the program DECLARES (a `const` / `let` / `var` / function / class / parameter /
 *       catch / import binding in scope). An undeclared name (`Array.isArray = …`, `globalThis.x = …`, `console.warn =
 *       …`, `isArray = …`), `this`, a call's result, a literal: refused;
 *   (b) every computed member access `o[k]` whose key is not a plain literal (a string or number literal written with
 *       no escape) is rooted at a declared binding (`Array["proto" + "type"]` refused; `xs[i]` on a local admitted);
 *   (c) the value of an undeclared name never enters the program's own values: it may stand only as the root of a
 *       callee (`Math.max(…)`, `console.log(…)`, `new Date()`, `document.getElementById(…)` — non-computed steps) or
 *       under `typeof`. `const A = Array`, `f(window)`, `Object.assign(Array, …)`, `x = Math.PI`: refused;
 *   (d) no code from text: a call of `eval` / `Function`, `setTimeout` / `setInterval` with no function literal first,
 *       a dynamic `import(…)` of a specifier that is not a plain string literal, a `with` statement: refused.
 * The runtime's own names (`_scrml_*`) are declared by impl#1's runtime — a program cannot spell one (impl#1:
 * E-NAME-COLLIDES-RESERVED-PREFIX, and the tape rule requires a compile with ZERO errors); `undefined` / `NaN` /
 * `Infinity` are immutable. Returns null (admitted) or `{ at, why }` (the offset in `code` and what it is).
 * ⚠ INTERIM (g-fix-s66-prototype-scan-runtime-keys-s490): an object a HOST CALL returns, navigated to the global object
 * through declared bindings (`const el = document.getElementById("a"); el.ownerDocument.defaultView.Array.isArray = …`),
 * and code built at run time into an HTML / URL sink (`el.innerHTML = s`) are not refused by this rule.
 */
const JS_IMMUTABLE_GLOBALS = new Set(["undefined", "NaN", "Infinity"]);
const RUNTIME_NAME = /^_scrml_/;
const CODE_FROM_TEXT_CALLEES = new Set(["eval", "Function"]);
const TIMER_CALLEES = new Set(["setTimeout", "setInterval", "setImmediate"]);
const JS_SKIP_KEYS = new Set(["type", "start", "end", "loc", "range"]);
export function hostRebindSiteJs(code) {
  const { ast, error: e } = parseEmittedJs(code);
  if (!ast) return { at: typeof e?.pos === "number" ? e.pos : 0, why: "JS the tool cannot parse (its writes are unread)" };
  // ---- pass 1: scopes and their declared names (hoisting: a name is in scope anywhere in its scope) ----
  const scopeOf = new Map(); // scope-creating node → { parent, fn, names }
  const mk = (parent, fn) => ({ parent, fn, names: new Set() });
  const fnScope = (sc) => { let s = sc; while (s && !s.fn) s = s.parent; return s; };
  const declarePattern = (p, sc) => {
    if (!p) return;
    switch (p.type) {
      case "Identifier": sc.names.add(p.name); return;
      case "ObjectPattern": for (const q of p.properties) declarePattern(q.type === "RestElement" ? q.argument : q.value, sc); return;
      case "ArrayPattern": for (const q of p.elements) declarePattern(q, sc); return;
      case "AssignmentPattern": declarePattern(p.left, sc); return;
      case "RestElement": declarePattern(p.argument, sc); return;
      default: return;
    }
  };
  const children = (n) => {
    const out = [];
    for (const k of Object.keys(n)) {
      if (JS_SKIP_KEYS.has(k)) continue;
      const v = n[k];
      if (Array.isArray(v)) { for (const x of v) if (x && typeof x.type === "string") out.push([k, x]); } else if (v && typeof v.type === "string") out.push([k, v]);
    }
    return out;
  };
  // iterative (a deep program must not overflow the tool's stack): [node, scope]
  const stack1 = [[ast, null]];
  while (stack1.length) {
    const [n, outer] = stack1.pop();
    let sc = outer;
    switch (n.type) {
      case "Program": sc = mk(null, true); scopeOf.set(n, sc); break;
      case "FunctionDeclaration":
        if (n.id) outer.names.add(n.id.name);
        sc = mk(outer, true); scopeOf.set(n, sc);
        sc.names.add("arguments");
        for (const p of n.params) declarePattern(p, sc);
        break;
      case "FunctionExpression": case "ArrowFunctionExpression":
        sc = mk(outer, true); scopeOf.set(n, sc);
        if (n.id) sc.names.add(n.id.name);
        if (n.type === "FunctionExpression") sc.names.add("arguments");
        for (const p of n.params) declarePattern(p, sc);
        break;
      case "ClassDeclaration": if (n.id) outer.names.add(n.id.name); sc = mk(outer, false); scopeOf.set(n, sc); break;
      case "ClassExpression": sc = mk(outer, false); scopeOf.set(n, sc); if (n.id) sc.names.add(n.id.name); break;
      case "StaticBlock": sc = mk(outer, true); scopeOf.set(n, sc); break;
      case "CatchClause": sc = mk(outer, false); scopeOf.set(n, sc); declarePattern(n.param, sc); break;
      case "BlockStatement": case "ForStatement": case "ForInStatement": case "ForOfStatement": case "SwitchStatement":
        sc = mk(outer, false); scopeOf.set(n, sc); break;
      case "VariableDeclaration":
        for (const d of n.declarations) declarePattern(d.id, n.kind === "var" ? fnScope(outer) : outer);
        break;
      case "ImportDeclaration":
        for (const s of n.specifiers) if (s.local) fnScope(outer).names.add(s.local.name);
        break;
      default: break;
    }
    for (const [, c] of children(n)) stack1.push([c, sc]);
  }
  // the names in scope at the walk's position: each scope's names counted in on entry and out on exit (pass 2 below), so a
  // lookup is O(1) however deep the scopes nest (linear in the program, not in program × depth)
  const inScope = new Map();
  const enter = (sc) => { for (const nm of sc.names) inScope.set(nm, (inScope.get(nm) ?? 0) + 1); };
  const leave = (sc) => { for (const nm of sc.names) inScope.set(nm, inScope.get(nm) - 1); };
  const resolves = (name) => (inScope.get(name) ?? 0) > 0;
  const plainKey = (p) => p && p.type === "Literal" && (typeof p.value === "string" || typeof p.value === "number") && typeof p.raw === "string" && !p.raw.includes("\\");
  const unwrapChain = (e) => (e && e.type === "ChainExpression" ? e.expression : e);
  // the root of a member path (`a.b[c].d` → `a`), or the non-member node that ends it
  const memberRoot = (e) => { let x = unwrapChain(e); while (x && x.type === "MemberExpression") x = unwrapChain(x.object); return x; };
  // a member path's root a write / computed access may stand on: a declared binding, the runtime's own name, or what a
  // call of the runtime's own function returns (`_scrml_cs_reactive_get("users").sortedBy = …` — a cell's value: impl#1's
  // lowering of `@users.sortedBy = …`)
  const rootDeclared = (root, sc) => {
    const r = root && root.type === "CallExpression" ? unwrapChain(root.callee) : root;
    if (root && root.type === "CallExpression" && !(r && r.type === "Identifier" && RUNTIME_NAME.test(r.name))) return false;
    return !!r && r.type === "Identifier" && (resolves(r.name, sc) || RUNTIME_NAME.test(r.name));
  };
  // ---- pass 2: references, writes, computed accesses — with each node's parent chain (iterative) ----
  let hit = null;
  const fail = (node, why) => { if (!hit || node.start < hit.at) hit = { at: node.start, why }; };
  const checkTarget = (t, sc) => {
    if (!t) return;
    switch (t.type) {
      case "Identifier":
        if (!resolves(t.name, sc) && !RUNTIME_NAME.test(t.name)) fail(t, `a write of \`${t.name}\`, a name the program does not declare`);
        return;
      case "MemberExpression": case "ChainExpression": {
        const r = memberRoot(t);
        if (!rootDeclared(r, sc)) fail(t, `a write into ${r?.type === "Identifier" ? `\`${r.name}\`, a name the program does not declare` : r?.type === "ThisExpression" ? "`this`" : "a value no declared binding holds"}`);
        return;
      }
      case "ObjectPattern": for (const q of t.properties) checkTarget(q.type === "RestElement" ? q.argument : q.value, sc); return;
      case "ArrayPattern": for (const q of t.elements) checkTarget(q, sc); return;
      case "AssignmentPattern": checkTarget(t.left, sc); return;
      case "RestElement": checkTarget(t.argument, sc); return;
      default: fail(t, "a write into a value no declared binding holds"); return;
    }
  };
  // [node, scope, parent, key, grandparent-chain] — the chain is the list of [node, key] above, kept as a linked list
  const stack2 = [[ast, null, null]];
  while (stack2.length) {
    const top = stack2.pop();
    if (top.length === 1) { leave(top[0]); continue; } // a scope's exit marker
    const [n, outer, up] = top; // up: { node, key, up } — the parent link
    const own = scopeOf.get(n);
    const sc = own ?? outer;
    if (own) { enter(own); stack2.push([own]); } // exited once every child is walked
    switch (n.type) {
      case "WithStatement": fail(n, "a `with` statement (its names resolve at run time)"); break;
      // a dynamic `import(…)` of a specifier built at run time; a plain string literal names a module, as a static import
      // does (impl#1's server driver load: `import("pg")`)
      case "ImportExpression": if (!plainKey(n.source) || typeof n.source.value !== "string") fail(n, "a dynamic `import(…)` of a specifier built at run time (code from text)"); break;
      case "AssignmentExpression": checkTarget(n.left, sc); break;
      case "UpdateExpression": checkTarget(n.argument, sc); break;
      case "UnaryExpression": if (n.operator === "delete") checkTarget(n.argument, sc); break;
      case "ForInStatement": case "ForOfStatement": if (n.left.type !== "VariableDeclaration") checkTarget(n.left, sc); break;
      case "MemberExpression":
        if (n.computed && !plainKey(n.property)) {
          // the root through calls too (`f()[k]` stands on `f`): a host value entering it is (c)'s refusal
          let r = unwrapChain(n.object);
          for (;;) {
            if (r && r.type === "MemberExpression") r = unwrapChain(r.object);
            else if (r && r.type === "CallExpression") r = unwrapChain(r.callee);
            else break;
          }
          if (!rootDeclared(r, sc)) fail(n, `a computed member access \`[…]\` with a key built at run time on ${r?.type === "Identifier" ? `\`${r.name}\`, a name the program does not declare` : "a value no declared binding holds"}`);
        }
        break;
      case "CallExpression": case "NewExpression": {
        const c = unwrapChain(n.callee);
        if (c && c.type === "Identifier" && !resolves(c.name, sc)) {
          if (CODE_FROM_TEXT_CALLEES.has(c.name)) fail(n, `a call of \`${c.name}\` (code from text)`);
          if (TIMER_CALLEES.has(c.name)) {
            const a0 = n.arguments[0];
            if (!a0 || (a0.type !== "FunctionExpression" && a0.type !== "ArrowFunctionExpression")) fail(n, `\`${c.name}\` with no function literal first (a string argument is code from text)`);
          }
        }
        break;
      }
      case "Identifier": {
        if (!up) break;
        const p = up.node, k = up.key;
        // not a reference: a property name, an object key, a label, a declaration's / import's / export's own name
        if ((p.type === "MemberExpression" && k === "property" && !p.computed)
          || ((p.type === "Property" || p.type === "MethodDefinition" || p.type === "PropertyDefinition") && k === "key" && !p.computed)
          || ((p.type === "LabeledStatement" || p.type === "BreakStatement" || p.type === "ContinueStatement") && k === "label")
          || p.type === "ImportSpecifier" || p.type === "ImportDefaultSpecifier" || p.type === "ImportNamespaceSpecifier" || p.type === "ExportSpecifier"
          || p.type === "MetaProperty"
          || ((p.type === "FunctionDeclaration" || p.type === "FunctionExpression" || p.type === "ClassDeclaration" || p.type === "ClassExpression") && k === "id")) break;
        if (resolves(n.name, sc) || RUNTIME_NAME.test(n.name) || JS_IMMUTABLE_GLOBALS.has(n.name)) break;
        // a declaration pattern's own name is declared in its scope (pass 1), so it resolved above; an assignment
        // target is checked by checkTarget. Here: the VALUE of an undeclared name — admitted only as a callee root
        if (p.type === "UnaryExpression" && p.operator === "typeof") break;
        let cur = n, link = up;
        while (link && ((link.node.type === "MemberExpression" && link.key === "object" && (!link.node.computed || plainKey(link.node.property))) || link.node.type === "ChainExpression")) { cur = link.node; link = link.up; }
        if (link && (((link.node.type === "CallExpression" || link.node.type === "NewExpression") && link.key === "callee") || (link.node.type === "TaggedTemplateExpression" && link.key === "tag"))) break;
        // an assignment / update / delete target is (a)'s finding, not this one
        if (link && ((link.node.type === "AssignmentExpression" && link.key === "left") || link.node.type === "UpdateExpression" || (link.node.type === "UnaryExpression" && link.node.operator === "delete"))) break;
        // the runtime's own binding of a host value (`var _scrml_g = globalThis;` — a program cannot declare a `_scrml_` name)
        if (cur === n && p.type === "VariableDeclarator" && k === "init" && p.id?.type === "Identifier" && RUNTIME_NAME.test(p.id.name)) break;
        fail(n, `the value of \`${n.name}\`, a name the program does not declare (a host binding), enters the program's values${cur !== n ? " (a member read of it)" : ""}`);
        break;
      }
      case "ThisExpression": {
        // `this` outside a method is the global object (a sloppy function, the top level): only as a callee root
        let link = up;
        while (link && ((link.node.type === "MemberExpression" && link.key === "object" && (!link.node.computed || plainKey(link.node.property))) || link.node.type === "ChainExpression")) link = link.up;
        if (link && (link.node.type === "CallExpression" || link.node.type === "NewExpression") && link.key === "callee") break;
        if (link && ((link.node.type === "AssignmentExpression" && link.key === "left") || link.node.type === "UpdateExpression" || (link.node.type === "UnaryExpression" && link.node.operator === "delete"))) break;
        // forwarded as the receiver of `f.call(this, …)` / `f.apply(this, …)` — the callee's own uses of `this` are read
        // where they stand (impl#1's handler wrappers: `}).call(this, _scrml_event)`, `handler.apply(this, args)`)
        if (up && up.node.type === "CallExpression" && up.key === "arguments" && up.node.arguments[0] === n) {
          const c = unwrapChain(up.node.callee);
          if (c && c.type === "MemberExpression" && !c.computed && c.property.type === "Identifier" && (c.property.name === "call" || c.property.name === "apply")) break;
        }
        fail(n, "the value of `this` (the global object outside a method) enters the program's values");
        break;
      }
      default: break;
    }
    for (const [k, c] of children(n)) stack2.push([c, sc, { node: n, key: k, up }]);
  }
  return hit;
}
/**
 * s492-fix-s66-grants-r10 (#2447 r9 review HIGH-1, MED-2 — the class, fail closed, ⚠ INTERIM): the first identifier in
 * a text that is spelled with a non-ASCII character or a `\u` escape — `{ at, spelling }` — or null.
 *
 * Why: the tape rule's text reads (inPlaceMutationSite's INPLACE_* superset, serverFreshCallees' (j3) token scan, and
 * every other scan of source or emitted text in this file) and impl#1's own logic tokenizer (tokenGapUnit: it DROPS every
 * non-ASCII code unit and every `\`) read identifiers as ASCII. `t.éx = "z"` / `t.texta = "z"` / `t.ñ++` is no
 * in-place write to them, and `H.éload(t)` reads as a plain call of `load` — each a wrong grant (rep ip1–ip7, sv1–sv11).
 * Rather than make each of those reads Unicode- and escape-aware (and prove none is missed), the tape decision refuses
 * a project whose text holds such a spelling at all (tapeGrantsFor), and the two readers that admit on their own
 * (inPlaceMutationSite, serverFreshCallees) fail closed on it too. With no such spelling, every identifier in the text
 * is `[A-Za-z_$][A-Za-z0-9_$]*` and the ASCII classes read it exactly.
 *
 * Read on the RAW text — code, comment, string and markup prose alike (no mask: the non-code mask's misreads can hide
 * code, sourceNonCodeMask). A maximal run of identifier parts — `[\p{ID_Continue}$‌‍]` or a `\u` escape that
 * spells one — is such a spelling when it holds a non-ASCII character or an escape, unless it is ONLY non-ASCII
 * characters none of which can start an identifier (a variation selector or ZWJ inside an emoji, a `·` between spaces):
 * every JS identifier starts with `$`, `_`, an ASCII letter, a `\u` escape or a non-ASCII ID_Start character, so a run
 * holding one is never excepted. An escape that spells no identifier part (`" "`, `"❯"`, a lone surrogate) is
 * no part of an identifier in JS — such a text is a string or not JS — and ends the run. A false hit (accented prose,
 * `"A"`) only refuses. Linear.
 */
const ID_SPELLING_PART = /[\p{ID_Continue}$‌‍]/u;
const ID_SPELLING_RUN = /(?:[\p{ID_Continue}$‌‍]|\\u\{[0-9a-fA-F]+\}|\\u[0-9a-fA-F]{4})+/gu;
export function unreadIdSpelling(text) {
  const s = String(text ?? "");
  if (!/[^\x00-\x7f]|\\u/.test(s)) return null;
  for (const m of s.matchAll(ID_SPELLING_RUN)) {
    const r = m[0];
    if (!/[^\x00-\x7f]|\\u/.test(r)) continue;
    // the run's segments: split at an escape that spells no identifier part
    let start = 0, ascii = false, wide = false, esc = false, idStart = false;
    const seg = (end) => {
      if ((wide || esc) && (ascii || esc || idStart)) return { at: m.index + start, spelling: r.slice(start, end) };
      return null;
    };
    for (let i = 0; i < r.length;) {
      const e = r[i] === "\\" ? /^\\u(?:\{([0-9a-fA-F]+)\}|([0-9a-fA-F]{4}))/.exec(r.slice(i, i + 16)) : null;
      if (e) {
        const cp = parseInt(e[1] ?? e[2], 16);
        const ch = cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
        // (a lone surrogate is no ID_Continue code point under the `u` flag: it ends the run)
        if (ch !== "" && ID_SPELLING_PART.test(ch)) { esc = true; i += e[0].length; continue; }
        const hit = seg(i);
        if (hit) return hit;
        i += e[0].length;
        start = i; ascii = wide = esc = idStart = false;
        continue;
      }
      const cp = r.codePointAt(i);
      const ch = String.fromCodePoint(cp);
      if (cp < 0x80) ascii = true;
      else { wide = true; if (/\p{ID_Start}/u.test(ch)) idStart = true; }
      i += ch.length;
    }
    const hit = seg(r.length);
    if (hit) return hit;
  }
  return null;
}

const INPLACE_WRITE = /[\w$)\]]\s*\??\.\s*[A-Za-z_$][\w$]*\s*(?:(?:\*\*|<<|>>>|>>|&&|\|\||\?\?|[-+*/%&|^])?=(?![=>])|\+\+|--)|(?:\+\+|--)\s*@?[A-Za-z_$][\w$]*\s*(?:\??\.|\[)|\bdelete\b|\bbind:|\bref\s*=|[\^_]=?\{/g;
/** An assignment operator or `++` / `--`, at a position (sticky — tested right after a closing bracket). */
const INPLACE_ASSIGN_AFTER = /\s*(?:(?:\*\*|<<|>>>|>>|&&|\|\||\?\?|[-+*/%&|^])?=(?![=>])|\+\+|--)/y;
/** A call's `(` (or `?.(`), at a position (sticky — tested right after a closing `]`: a computed call `a[k](…)`). */
const INPLACE_CALL_AFTER = /\s*(?:\?\.\s*)?\(/y;
/** Words that end before a `[` without making it a position (`const [a] = …`, `for (let [k, v] of …)`, `return [x]`). */
const INPLACE_NOT_VALUE = "const|let|var|of|in|return|typeof|instanceof|case|do|else|new|void|yield|await|throw|delete";
/** A member path's step: a value (not one of those words) followed by `.name` / `?.name` / `[` — the target of an in-place write. */
const INPLACE_MEMBER_STEP = new RegExp(`(?:[)\\]]|(?<![\\w$])(?!(?:${INPLACE_NOT_VALUE})\\b)[\\w$]+)\\s*(?:\\??\\.\\s*[A-Za-z_$]|\\?\\.\\s*\\[|\\[)`, "g");
const INPLACE_NOT_VALUE_WORD = new RegExp(`^(?:${INPLACE_NOT_VALUE})$`);
/** A `for (… of / in …)` head: group 1 is its binder text (`;` / `(` / `)` bound the head — linear). */
const INPLACE_FOR_HEAD = /\bfor\s*(?:await\s*)?\(([^;()]*?)\b(?:of|in)\b/g;
const INPLACE_CALL = /([\w$)\]}@])\s*\??\.\s*([A-Za-z_$][\w$]*)\s*\(/g;
/** s490-fix-s66-grants-r5 F1: a BARE call `f(…)` / `f?.(…)` (group 1 the name; a declaration's or a keyword's `(` is no call) or a call of a call's / a group's result `)(…)`. */
const INPLACE_BARE_CALL = /(?<![\w$.@])([A-Za-z_$][\w$]*)\s*(?:\?\.\s*)?\(|\)\s*(?:\?\.\s*)?\(/g;
const INPLACE_CALL_NOT_CALLEE = new Set(["if", "for", "while", "switch", "catch", "with", "function", "fn", "return", "typeof", "void", "delete", "await", "yield", "in", "of", "instanceof", "case", "do", "else", "throw", "new", "class", "extends", "const", "let", "var"]);
const QUERY_TERMINALS = new Set(["all", "get", "run", "first", "prepare"]);
/**
 * s492-fix-s66-grants-r6 (ruling:user-voice-scrml.md-S492-server-call-result-fresh): the program's own functions impl#1
 * places on the SERVER — a client call of one is a fetch of a route, its arguments cross the wire as serialized copies,
 * and its result is decoded off the wire (no other holder). Such a call is no in-place write of a client value (the r5
 * F1 rule — any call is one — is lifted for it, and only for it), and its result is a FRESH value.
 * ⚠ INTERIM (g-fix-s66-server-call-fresh-interim-s492): PERMANENT is value flow over the compiled JS.
 *
 * Placement is read from what impl#1 EMITS, never from a `server` keyword, a name or a guess at §12 inference. Every
 * artifact is read AS JS (r8, the r7 review's LOW-1 and its class): acorn parses it (jsCodeReading) and a name counts
 * only where it is an IDENTIFIER IN A CODE POSITION — a binding or a reference — never in a comment, a string, a
 * template chunk, a non-computed property key / member name / method name, or a label. impl#1's runtime and its own
 * comments spell everyday words (`get`, `fetch`, `count`, `submit`, `query`, `run` …) as property names and prose; a
 * token scan read each as the program's `N` and refused it. An artifact acorn cannot parse admits no name (fail closed).
 * A name `N` is admitted only when ALL hold (anything else — F1 as before, fail closed):
 *   (j1) a client-side artifact defines exactly one fetch stub — an `async` function named `_scrml_fetch_N_k` — whose
 *        own body (not a nested function's) calls `_scrml_fetch_with_csrf_retry` first with a string-literal route
 *        `"/_scrml/…"` that a SERVER artifact serves (a non-computed property `path` whose value is that string);
 *   (j2) no client-side artifact (every artifact but the server's) holds a client body or a split of `N` (an identifier
 *        `_scrml_N_k` / `_scrml_cps_N_k`, a second stub), nor the identifier `N` itself, declared or referenced;
 *   (j3) in the source text of every file (`sources`: `{ text, closure }`), every occurrence of the token `N` is either
 *        its ONE declaration `function N(` in a file of the import closure, or a plain call `N(` in one (not `.N(`, `@N`,
 *        `N?.(`, `new N(`, `fn N(`; an import, a parameter, a binding, a field, a component prop — refused); an
 *        occurrence inside a region sourceNonCodeMask reads as no code (a comment, a string or template literal, prose
 *        a quote swallowed, a run it cannot close) REFUSES (r9 — a template's `${…}` is code and is read); a text that
 *        holds ANY identifier spelled with a non-ASCII character or a `\u` escape (unreadIdSpelling — r10; r9 refused
 *        only an escaped spelling of `N`) admits no name at all, so the scan's ASCII tokens and boundaries are exact;
 *   (j4) the client-side artifacts reference the stub (as an identifier) exactly once per source call, plus its
 *        definition (a call impl#1 emits twice — a cell initialiser `<ys> = N()` is one — or not at all, refuses);
 *   (j5) no SERVER artifact holds the identifier `N`, declared or referenced (r7 LOW-2: a server body that calls `N`
 *        runs it in process — impl#1 emits an in-process peer `async function N(`, no wire between: a call of program
 *        code, F1; the route and handler impl#1 emits for `N` are `__ri_route_…` / `_scrml_…` identifiers, never `N`).
 * WHAT CARRIES SOUNDNESS (r9 — the r8 review's LOW-1 showed r8's "(j2) + (j5) alone" false): (j2) + (j5) read every
 * binding of `N` that impl#1 EMITS — no client artifact names `N` or holds a body of it, no server artifact names it, a
 * string or a property NAME binds nothing (`obj.load` / `obj["load"]` reach a property). But impl#1 does not emit every
 * name the source binds: a component prop is SUBSTITUTED (`props={ load: fn }` + `<Btn load=push1/>` compiles a body's
 * `load(@xs)` to `_scrml_push1_6(@xs)` — no identifier `load` anywhere), so a call the source spells `N(` may run a
 * CLIENT function that writes in place, and only the source shows it. For such a name (components / props, and any
 * other binding impl#1 erases) (j3) is LOAD-BEARING: its "every occurrence is the one declaration or a plain call"
 * refuses the props declaration and the attribute — which is why (j3) reads every mask region holding `N` as a
 * refusal (r9): r8 skipped them, and a misread region (a regex literal's quote, a quote in prose) hid both and
 * admitted `load` (the review's c5). Defense in depth beside (j3): fixS66's own component guards refuse a tape a
 * component instance may reach. With (j3) held this way, every occurrence of `N` in the program's text is its one
 * declaration or a plain call, and every invocation the compiled program can make is a fetch through the stub. The
 * in-place scan skips only text `N(`, and a text `N(` that is no call (prose, a string) skips nothing that could
 * write; `freshCalls` names only `call` nodes of impl#1's tree. (j4) is a cross-check (each source call compiled to the
 * stub once): a doubled emission can cancel a prose "call" (`<p>(N()</p>`), harmlessly by the argument above.
 * PERMANENT (g-fix-s66-server-call-fresh-interim-s492): count impl#1's own `call` nodes of `N` — deduped by node
 * identity / span, since impl#1's tree holds a handler twice (r7) — against the stub references, or value flow; then
 * the text reading of (j3) is no longer load-bearing.
 * r11 (ruling:user-voice-scrml.md-S492-2447-read-compiled-js — "text scans may only ADD refusals, never admit"):
 *   (j6) every occurrence of the stub's identifier in a client artifact is its ONE FunctionDeclaration or the callee of
 *        a non-optional CallExpression (jsCodeReading `stubUse`) — so, the name having no other binding, every such call
 *        resolves to the stub; a sequence / member / optional / `.call` callee, a value, a second binding, the name in a
 *        string or as a property — refused. And no client artifact spells `N` as a property / member / key name (the
 *        r10 review's MED-1: `window./**\/load(t)` compiles to `window.load(t)`, a host call (j3) read as `load(`).
 *   The text readings (j3) / (j4) stay, as REFUSERS only. What admits is the compiled program: the names returned here
 *   are a precondition, and the two things they drive are re-checked against the compiled JS — the in-place exemption
 *   (cellReachSiteJs exempts exactly the CallExpressions that resolve to the stub; its body is read with the arguments
 *   it is handed; a component prop impl#1 substituted compiles to a call of another function, which is read as one), and
 *   a written server result's freshness (fresh only where cellReachSiteJs finds no in-place site that may reach a cell
 *   value — tapeGrantsFor). So a misread of the source text here can no longer admit a write in place.
 * Linear: one parse and one walk of each artifact, one pass over each text. `js`: `[{ label, code, key }]`
 * (compiledReading / outputJsArtifacts — `key` is the output key, `serverJs` the server's; any other key is client-side
 * and the label is never read). Returns a Set of names.
 */
const SERVER_CALL_AFTER_WORD = new Set(["return", "await", "else", "do", "case", "typeof", "void", "in", "of", "yield", "throw"]);
export function serverFreshCallees(js, sources) {
  return serverFreshReading(js, sources).names;
}
/** serverFreshCallees' reading: `names` (the admitted `N`s) and `stubs` (each admitted `N` → its stub identifier). */
function serverFreshReading(js, sources) {
  const out = new Set();
  const stubOf = new Map();
  const result = { names: out, stubs: stubOf };
  const isServer = (a) => a.key === "serverJs";
  const arts = (js ?? []).filter((a) => typeof a.code === "string");
  const served = new Set();
  const serverIds = new Set(); // (j5) every code identifier of a server artifact
  const stubDefs = new Map(); // N → [{ stub, route }]
  const blocked = new Set(); // (j2) names a client identifier, body or split shows
  const tokens = new Map(); // (j4) a `_scrml_fetch_N_k` identifier → its count
  const stubUses = new Map(); // (j6, r11) a `_scrml_fetch_N_k` identifier → how its occurrences stand (jsCodeReading)
  for (const a of arts) {
    const rd = jsCodeReading(a.code);
    if (!rd) return result; // JS acorn cannot parse: nothing in the program is read — no name is admitted
    if (isServer(a)) {
      for (const p of rd.paths) served.add(p);
      for (const n of rd.ids.keys()) serverIds.add(n);
      continue;
    }
    for (const { stub, n, route } of rd.stubs) {
      if (!stubDefs.has(n)) stubDefs.set(n, []);
      stubDefs.get(n).push({ stub, route });
    }
    for (const [nm, u] of rd.stubUse) {
      const t = stubUses.get(nm) ?? { top: 0, call: 0, other: 0, spelled: 0 };
      t.top += u.top; t.call += u.call; t.other += u.other; t.spelled += u.spelled;
      stubUses.set(nm, t);
    }
    // r11 (the r10 review's MED-1: `window./**/load(t)` compiles to `window.load(t)`, a host call the source text reads
    // as a call of `load`): a name a client artifact spells as a property / member / key is not admitted
    for (const nm of rd.names) blocked.add(nm);
    for (const [t, k] of rd.ids) {
      if (!t.startsWith("_scrml_")) { blocked.add(t); continue; }
      if (/^_scrml_fetch_[A-Za-z_$][\w$]*?_\d+$/.test(t)) { tokens.set(t, (tokens.get(t) ?? 0) + k); continue; }
      const c = t.match(/^_scrml_(?:cps_)?([A-Za-z_$][\w$]*?)_(\d+)$/);
      if (c) blocked.add(c[1]);
    }
  }
  // the source side: per candidate name, declarations / calls / anything else
  const cand = new Map(); // N → { decls, calls, other }
  for (const [n, defs] of stubDefs) {
    // (j6, r11 — ruling:user-voice-scrml.md-S492-2447-read-compiled-js) every occurrence of the stub's identifier in a
    // client artifact is its ONE top-level declaration or the callee of a non-optional call: the name has no other
    // binding, so each such call resolves to the stub (a member / computed / optional / `call` / sequence callee, a value,
    // a second binding, the name spelled in a string or as a property — refused)
    const u = stubUses.get(defs[0]?.stub) ?? { top: 0, call: 0, other: 1, spelled: 0 };
    const direct = u.top === 1 && u.other === 0 && u.spelled === 0;
    if (direct && defs.length === 1 && defs[0].route && served.has(defs[0].route) && !blocked.has(n) && !serverIds.has(n)) cand.set(n, { decls: 0, calls: 0, other: 0 });
  }
  if (cand.size === 0) return result;
  for (const { text, closure } of sources ?? []) {
    const s = String(text ?? "");
    // r10 (MED-2; r9 refused only an escaped spelling OF `N`): the token scan below and its name boundaries read ASCII
    // identifiers — `H.éload(` reads as a plain call of `load`, an escaped `load` as no token `load`. A text holding ANY
    // identifier spelled with a non-ASCII character or a `\u` escape (unreadIdSpelling — code or not) admits no name
    if (unreadIdSpelling(s)) return result;
    const nonCode = sourceNonCodeMask(s);
    for (const m of s.matchAll(/(?<![\w$])[A-Za-z_$][\w$]*/g)) {
      const c = cand.get(m[0]);
      if (!c) continue;
      // (j3) r9 (the r8 review's LOW-1): a mention inside ANY region the mask reads as no code — a comment, a string, a
      // template chunk, markup prose a quote or backtick swallowed, a run the mask cannot close (an unclosed backtick,
      // `/*` or `<!--` to the end of the text, a quote to the end of its line) — REFUSES `N`. The mask cannot tell a real
      // literal from code a misread hid (a regex literal's quote, a quote in prose), and (j3) is the only reader of a name
      // impl#1 erases from its output (a component prop, above), so a hidden region holding `N` is unread: fail closed
      // (r7's default, kept with r8's string-aware mask)
      if (nonCode[m.index]) { c.other++; continue; }
      let p = m.index - 1;
      while (p >= 0 && /\s/.test(s[p])) p--;
      let q = m.index + m[0].length;
      while (q < s.length && /\s/.test(s[q])) q++;
      const callParen = s[q] === "(";
      // the word before (`function`, `fn`, `new` …)
      let w = p;
      while (w >= 0 && /[\w$]/.test(s[w])) w--;
      const prevWord = s.slice(w + 1, p + 1);
      const beforeWord = (() => { let z = w; while (z >= 0 && /\s/.test(s[z])) z--; return z >= 0 ? s[z] : ""; })();
      if (!closure || !callParen) { c.other++; continue; }
      if (prevWord === "function") { if (beforeWord !== "." && beforeWord !== "*") c.decls++; else c.other++; continue; }
      // a call: the token stands where an expression starts — after a punctuator that is no member access, sigil or
      // generator star, or after a word that takes an operand; anything else (prose, `fn N(`, `new N(`) is no call this
      // rule reads
      if (prevWord !== "" ? !SERVER_CALL_AFTER_WORD.has(prevWord) : (p >= 0 && /[.@#*'"`\\]/.test(s[p]))) { c.other++; continue; }
      c.calls++;
    }
  }
  for (const [n, c] of cand) {
    const stub = stubDefs.get(n)[0].stub;
    if (c.decls === 1 && c.other === 0 && (tokens.get(stub) ?? 0) === c.calls + 1) { out.add(n); stubOf.set(n, stub); }
  }
  return result;
}

/** acorn's options for impl#1's emitted JS (hostRebindSiteJs, jsCodeReading): a script, else a module. */
const JS_PARSE_BASE = { ecmaVersion: "latest", allowReturnOutsideFunction: true, allowHashBang: true, allowAwaitOutsideFunction: true, allowImportExportEverywhere: true };
/** `code` parsed by acorn as a script, else as a module: `{ ast }` or `{ error }` (acorn's error, for its offset). */
function parseEmittedJs(code) {
  try { return { ast: acornParse(code, { ...JS_PARSE_BASE, sourceType: "script" }) }; } catch {
    try { return { ast: acornParse(code, { ...JS_PARSE_BASE, sourceType: "module" }) }; } catch (error) { return { error }; }
  }
}

/**
 * The edges of an ESTree node on which an Identifier is a NAME, not code (r8): a non-computed member name, property key
 * (object, pattern, class member — a shorthand `{ N }` property's VALUE is still read), a label, `new.target` /
 * `import.meta`. Every other Identifier is a binding or a reference (an import / export specifier's names included —
 * fail closed).
 */
const jsNameEdge = (parent, key) => {
  switch (parent.type) {
    case "MemberExpression": return key === "property" && !parent.computed;
    case "Property": case "MethodDefinition": case "PropertyDefinition": return key === "key" && !parent.computed;
    case "LabeledStatement": case "BreakStatement": case "ContinueStatement": return key === "label";
    case "MetaProperty": return true;
    default: return false;
  }
};

/**
 * s492-fix-s66-grants-r8 (serverFreshCallees): one emitted JS artifact read AS JS — null when acorn cannot parse it, else
 * `{ ids, stubs, paths }`: `ids` every identifier in a code position (jsNameEdge) → its count; `stubs` each `async`
 * function named `_scrml_fetch_N_k` → `{ stub, n, route }`, `route` the string-literal first argument of the first
 * `_scrml_fetch_with_csrf_retry(…)` call (in source order) of its own body — nested functions are not its body — or
 * null; `paths` the string value of every non-computed `path:` property. Linear (one iterative walk).
 */
function jsCodeReading(code) {
  const { ast } = parseEmittedJs(code);
  if (!ast) return null;
  const ids = new Map();
  const stubs = [];
  const paths = [];
  // r11: per fetch-stub-shaped identifier (`_scrml_fetch_N_k`), how each of its occurrences stands: `top` the id of a
  // FunctionDeclaration (its one binding — impl#1 emits the stub inside the artifact's wrapper function), `call` the
  // callee of a non-optional CallExpression, `other` anything else — another binding (a variable, a parameter, a class, a
  // second function), a member / computed / optional / sequence callee, `new`, a value; and `spelled`: the name spelled
  // as a string or a property / member name (a reference scope analysis cannot resolve)
  const stubUse = new Map();
  const names = new Set(); // r11: every property / member / key / label name (jsNameEdge)
  const STUB_NAME = /^_scrml_fetch_[A-Za-z_$][\w$]*?_\d+$/;
  const use = (nm) => { if (!stubUse.has(nm)) stubUse.set(nm, { top: 0, call: 0, other: 0, spelled: 0 }); return stubUse.get(nm); };
  const isFn = (n) => n.type === "FunctionDeclaration" || n.type === "FunctionExpression" || n.type === "ArrowFunctionExpression";
  // [node, owning function (the nearest enclosing one), parent, edge key]
  const stack = [[ast, null, null, null]];
  const firstFetch = new Map(); // a stub's function node → the first `_scrml_fetch_with_csrf_retry` call in its own body
  while (stack.length) {
    const [n, fn, parent, key] = stack.pop();
    if (n.type === "Identifier" && !(parent && jsNameEdge(parent, key))) ids.set(n.name, (ids.get(n.name) ?? 0) + 1);
    if (n.type === "Identifier" && parent && jsNameEdge(parent, key)) names.add(n.name);
    if (n.type === "Identifier" && STUB_NAME.test(n.name)) {
      const u = use(n.name);
      if (parent && jsNameEdge(parent, key)) u.spelled++;
      else if (parent && key === "id" && parent.type === "FunctionDeclaration") u.top++;
      else if (parent && parent.type === "CallExpression" && key === "callee" && !parent.optional) u.call++;
      else u.other++;
    }
    if (n.type === "Literal" && typeof n.value === "string" && STUB_NAME.test(n.value)) use(n.value).spelled++;
    if (n.type === "TemplateElement") for (const m of String(n.value?.cooked ?? n.value?.raw ?? "").matchAll(/_scrml_fetch_[A-Za-z_$][\w$]*?_\d+/g)) use(m[0]).spelled++;
    if (n.type === "Property" && !n.computed && !n.method && ((n.key.type === "Identifier" && n.key.name === "path") || (n.key.type === "Literal" && n.key.value === "path")) && n.value.type === "Literal" && typeof n.value.value === "string") paths.push(n.value.value);
    if (n.type === "CallExpression" && fn && firstFetch.has(fn) && n.callee.type === "Identifier" && n.callee.name === "_scrml_fetch_with_csrf_retry") {
      const prev = firstFetch.get(fn);
      if (prev === null || n.start < prev.start) firstFetch.set(fn, n);
    }
    let own = fn;
    if (isFn(n)) {
      own = n;
      const m = n.async && n.id ? n.id.name.match(/^_scrml_fetch_([A-Za-z_$][\w$]*?)_(\d+)$/) : null;
      if (m) { stubs.push({ stub: m[0], n: m[1], node: n }); firstFetch.set(n, null); }
    }
    for (const k of Object.keys(n)) {
      if (JS_SKIP_KEYS.has(k)) continue;
      const v = n[k];
      if (Array.isArray(v)) { for (const x of v) if (x && typeof x.type === "string") stack.push([x, own, n, k]); } else if (v && typeof v.type === "string") stack.push([v, own, n, k]);
    }
  }
  const routeOf = (node) => {
    const call = firstFetch.get(node);
    const a0 = call?.arguments?.[0];
    return a0 && a0.type === "Literal" && typeof a0.value === "string" ? a0.value : null;
  };
  return { ids, stubs: stubs.map((s) => ({ stub: s.stub, n: s.n, route: routeOf(s.node) })), paths, stubUse, names };
}

/**
 * r8 (serverFreshCallees (j3), the r7 review's LOW-2): a mask of the offsets of a source text that are NOT code — a
 * comment (`//` to the end of its line, `/* … *\/`, `<!-- … -->`; an unclosed one to the end of the text), or a string
 * or template literal (quotes included); a template's `${ … }` IS code (nested templates and strings inside it read the
 * same way, braces counted). One forward pass with a stack — linear — so an opener inside a string (`"http://x" /*`) is
 * string, and a comment opener after it is a comment. Exactly:
 *   - `"…"` and `'…'` end at their unescaped quote or at the end of the line (a string cannot cross a line); a `'`
 *     opens a string only where no identifier character stands right before it (prose `don't`, `it's` opens none);
 *   - a backtick opens a template that may cross lines; an unclosed one runs to the end of the text;
 *   - `//` opens a comment except right after a `:` (a URL `https://…` in markup prose is no comment);
 *   - a regex literal is not recognized (its text is read as code).
 * A source text mixes markup prose and code; this pass does not know which is which, so it reads prose's quotes as
 * literals too. Its misreads: a quote in prose (`<p>"</p>`, `<p>'x</p>`) marks the rest of ITS LINE as string; an
 * unclosed backtick in prose marks the rest of the text; a regex's `"` / `'` / backtick / `//` / `/*` is read as an
 * opener. Each misread is SAFE only because of how (j3) reads the mask (r9): a hidden region is no code to it, and a
 * mention of `N` there REFUSES `N` — so a misread that hides code (the r8 review's c5: a regex's `"` hiding a component's
 * `props={ load: fn }` and its `<Btn load=…/>`) can only refuse, never admit; a run the pass cannot close (an unclosed
 * backtick, `/*`, `<!--`, a quote to its line's end) is such a region. A misread the other way (literal text read as
 * code) counts a call-shaped mention or refuses — the (j4) cross-check.
 */
function sourceNonCodeMask(s) {
  const mask = new Uint8Array(s.length + 1);
  const frames = []; // open `${` interpolations: the brace depth inside each
  let inTpl = false;
  let i = 0;
  const lineEnd = (j) => { const e = s.indexOf("\n", j); return e === -1 ? s.length : e; };
  while (i < s.length) {
    const ch = s[i];
    if (inTpl) {
      if (ch === "\\") { mask.fill(1, i, Math.min(i + 2, s.length)); i += 2; continue; }
      if (ch === "`") { mask[i] = 1; inTpl = false; i++; continue; }
      if (ch === "$" && s[i + 1] === "{") { frames.push(0); inTpl = false; i += 2; continue; }
      mask[i] = 1; i++; continue;
    }
    // code
    if (ch === "`") { mask[i] = 1; inTpl = true; i++; continue; }
    if (ch === '"' || (ch === "'" && !(i > 0 && /[\w$]/.test(s[i - 1])))) {
      const e = lineEnd(i);
      let j = i + 1;
      while (j < e && s[j] !== ch) j += s[j] === "\\" ? 2 : 1;
      const end = Math.min(j < e ? j + 1 : e, s.length);
      mask.fill(1, i, end);
      i = end;
      continue;
    }
    let end = -1;
    if (ch === "/" && s[i + 1] === "/" && s[i - 1] !== ":") end = lineEnd(i);
    // (an unclosed `/*` / `<!--` runs to the end: a mention of `N` after it refuses — §38x (39) pins both, mutants A4 / O6)
    else if (ch === "/" && s[i + 1] === "*") { end = s.indexOf("*/", i + 2); end = end === -1 ? s.length : end + 2; }
    else if (ch === "<" && s.startsWith("<!--", i)) { end = s.indexOf("-->", i + 4); end = end === -1 ? s.length : end + 3; }
    if (end !== -1) { mask.fill(1, i, end); i = end; continue; }
    if (frames.length) {
      if (ch === "{") frames[frames.length - 1]++;
      else if (ch === "}") {
        if (frames[frames.length - 1] === 0) { frames.pop(); inTpl = true; i++; continue; }
        frames[frames.length - 1]--;
      }
    }
    i++;
  }
  return mask;
}

/**
 * The SOURCE-TEXT reading of a possible in-place mutation (r4–r10): the first offset of a text superset of in-place
 * writes and calls (INPLACE_*), or -1. s492-fix-s66-grants-r11 (ruling:user-voice-scrml.md-S492-2447-read-compiled-js):
 * this reading only ADDS refusals — tapeGrantsFor reads it first, then cellReachSiteJs over the compiled program, and
 * admits only where neither finds a site. Its known misreads (a parenthesized target, a comment between tokens, the r10
 * review's p1–p8 / c1–c15) therefore no longer admit: the compiled JS reads each exactly.
 */
export function inPlaceMutationSite(src, exempt) {
  const s = String(src ?? "");
  let first = -1;
  const take = (at) => { if (first < 0 || at < first) first = at; };
  // r10 (HIGH-1): an identifier spelled with a non-ASCII character or a `\u` escape is unread by the ASCII scans below
  // (`t.éx = …`, `t.texta = …`, `t.ñ++`) — the text may hold a write they cannot see: a possible site (fail closed)
  const spelled = unreadIdSpelling(s);
  if (spelled) take(spelled.at);
  for (const m of s.matchAll(INPLACE_WRITE)) { take(m.index); break; }
  // member-path steps, as a prefix count: does the text between two offsets hold one? (O(1) per question)
  const steps = new Int32Array(s.length + 1);
  for (const m of s.matchAll(INPLACE_MEMBER_STEP)) steps[m.index + 1]++;
  const solid = new Int32Array(s.length + 1); // non-blank characters, as a prefix count
  const last = new Int32Array(s.length + 1); // last[i]: the offset of the last non-blank character before i, or -1
  last[0] = -1;
  for (let i = 0; i < s.length; i++) {
    steps[i + 1] += steps[i];
    const blank = /\s/.test(s[i]);
    solid[i + 1] = solid[i] + (blank ? 0 : 1);
    last[i + 1] = blank ? last[i] : i;
  }
  // does a value end right before offset i (blanks allowed: `a [0] = v` is an index write) — a name that is not
  // one of INPLACE_NOT_VALUE, a `)`, a `]`?
  const valueBefore = (i) => {
    const p = last[i];
    if (p < 0 || !/[\w$)\]]/.test(s[p])) return false;
    if (!/[\w$]/.test(s[p])) return true;
    let q = p;
    while (q > 0 && /[\w$]/.test(s[q - 1])) q--;
    return !INPLACE_NOT_VALUE_WORD.test(s.slice(q, p + 1));
  };
  const holdsPath = (from, to) => to > from && steps[to] - steps[from] > 0; // a step STARTING in [from, to)
  const at = (re, i) => { re.lastIndex = i; return re.test(s); };
  // one forward pass, a stack per bracket kind. At a closing bracket followed by an assignment / `++` / `--`:
  //   `]` whose `[` follows a value (a name, `)`, `]`) and holds something — an index write `a[i] = v`,
  //       `a[b[c]] += v` (an empty `[]` is a type, `T[] = …`);
  //   `]` / `}` whose bracket opens a type or a destructuring (`[string:int] = …`, `[a, b] = …`,
  //       `({ a } = o)`) — a write into a field / position only when its text holds a member path
  //       (`[t.done] = …`, `({ a: t.text } = …)`, `[a[0]] = …`);
  //   an unmatched `]` (the text does not say what it closes).
  // At a `]` followed by `(`: a computed call on a value (`t.tags["push"](…)`, `a[k]?.(…)`).
  const sq = [];
  const cu = [];
  for (let i = 0; i < s.length && (first < 0 || i < first); i++) {
    const c = s[i];
    if (c === "[") { sq.push(i); continue; }
    if (c === "{") { cu.push(i); continue; }
    if (c !== "]" && c !== "}") continue;
    const open = (c === "]" ? sq : cu).pop();
    const assign = at(INPLACE_ASSIGN_AFTER, i + 1);
    if (c === "}") {
      if (assign && open !== undefined && holdsPath(open + 1, i)) take(i);
      continue;
    }
    if (open === undefined) { if (assign) take(i); continue; }
    const filled = solid[i] - solid[open + 1] > 0;
    if (assign && filled && (valueBefore(open) || holdsPath(open + 1, i))) take(i);
    // a computed call on a value (`a[k](…)`, `a ["push"](…)`) — a superset: prose such as `see [docs](url)` reads as one
    else if (filled && at(INPLACE_CALL_AFTER, i + 1) && valueBefore(open)) take(i);
  }
  // a `for` head whose binder is a member path: `for (t.f of …)` writes the field each iteration
  for (const m of s.matchAll(INPLACE_FOR_HEAD)) {
    if (holdsPath(m.index + m[0].indexOf("(") + 1, m.index + m[0].length - 2)) { take(m.index); break; }
  }
  // s490-fix-s66-grants-r5 F1 (r4 review v1–v3, mutant O7): ANY call is a possible in-place write of what it is handed — a
  // method's NAME (`map`, `join` — PURE_METHODS) and a receiver's NAME (`Math`, `console`, `JSON`, `Number`, `String`) say
  // nothing about the function a program bound to it (`const Math = Object; Math.assign(p, …)`, `const A = Object.assign;
  // A(p, …)`, `{ map: (a) => a.push(1) }.map(xs)`). Only a `?{}` query's terminal (`}.all()` — impl#1 syntax, no JS
  // binding) is no call of program code.
  for (const m of s.matchAll(INPLACE_CALL)) {
    if (m[1] === "}" && QUERY_TERMINALS.has(m[2])) continue;
    take(m.index);
    break;
  }
  for (const m of s.matchAll(INPLACE_BARE_CALL)) {
    const nm = m[1];
    if (nm !== undefined) {
      if (INPLACE_CALL_NOT_CALLEE.has(nm)) continue;
      // s492-fix-s66-grants-r6: a call of a function impl#1 places on the server (serverFreshCallees — every source
      // occurrence of the name is its one declaration or a call it compiles to the fetch stub) — its arguments cross the
      // wire as serialized copies (ruling:user-voice-scrml.md-S492-server-call-result-fresh)
      if (exempt instanceof Set && exempt.has(nm)) continue;
      // a declaration's name: `function f(` / `fn f(`
      if (/(?:^|[^\w$])(?:function|fn)\s*\*?\s*$/.test(s.slice(Math.max(0, m.index - 12), m.index))) continue;
    }
    take(m.index);
    break;
  }
  return first;
}

// ---------------------------------------------------------------------------
// s492-fix-s66-grants-r11: in-place writes read from impl#1's COMPILED JS (cellReachSiteJs)
// ---------------------------------------------------------------------------

/**
 * s492-fix-s66-grants-r11 (ruling:user-voice-scrml.md-S492-2447-read-compiled-js — "#2447 r11 re-scopes the in-place-write
 * and server-call readers of `scrml fix --s66` grant inference to an acorn reading of impl#1's emitted JS; an unmappable
 * write/call refuses; text scans may only ADD refusals, never admit"). r4–r10 read in-place writes from the SOURCE TEXT
 * (inPlaceMutationSite), and every round's review found a spelling the text reading misjudged (`(t.text) = "z"`,
 * `t./**\/text = "z"`, `t.éx = "z"`). This reader never looks at the source: it reads the program impl#1 COMPILED — every
 * client-side JS artifact (client, library, tool, test, worker bundles, every per-route chunk's `payloadJs`) and every
 * host module of the import closure — parsed by acorn (parentheses, comments and escapes are gone: `(t.text) = "z"`,
 * `t./**\/text = "z"` and `t.text = "z"` are one AssignmentExpression), and answers ONE question: may any in-place site
 * of that program reach a CELL VALUE (a tape, one of its elements, anything reachable from one)? Returns null (no site
 * can) or the first site that may — `{ label, at, why }` (artifact label, offset in its code, what it is).
 *
 * IN-PLACE SITES (each refuses when its target may reach a cell value): an assignment (`=`, every compound and logical
 * `op=`) / `++` / `--` / `delete` whose target is a member (`o.p`, `o[k]`, `o?.p` …) or a destructuring pattern holding
 * one; a `for (… in / of …)` whose left is one; a METHOD CALL `o.m(…)` / `o[k](…)` / `o?.m(…)` (the method may write its
 * receiver — `push`, `sort`, a program method); any call that hands a possibly-cell value to HOST code or to a runtime
 * function the reader does not model (it may write what it is handed: `Object.assign(t, …)`, `Reflect.set(t, …)`,
 * `new Proxy(t, …)`); a runtime function the reader does not model at all (it may write a cell's value itself). A call of
 * PROGRAM code is not itself a site: the callee's body is in the program read, and its own sites are judged with what the
 * call hands it (below). s492-fix-s66-grants-r12 (#2447 r11 review HIGH-1): a call counts as one of program code ONLY
 * when its callee is PROVABLY a program function the flow created and nothing else may be in its class — a builtin read
 * off any receiver as a value (`[].push`, `w.call`, `{}.__defineGetter__`, `"".concat`), a host value, an inherited
 * builtin or a value nothing program-made reached makes it a call that may run a BUILTIN: it is widened (callee,
 * receiver, arguments, what they hold and the result become one class) and is a site when that class may reach a cell
 * value — a method call, a plain call, a tagged template (a member tag's `this` is its receiver) and a `new` alike. This
 * callee-provenance rule lists no builtin names; see the fixed point at the end for where a builtin can come from.
 *
 * WHICH VALUES MAY REACH A CELL VALUE — a whole-program, flow-insensitive value-flow analysis over the acorn trees
 * (Steensgaard-style unification; linear up to the inverse Ackermann factor). Every value a program holds belongs to a
 * CLASS (union-find); an assignment, an argument passed, a value returned, a property stored or read, an element spread,
 * a destructured binder all UNIFY the two sides' classes (field-insensitive: an object and everything stored in it are one
 * class — `o.p = t` makes `o` reach `t`, and `o.x.y = 1` is then judged against `t`). Each class carries: `cell` (may
 * reach a cell value), `host` (may hold a host object — the DOM, an event, a host function: the host may call a program
 * function it holds with anything it holds, so a host class's call signature is itself), `lam` (the call signature of
 * the program functions in it: params / return / `this` — a call through a value unifies the arguments with the params
 * and the result with the return; Steensgaard's lambda type), `res` (a promise's resolution). Identifiers are resolved
 * by exact JS scoping (var / let / const / function — with Annex B's var alias of a block function — / class / param /
 * catch / import / `arguments`, a named function expression's own name); top-level script declarations form one global
 * scope shared by every script artifact. Where cell values come from: impl#1's runtime (`_scrml_reactive_get`, the
 * `<each>` callbacks' element parameters, `_scrml_resolve_item`, …) and a value handed to a cell (`_scrml_reactive_set`
 * — that value and everything unified with it then reach a cell: a written value another holder keeps is caught
 * here, not by a separate "shareable" reading). impl#1's runtime is NOT in the program read (compileJsArtifacts: it is
 * a fixed text); each runtime function the compiled program calls is read through CR_RUNTIME, a hand model per function
 * (what it returns, which argument becomes a cell value, which is DOM it may write, which callback it calls with what),
 * and a runtime function or value without a model REFUSES. Host code is read as the host: a host function may connect
 * (and write) anything it is handed with anything reachable from its receiver and the global object, except the closed
 * CR_HOST_READ list of builtins that only read their arguments (`String`, `JSON.stringify`, `Math.*` …).
 *
 * THE SERVER-CALL EXEMPTION (ruling:user-voice-scrml.md-S492-server-call-result-fresh): a call whose callee is an
 * Identifier that RESOLVES (scope analysis) to a stub binding in `exemptStubs` (serverFreshCallees' admitted names) is a
 * fetch over the wire: its arguments are still unified with the stub's parameters (the stub's own body is read), but
 * its result is a FRESH promise whose resolution nothing else holds — the ruled exemption, applied to exactly the
 * CallExpressions that resolve to the stub. A member call, `N?.()`, `N.call(…)`, `(0, N)(…)`, any other reference is a
 * plain value flow (its result unified with the stub's return — not fresh).
 *
 * FAIL CLOSED: an artifact acorn cannot parse; an ESTree node kind the reader does not model; a `with`, a reference to
 * `eval` / `Function` (direct or not), a dynamic `import()` of a built specifier; a runtime name without a model; a
 * computed member read with a key built at run time on a host object (impl#1's runtime keeps cell values on DOM nodes
 * under `_scrml_*` keys — a literal `_scrml_*` / `__scrml*` key reads as a cell value); a stack overflow in the walk.
 * SERVER artifacts (`serverJs`) must parse but are not in the value flow: they run in the server process, and the only
 * channel between them and a client cell is the wire (serialized copies, §12).
 *
 * WHAT STILL RESTS ON IMPL#1 (honest scope): (1) the runtime models (CR_RUNTIME) — each is read from
 * compiler/src/runtime-template.js (impl#1 is frozen; a §38x pin fails if a modelled function leaves the template); (2)
 * that the emitted JS is the program that runs (the compile is impl#1's own, zero errors — tapeProgramRefusal); (3) that
 * no builtin the program's values reach is rebound (hostRebindSiteJs over the same artifacts, prototypeTouchSite over
 * the text). It does NOT rest on any text reading of the source. s492-fix-s66-grants-r13: (4) the host allow-list
 * CR_HOST_RESULT_SAFE, by method name (the host's objects are one class: a host call whose result is used is admitted
 * only for a name checked to hand back no prototype, accessor or constructor).
 */
const CR_GLOBAL_NAMES = new Set(["_scrml_g", "globalThis", "window", "self"]);
/**
 * Host builtins (by static path from the global object) that only READ their arguments — they mutate none, keep none,
 * and return a primitive (`n`) or a fresh value holding none of them (`f`). A coercion may call a program method of an
 * argument (`toString`, `toJSON`) — with `this` the argument itself, which a method's `this` already is in the flow.
 */
const CR_HOST_READ = new Map([
  ...["String", "Number", "Boolean", "parseInt", "parseFloat", "isNaN", "isFinite", "encodeURIComponent", "decodeURIComponent",
    "encodeURI", "decodeURI", "JSON.stringify", "Array.isArray", "Number.isInteger", "Number.isFinite", "Number.isNaN",
    "Number.isSafeInteger", "Number.parseInt", "Number.parseFloat", "Object.is", "Date.now", "performance.now",
    "console.log", "console.warn", "console.error", "console.info", "console.debug",
    "Math.abs", "Math.max", "Math.min", "Math.floor", "Math.ceil", "Math.round", "Math.trunc", "Math.sign", "Math.sqrt",
    "Math.pow", "Math.random", "Math.log", "Math.exp", "Math.hypot", "Math.cbrt", "Math.log10", "Math.log2"].map((p) => [p, "n"]),
  ["JSON.parse", "f"], ["Object.keys", "f"],
]);
/**
 * impl#1's runtime functions the compiled program calls, each read from compiler/src/runtime-template.js. A model is
 * `args>ret`: one code per argument position (the last repeats for the rest) — `r` read only (neither written nor kept
 * where the program can reach it again, other than a cell read already in the flow), `c` becomes (part of) a cell
 * value, `h` a host object (DOM) the function may write or keep, `f<P><R>` a callback it calls with parameters P and
 * whose return goes to R (`c` cell values, `h` host objects, `n` nothing); `ret`: `n` nothing / a primitive, `c` a cell
 * value, `h` a host object, `d` a fresh value (a disposer), `0`…`9` that argument (unified), `p0` a fresh promise whose
 * resolution is argument 0's resolution.
 */
const CR_RUNTIME = new Map(Object.entries({
  _scrml_reactive_get: "r>c", // the cell's value
  _scrml_reactive_set: "r c>1", // the value becomes the cell's
  _scrml_init_set: "r fnc>n", // the initializer, called by reset: its return becomes the cell's value
  _scrml_deep_reactive: "r>0", // a Proxy over the value (created, not written: runtime-template.js _scrml_deep_reactive)
  _scrml_find_each_anchor: "h r>h",
  _scrml_each_clear: "h>n",
  _scrml_reconcile_list: "h c fcc fch>n", // items read (kept in the container's _scrml_item_by_key map); key / create callbacks get elements
  _scrml_resolve_item: "h r>c", // an element of the list (container._scrml_item_by_key)
  _scrml_effect: "fnn r>d",
  _scrml_effect_static: "fnn r>d",
  _scrml_mount_track: "fnn>0",
  _scrml_region_track: "h fnn>1",
  _scrml_register_rehydrator: "fhn>n",
  _scrml_bind_rewire: "h>n",
  _scrml_build_admit: "r>n",
  _scrml_build_owns: "h r>n",
  _scrml_render_value: "h r>n", // a Node value is inserted into `el` — a Node in a cell value is already a host value in the flow
  _scrml_server_attempt: "r>p0", // the call's resolution, or a fresh `Transport` envelope holding only primitives
  _scrml_error_boundary_log: "r r>n",
  _scrml_chunk_mount: "r>n", // `_SCRML_MOUNTS[id] = tag` (a `<program mcp>` chunk's mount table: strings)
  _scrml_prefetch_tier1: "r>n", // a `<link rel=prefetch>` for a chunk URL (a string)
  _scrml_structural_eq: "r>n", // §45 equality: walks both values, writes neither (its `seen` pairs are its own)
  _scrml_mount_wire: "h r fhn>n", // marks the mounted DOM range, calls `rewire(scopeNode)`
  _scrml_create_scope: ">h", // a scope id / record (holding DOM, never a cell value)
  _scrml_mount_template: "r r h>h", // clones a <template> before the marker: the mounted root node
  _scrml_unmount_scope: "h r>n",
  _scrml_find_if_marker: "r h>h",
  _scrml_arm_scope: "h fnn>d", // opens a scope on the mount, runs `wire()` in it; returns the teardown
  _scrml_each_append: "h h>n", // inserts a node at the mount (both DOM)
  _scrml_lift: "h>n", // an element, or a factory called with no argument returning one, appended to the lift target (DOM)
  _scrml_reactive_subscribe: "r fcn>d", // `fn(value)` on each write of the cell
  _scrml_derived_declare: "r fnc>n", // `fn()` computes the derived cell's value
  _scrml_derived_subscribe: "r>n", // two cell names
  _scrml_derived_get: "r>c", // the derived cell's value
  _scrml_register_cleanup: "fhn r>n", // `fn` runs on scope teardown, or as a `beforeunload` listener (an Event)
  _scrml_reset: "r>n", // re-initializes the cell from its initializer (a whole-value write)
}));
/** Runtime identifiers read as VALUES (not called): `h` the global object, `n` a primitive flag, `e` the `<each>` renderer registry, `m` the module registry. */
const CR_RUNTIME_VALUES = new Map(Object.entries({ _scrml_g: "h", _scrml_chunk_loading: "n", _scrml_each_renderers: "e", _scrml_modules: "m", _scrml_lift_target: "h" }));
const CR_SCRML_KEY = /^_+scrml/i;
/** A host's functions that run code from text (a string argument): read off a host object other than as the callee of a
 * call with a function literal first (a timer's), each refuses. */
const CR_CODE_KEYS = new Set(["eval", "Function", "execScript", "setTimeout", "setInterval", "setImmediate"]);
/** Keys whose value is an inherited builtin on every object: its constructor (through which `Function` is reached) and its prototype. */
const CR_INHERITED_KEYS = new Set(["constructor", "__proto__", "prototype"]);
/** The error tags impl#1's fetch-stub template writes on a rejection (`_scrml_server_attempt` reads each only as a primitive). */
const CR_ERROR_TAG_KEYS = new Set(["__scrml_status", "__scrml_unreachable", "__scrml_malformed"]);
/** A call signature's slots: the parameters at positions 0…CR_POS-1, one slot (CR_POS) for every later position, the
 * return value (CR_RET), `this` (CR_THIS). */
const CR_POS = 4, CR_RET = 5, CR_THIS = 6, CR_SIG = 7;
/** Function.prototype's own keys whose value is a builtin function (s492-fix-s66-grants-r12: read off a function where it
 * flows, it is not program code). */
const CR_FUNCTION_PROTO = new Set(["call", "apply", "bind", "toString", "arguments", "caller"]);
/** Object.prototype's methods — every object's, a plain program object's only builtins (a function's add Function.prototype's). */
const CR_OBJECT_PROTO = new Set(["constructor", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toLocaleString", "toString", "valueOf", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__"]);
/** s492-fix-s66-grants-r13 (the r12 review's HIGH-1): the Object.prototype methods whose effect and result are PROVEN
 * (ECMA-262 §20.1.3), so a method call of one on a plain program object is not widened: `valueOf` returns its receiver
 * (modelled: the result is the receiver); `hasOwnProperty` / `isPrototypeOf` / `propertyIsEnumerable` return a boolean,
 * `toString` a string, `toLocaleString` `this.toString()` (an own program method — read through like every method call —
 * or Object.prototype's string). None of them writes, keeps or hands on what it is given (a key's coercion calls a
 * program method with `this` the key, which a method's `this` already is in the flow). Every OTHER Object.prototype method
 * is widened like any builtin: `constructor` is a constructor (`Function` on a function), `__lookupGetter__` /
 * `__lookupSetter__` return an accessor (the `__proto__` ones read or change a prototype), `__defineGetter__` /
 * `__defineSetter__` install their argument (returning undefined: their install of a PROGRAM function is modelled
 * exactly; any other argument widens the call). */
const CR_OBJECT_PROTO_PROVEN = new Set(["valueOf", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toString", "toLocaleString"]);
/** s492-fix-s66-grants-r13: keys whose inherited value hands out a prototype's accessor (`__lookupGetter__("__proto__")`
 * is the getter that returns a prototype object; `__lookupSetter__("__proto__")` the setter that replaces one). Read as a
 * value, or called as a method, the value / result is marked `ctor`: calling it, a method call on it and a write into
 * it refuse, as for `constructor` / `__proto__` / `prototype` (CR_INHERITED_KEYS). */
const CR_EXPOSER_KEYS = new Set(["__lookupGetter__", "__lookupSetter__"]);
/**
 * s492-fix-s66-grants-r13: host functions whose RESULT may flow into the program (cellReachSiteJs: a call of host code
 * whose result is used is refused unless its name is here). Each name was checked against every host interface that
 * has a method of that name, Reflect's and Object's statics and Function.prototype: it returns a primitive, a fresh
 * object / promise / iterator / node, a DOM node or collection, or a value the program itself handed the host (an
 * argument, an element, a stored entry). NOT here, by that check: `get` (Reflect.get), `apply` / `call` / `bind` /
 * `construct` (they run any function), `getPrototypeOf`, `getOwnPropertyDescriptor(s)`, `create`, `values` / `entries`
 * on an unknown receiver — and every name not yet checked.
 */
const CR_HOST_RESULT_SAFE = new Set([
  // DOM: nodes, collections, strings, rectangles
  "getAttribute", "getAttributeNS", "hasAttribute", "createElement", "createElementNS", "createTextNode", "createComment",
  "createDocumentFragment", "querySelector", "querySelectorAll", "getElementById", "getElementsByClassName",
  "getElementsByTagName", "getElementsByName", "closest", "matches", "contains", "cloneNode", "appendChild", "insertBefore",
  "removeChild", "replaceChild", "getBoundingClientRect", "getClientRects", "hasChildNodes",
  "getComputedStyle", "getPropertyValue", "checkValidity", "reportValidity", "item", "namedItem",
  // fetch / Response / promises (a promise whose resolution is a host value or what a program callback returned)
  "fetch", "then", "catch", "finally", "json", "text", "arrayBuffer", "blob", "formData", "clone",
  // storage, crypto, strings, numbers
  "getItem", "key", "randomUUID", "getRandomValues", "match", "matchAll", "toFixed", "toPrecision", "toISOString",
  "toLocaleDateString", "toLocaleTimeString", "toLocaleString", "toString", "toUpperCase", "toLowerCase", "trim", "split",
  "replace", "replaceAll", "slice", "substring", "padStart", "padEnd", "startsWith", "endsWith", "includes", "indexOf",
  "lastIndexOf", "charAt", "charCodeAt", "codePointAt", "normalize", "repeat", "getTime", "valueOf", "has", "now",
  // Object.assign / freeze / defineProperty return their first argument (a value the program handed the host)
  "assign", "freeze", "isFrozen", "hasOwn", "is", "keys", "getOwnPropertyNames",
  // arrays the host made or holds: a fresh array of elements it holds, an element, a number, a string
  "map", "filter", "find", "findLast", "findIndex", "findLastIndex", "some", "every", "join", "concat", "at", "flat",
  "reduce", "reverse", "sort", "push", "pop", "shift", "unshift", "splice", "from", "of", "isArray",
  // Map / Set / URLSearchParams / Headers, read by key with no reflection (Map.get is excluded with Reflect.get)
  "forEach",
]);

export function cellReachSiteJs(js, hostFiles = [], exemptStubs = new Set()) {
  // ---- the store: union-find classes of values. Per class: `ct` the class of what its objects hold (their properties,
  // elements, entries — one class for all of them), `lam` the call signature of the program functions in it (CR_SIG
  // slots: the parameters by position — 0…3, then one slot for every later one — the return value, `this`), `res` a
  // promise's resolution; flags `cell` (its objects may be a cell value or part of one), `host` (may hold a host object
  // — a host class holds itself and calls with itself: its `ct` and every `lam` slot are the class), `np` (may hold an
  // object that is not a plain program object: an array, a promise, a regex, a host, runtime or cell object — one whose
  // builtin methods may keep or hand out what they are given), `fnv` (may hold a program function value) ----
  // s492-fix-s66-grants-r12: three more flags — `nfn` (may hold a callable that is NOT a program function the flow
  // created: a builtin read off a receiver, a primitive's method), `pu` (its objects' prototype may be any value: a
  // `__proto__` / `prototype` / run-time-keyed store into them, a `new` instance), `ck` (holds a value stored under a
  // key built at run time — a symbol-keyed protocol method such as an iterator among them)
  const parent = [], cell = [], host = [], np = [], fnv = [], ctor = [], nfn = [], pu = [], ck = [], ct = [], lam = [], res = [];
  const lams = [];
  const genObjs = []; // s492-fix-s66-grants-r13: each generator function's iterator object (its `throw(v)` hands `v` to the body's `catch`)
  const mk = (c = 0, h = 0, n = 0) => { const i = parent.length; parent.push(i); cell.push(c); host.push(h); np.push(n | h | c); fnv.push(0); ctor.push(0); nfn.push(0); pu.push(0); ck.push(0); ct.push(-1); lam.push(-1); res.push(-1); return i; };
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const work = [];
  const GLOBAL_ROOT = 0; // the first class made (GLOBAL) stays its class's root: union keeps the smaller index
  const cur = [0, 0]; // the artifact and offset being read (for the message when a cell value first reaches the host)
  let hostCellAt = null, rejectCellAt = null;
  let REJECT = -1; // (set below: every thrown value / rejection reason)
  const selfRefs = (x) => {
    // a host / cell class holds and calls with itself
    if (ct[x] < 0) ct[x] = x; else work.push(x, ct[x]);
    if (lam[x] < 0) { lams.push(new Array(CR_SIG).fill(x)); lam[x] = lams.length - 1; } else { for (const s of lams[lam[x]]) work.push(x, s); }
  };
  const drain = () => {
    while (work.length) {
      let y = find(work.pop()), x = find(work.pop());
      if (x === y) continue;
      if (y < x) { const t = x; x = y; y = t; }
      parent[y] = x;
      const selfBefore = host[x] || cell[x];
      cell[x] |= cell[y]; host[x] |= host[y]; np[x] |= np[y]; fnv[x] |= fnv[y]; ctor[x] |= ctor[y]; nfn[x] |= nfn[y]; pu[x] |= pu[y]; ck[x] |= ck[y];
      if (ct[y] >= 0) { if (ct[x] < 0) ct[x] = ct[y]; else work.push(ct[x], ct[y]); }
      if (lam[y] >= 0) {
        if (lam[x] < 0) lam[x] = lam[y];
        else if (lam[x] !== lam[y]) { const L = lams[lam[x]], M = lams[lam[y]]; for (let k = 0; k < CR_SIG; k++) work.push(L[k], M[k]); }
      }
      if (res[y] >= 0) { if (res[x] < 0) res[x] = res[y]; else work.push(res[x], res[y]); }
      if ((host[x] || cell[x]) && !selfBefore) selfRefs(x);
      if (x === GLOBAL_ROOT && cell[x] && hostCellAt === null) hostCellAt = cur.slice();
      if (rejectCellAt === null && cell[x] && REJECT >= 0 && find(REJECT) === x) rejectCellAt = cur.slice();
    }
  };
  const union = (a, b) => {
    if (a < 0) return b < 0 ? -1 : find(b);
    if (b < 0) return find(a);
    work.push(a, b);
    drain();
    return find(a);
  };
  const ctOf = (n) => { if (n < 0) return -1; const r = find(n); if (ct[r] < 0) ct[r] = mk(); return find(ct[find(n)]); };
  const lamOf = (n) => {
    const r = find(n);
    if (lam[r] < 0) { const L = []; for (let k = 0; k < CR_SIG; k++) L.push(mk()); lams.push(L); lam[find(n)] = lams.length - 1; }
    return lams[lam[find(n)]];
  };
  const resOf = (n) => { if (res[find(n)] < 0) { const x = mk(); res[find(n)] = x; } return find(res[find(n)]); };
  const hostNode = () => { const h = mk(0, 1); selfRefs(h); drain(); return h; };
  const fresh = (n = 0) => mk(0, 0, n);
  const GLOBAL = hostNode(); // index 0: GLOBAL_ROOT
  const CELLS = mk(1, 0); selfRefs(CELLS); drain();
  REJECT = fresh(1); // every thrown value / rejection reason
  nfn[REJECT] = 1; // s492-fix-s66-grants-r13: a caught value may be one a builtin or the host threw or rejected with
  // s492-fix-s66-grants-r13: and it may BE an object the host or a builtin holds — a host promise's rejection (`new
  // Promise((res, rej) => rej(h))`), an exception the host throws, a generator's `throw(h)` — which the flow cannot name:
  // a caught value holds itself (what is written into one is read back off it), and a cell value thrown, rejected or
  // written into a caught value refuses (rejectCellAt, judged at the end, as a cell value reaching the host's objects is)
  ct[REJECT] = REJECT;
  const MODULES = fresh(); // the program's own module registry / exports (a plain program object)
  const REG_EACH = fresh(1); // the runtime's `<each>` renderer registry: it calls what it holds with no argument
  lamOf(ctOf(REG_EACH));
  // a parameter position's slot; every slot from a position on (a spread / rest covers them all)
  const posSlot = (i) => Math.min(i, CR_POS);
  const slotsFrom = (i) => { const out = []; for (let k = posSlot(i); k <= CR_POS; k++) out.push(k); return out; };
  // hand argument values to a signature's parameters: `args` [{ v, spread }] from position `shift` of the call's list
  const passArgs = (L, args, shift = 0) => {
    let loose = false; // after a spread, positions are unknown
    args.forEach((a, i) => {
      const at = i - shift;
      if (at < 0) return;
      if (a.spread) loose = true;
      for (const k of loose ? slotsFrom(at) : [posSlot(at)]) union(L[k], a.v);
    });
  };

  // ---- parse every artifact ----
  const progs = [];
  for (const a of js ?? []) {
    if (typeof a?.code !== "string") continue;
    const { ast, error } = parseEmittedJs(a.code);
    if (!ast) return { label: a.label, at: typeof error?.pos === "number" ? error.pos : 0, why: "JS the tool cannot parse (its in-place writes are unread)" };
    if (a.key === "serverJs") continue; // the server process: it reaches a client cell only through the wire (serialized copies)
    progs.push({ label: a.label, code: a.code, ast, module: ast.sourceType === "module" });
  }
  for (const h of hostFiles ?? []) {
    const code = String(h.code ?? "");
    const { ast, error } = parseEmittedJs(code);
    if (!ast) return { label: h.label, at: typeof error?.pos === "number" ? error.pos : 0, why: "a host module the tool cannot parse (its in-place writes are unread)" };
    progs.push({ label: h.label, code, ast, module: true });
  }

  let hit = null; // the earliest refusal: { pi, at, why }
  const refuse = (pi, at, why) => { if (!hit || pi < hit.pi || (pi === hit.pi && at < hit.at)) hit = { pi, at, why }; };
  // deferred sites, judged once the flow is complete: [pi, at, class, why, mode, other] — mode 0: refuse when the class
  // may be (part of) a cell value; 1: when it may hold a host object; 2: when it may be a cell value AND `other` (a
  // callee) may hold host code
  const sites = [];
  // s492-fix-s66-grants-r12 — deferred to the fixed point (each decided by flags that later unions may still set):
  // `invokes` every call whose callee may not be program code the flow created ({ pi, at, kind, o, key, cv, args, r,
  // discarded }: kind "method" `o.m(…)` / a member-tagged template, "call" `f(…)` / a tagged template, "new", "prim" a
  // method of a primitive); `reads` every member read whose value flows ([receiver, key, value class]) — a builtin when
  // the receiver is not a plain program object or the key names an inherited one; `iters` every value iterated (for-of,
  // a spread, an array pattern, `yield*`) — the iteration protocol may call a program method it holds
  const invokes = [];
  const reads = [];
  const iters = [];

  // ---- pass 1: scopes, bindings, functions (iterative: a deep program does not overflow here) ----
  const scopeOf = new Map(); // scope-creating node → { parent, fn, names: Map name → binding class }
  const fnInfo = new Map(); // function node → { L, R, T, FV, arrow }
  const argumentsOf = new Map(); // an `arguments` binding → its function's info (its contents are every argument)
  const stubFV = new Map(); // an exempt stub's name → its FunctionDeclaration's info (null when declared twice)
  const sharedGlobal = new Map(); // the top-level declarations of every SCRIPT artifact: one global scope
  const childrenOf = (n) => {
    const out = [];
    for (const k of Object.keys(n)) {
      if (JS_SKIP_KEYS.has(k)) continue;
      const v = n[k];
      if (Array.isArray(v)) { for (const x of v) if (x && typeof x.type === "string") out.push(x); } else if (v && typeof v.type === "string") out.push(v);
    }
    return out;
  };
  const mkFn = (n) => {
    const L = [];
    for (let k = 0; k <= CR_POS; k++) L.push(mk());
    const R = mk(), T = mk(), FV = mk();
    fnv[FV] = 1;
    // an async function's call is a promise resolving to its return value; a generator's, an iterator holding its yields,
    // its return value and the values sent into it
    let Rl = R;
    if (n.async && !n.generator) { Rl = fresh(1); res[Rl] = R; }
    else if (n.generator) { Rl = fresh(1); ct[Rl] = R; if (n.async) res[Rl] = R; genObjs.push(Rl); }
    // an arrow's `this` is its enclosing function's (T, unified in pass 2): the `this` a call hands it goes nowhere
    const arrow = n.type === "ArrowFunctionExpression";
    L.push(Rl, arrow ? mk() : T);
    lams.push(L); lam[FV] = lams.length - 1;
    const info = { L, R, T, FV, arrow };
    fnInfo.set(n, info);
    return info;
  };
  for (let pi = 0; pi < progs.length; pi++) {
    const p = progs[pi];
    const top = { parent: null, fn: true, names: p.module ? new Map() : sharedGlobal };
    const declare = (sc, name, node = -1) => {
      if (sc.names.has(name)) { if (node >= 0) union(sc.names.get(name), node); return sc.names.get(name); }
      sc.names.set(name, node >= 0 ? node : mk());
      return sc.names.get(name);
    };
    const fnScope = (sc) => { let s = sc; while (s && !s.fn) s = s.parent; return s; };
    const declarePattern = (pt, sc) => {
      if (!pt) return;
      switch (pt.type) {
        case "Identifier": declare(sc, pt.name); return;
        case "ObjectPattern": for (const q of pt.properties) declarePattern(q.type === "RestElement" ? q.argument : q.value, sc); return;
        case "ArrayPattern": for (const q of pt.elements) declarePattern(q, sc); return;
        case "AssignmentPattern": declarePattern(pt.left, sc); return;
        case "RestElement": declarePattern(pt.argument, sc); return;
        default: return;
      }
    };
    const stack = [[p.ast, null]];
    while (stack.length) {
      const [n, outer] = stack.pop();
      let sc = outer;
      switch (n.type) {
        case "Program": sc = top; scopeOf.set(n, sc); break;
        case "FunctionDeclaration": case "FunctionExpression": case "ArrowFunctionExpression": {
          const info = mkFn(n);
          if (n.type === "FunctionDeclaration" && n.id) {
            declare(outer, n.id.name, info.FV);
            // Annex B: a block-level function declaration is also a `var` of the enclosing function
            const fs = fnScope(outer);
            if (fs !== outer) declare(fs, n.id.name, info.FV);
            if (exemptStubs.has(n.id.name)) stubFV.set(n.id.name, stubFV.has(n.id.name) ? null : info);
          }
          sc = { parent: outer, fn: true, names: new Map() }; scopeOf.set(n, sc);
          if (n.type === "FunctionExpression" && n.id) declare(sc, n.id.name, info.FV);
          if (n.type !== "ArrowFunctionExpression") { const A = fresh(); pu[A] = 1; argumentsOf.set(A, info); declare(sc, "arguments", A); }
          // a plain parameter is its position's slot; a pattern's / rest's binders are unified with its parts in pass 2
          n.params.forEach((q, i) => { if (q.type === "Identifier") declare(sc, q.name, info.L[posSlot(i)]); else declarePattern(q, sc); });
          break;
        }
        case "ClassDeclaration": if (n.id) declare(outer, n.id.name); sc = { parent: outer, fn: false, names: new Map() }; scopeOf.set(n, sc); break;
        case "ClassExpression": sc = { parent: outer, fn: false, names: new Map() }; scopeOf.set(n, sc); if (n.id) declare(sc, n.id.name); break;
        case "StaticBlock": sc = { parent: outer, fn: true, names: new Map() }; scopeOf.set(n, sc); break;
        case "CatchClause": sc = { parent: outer, fn: false, names: new Map() }; scopeOf.set(n, sc); declarePattern(n.param, sc); break;
        case "BlockStatement": case "ForStatement": case "ForInStatement": case "ForOfStatement": case "SwitchStatement":
          sc = { parent: outer, fn: false, names: new Map() }; scopeOf.set(n, sc); break;
        case "VariableDeclaration": for (const d of n.declarations) declarePattern(d.id, n.kind === "var" ? fnScope(outer) : outer); break;
        case "ImportDeclaration": for (const s of n.specifiers) if (s.local) declare(fnScope(outer), s.local.name); break;
        default: break;
      }
      for (const c of childrenOf(n)) stack.push([c, sc]);
    }
  }

  // ---- pass 2: the value flow (recursive over each tree; a stack overflow refuses) ----
  const argsUnified = new Set();
  for (let pi = 0; pi < progs.length && !hit; pi++) {
    const p = progs[pi];
    const inScope = new Map(); // name → stack of binding classes (entered / left with each scope: an O(1) lookup)
    const enter = (sc) => { for (const [nm, b] of sc.names) { let s = inScope.get(nm); if (!s) inScope.set(nm, (s = [])); s.push(b); } };
    const leave = (sc) => { for (const nm of sc.names.keys()) inScope.get(nm).pop(); };
    const lookup = (name) => { const s = inScope.get(name); if (s && s.length) return s[s.length - 1]; if (!p.module && sharedGlobal.has(name)) return sharedGlobal.get(name); return undefined; };
    const fnStack = []; // the enclosing function contexts ({ T, R, arrow }), innermost last
    const thisNode = () => {
      for (let i = fnStack.length - 1; i >= 0; i--) if (!fnStack[i].arrow) return fnStack[i].T;
      return p.module ? -1 : GLOBAL; // a script's top level: the global object; a module's: undefined
    };
    const site = (node, cls, why, mode = 0, other = -1) => { if (cls >= 0) sites.push([pi, node.start, cls, why, mode, other]); };
    const unwrap = (e) => (e && e.type === "ChainExpression" ? e.expression : e);
    const plainKey = (k) => k && k.type === "Literal" && (typeof k.value === "string" || typeof k.value === "number");
    const keyOf = (m) => (m.computed ? (plainKey(m.property) ? String(m.property.value) : null) : m.property.name);
    const scrmlKey = (m) => { const k = keyOf(m); return k !== null && CR_SCRML_KEY.test(k); };
    // a `_scrml_*` / `__scrml*` key impl#1's runtime may read a value off and hand out as a cell value — every one but the
    // stub template's error tags, which `_scrml_server_attempt` reads only as a number / string / boolean
    const cellKey = (m) => scrmlKey(m) && !CR_ERROR_TAG_KEYS.has(keyOf(m));
    // a static path from the global object (`_scrml_g.JSON.stringify`, `Math.max`, `window.String`, `String`): its dotted
    // name, or null (a declared root, a computed step with a built key, a runtime root)
    const hostPath = (e) => {
      const steps = [];
      let x = unwrap(e);
      while (x && x.type === "MemberExpression") {
        if (x.computed && !(plainKey(x.property) && typeof x.property.value === "string")) return null;
        steps.unshift(x.computed ? x.property.value : x.property.name);
        x = unwrap(x.object);
      }
      if (!x || x.type !== "Identifier" || lookup(x.name) !== undefined) return null;
      if (CR_GLOBAL_NAMES.has(x.name)) return steps.join(".");
      if (RUNTIME_NAME.test(x.name)) return null;
      return [x.name, ...steps].join(".");
    };
    const identValue = (n) => {
      const b = lookup(n.name);
      if (b !== undefined) {
        // `arguments`: every argument of its function (unified once, on first use)
        if (argumentsOf.has(b) && !argsUnified.has(b)) { argsUnified.add(b); const L = argumentsOf.get(b).L; for (let k = 0; k <= CR_POS; k++) union(ctOf(b), L[k]); }
        return b;
      }
      if (n.name === "undefined" || n.name === "NaN" || n.name === "Infinity") return -1;
      if (n.name === "eval" || n.name === "Function") { refuse(pi, n.start, `a reference to \`${n.name}\` (code from text: its writes are unread)`); return GLOBAL; }
      if (RUNTIME_NAME.test(n.name)) {
        const k = CR_RUNTIME_VALUES.get(n.name);
        if (k === "h") return GLOBAL;
        if (k === "n") return -1;
        if (k === "e") return REG_EACH;
        if (k === "m") return MODULES;
        refuse(pi, n.start, `impl#1's runtime value \`${n.name}\`, which the tool does not model (what it holds and what calls it are unread)`);
        return CELLS;
      }
      return GLOBAL; // an undeclared name: the host's (hostRebindSiteJs admits one only as a callee root or under `typeof`)
    };
    // a member expression's object (read; a computed key is evaluated — a key built at run time on a host object may
    // read a cell value impl#1's runtime keeps on a DOM node under a `_scrml_*` key: judged at the end)
    const memberObject = (m) => {
      const o = ev(m.object);
      if (m.computed) {
        ev(m.property);
        if (!plainKey(m.property)) site(m, o, "a computed member access with a key built at run time on a host object (impl#1's runtime keeps cell values on DOM nodes under `_scrml_*` keys)", 1);
      }
      return o;
    };
    // `o.p` / `o[k]`: what the object holds; a `_scrml_*` key is impl#1's runtime's own (on a DOM node: a cell value)
    // a value read under a key built at run time, or under `constructor` / `__proto__` / `prototype`, may be an INHERITED
    // builtin (Object.prototype's methods, a constructor — `Function` among them: code from text): where the value flows
    // (it is not only tested, and not the method of a call, which `call` reads) its class is marked `ctor`, and calling it,
    // calling a method of it, or writing into it refuses (judged at the end)
    // s492-fix-s66-grants-r12: a value read off a member may be a BUILTIN rather than what the object holds (`[].push`,
    // `w.call`, `{}.__defineGetter__`, `"".concat`) — the read is recorded (`reads`) and its class marked `nfn` in the fixed
    // point when the receiver may hold an object with builtins beyond Object.prototype's, or the key may name an inherited
    // one; a read off a primitive is a fresh `nfn` class (a primitive's methods are builtins), save its `length`
    const memberRead = (m, discarded) => {
      const o = memberObject(m);
      if (scrmlKey(m)) return CELLS;
      if (CR_CODE_KEYS.has(keyOf(m))) site(m, o, `the host's \`${keyOf(m)}\` read as a value (it runs code from text)`, 1);
      return discarded ? (o < 0 ? -1 : ctOf(o)) : propRead(o, keyOf(m));
    };
    // the value read off `o` under `key` (null: a key built at run time) where it flows — a member read, a destructured
    // property
    // s492-fix-s66-grants-r13: a key whose inherited value hands out a prototype's accessor (`__lookupGetter__` /
    // `__lookupSetter__`, CR_EXPOSER_KEYS) marks the value `ctor`, as `constructor` / `__proto__` / `prototype` do
    const inheritedKey = (key) => key === null || CR_INHERITED_KEYS.has(key) || CR_EXPOSER_KEYS.has(key);
    const propRead = (o, key) => {
      if (o < 0) {
        if (key === "length") return -1;
        const c = fresh(); nfn[c] = 1;
        if (inheritedKey(key)) ctor[c] = 1;
        return c;
      }
      const v = ctOf(o);
      reads.push([o, key, v, 0]);
      if (inheritedKey(key)) { const c = mk(); ctor[c] = 1; return union(v, c); }
      return v;
    };
    // the elements an iteration (for-of, a spread, an array pattern, `yield*`) reads off `x`: what it holds — and, where
    // it may hold a protocol method (an iterator under a run-time key), what that method's iterator hands out (the fixed
    // point)
    const iterOf = (x) => { if (x < 0) return -1; iters.push([x, 0]); return ctOf(x); };
    // a store into a member: an in-place write of the object
    // s492-fix-s66-grants-r12: a store under a key built at run time, or under `__proto__` / `prototype`, may set the
    // object's prototype (or its instances') to the value — every read off it may then be the value's property or
    // builtin (`pu`: what it holds joins what the value holds); a run-time key may be a symbol (`ck`: an iterator method)
    const memberWrite = (m, v, why) => {
      const o = memberObject(m);
      site(m, o, why);
      site(m, o, "a write into a value that may be an inherited builtin or a prototype object", 3);
      if (o >= 0) {
        union(ctOf(o), v);
        const k = keyOf(m);
        if (k === null || k === "__proto__" || k === "prototype") { pu[find(o)] = 1; ck[find(o)] = 1; if (v >= 0) union(ctOf(o), ctOf(v)); }
      }
      if (cellKey(m)) union(v, CELLS);
    };
    // unify a value into a pattern: a declaration's / parameter's binders, an assignment or for-of target
    const bindPattern = (pt, v) => {
      if (!pt) return;
      switch (pt.type) {
        case "Identifier": union(identValue(pt), v); return;
        case "ObjectPattern":
          for (const q of pt.properties) {
            if (q.type === "RestElement") { const r = fresh(); union(ctOf(r), ctOf(v)); bindPattern(q.argument, v < 0 ? -1 : r); continue; }
            if (q.computed) ev(q.key);
            bindPattern(q.value, propRead(v, q.computed ? (plainKey(q.key) ? String(q.key.value) : null) : q.key.type === "Identifier" ? q.key.name : String(q.key.value)));
          }
          return;
        case "ArrayPattern":
          for (const q of pt.elements) {
            if (q && q.type === "RestElement") { const r = fresh(1); union(ctOf(r), iterOf(v)); bindPattern(q.argument, v < 0 ? -1 : r); continue; }
            bindPattern(q, iterOf(v));
          }
          return;
        case "AssignmentPattern": bindPattern(pt.left, union(v, ev(pt.right))); return;
        case "RestElement": bindPattern(pt.argument, v); return;
        case "MemberExpression": memberWrite(pt, v, "a write into a member (a destructuring or `for … in / of` target)"); return;
        default: refuse(pi, pt.start, `an assignment target the tool does not read (${pt.type})`); return;
      }
    };
    const fnValue = (n) => {
      const info = fnInfo.get(n);
      const sc = scopeOf.get(n);
      enter(sc);
      fnStack.push(info);
      if (info.arrow) union(info.T, thisNode());
      n.params.forEach((q, i) => {
        if (q.type === "Identifier") return;
        // a rest parameter is an array of the arguments from its position on; a pattern destructures its position's
        if (q.type === "RestElement") { const r = fresh(1); for (const k of slotsFrom(i)) union(ctOf(r), info.L[k]); bindPattern(q.argument, r); } else bindPattern(q, info.L[posSlot(i)]);
      });
      if (n.body.type === "BlockStatement") visit(n.body);
      else union(info.R, ev(n.body));
      fnStack.pop();
      leave(sc);
      return info.FV;
    };
    const classValue = (n) => {
      // one class K for the class object and its instances (`this`); what they hold (methods, fields) is ct(K); calling
      // the class runs its constructor (K's signature)
      const K = mk();
      fnv[K] = 1;
      const sc = scopeOf.get(n);
      enter(sc);
      if (n.id && n.type === "ClassExpression") union(lookup(n.id.name), K);
      if (n.superClass) union(K, ev(n.superClass));
      const ctx = { T: K, R: ctOf(K), arrow: false };
      for (const el of n.body.body) {
        if (el.computed && el.key) { ev(el.key); if (!plainKey(el.key)) ck[find(K)] = 1; }
        if (el.type === "MethodDefinition") {
          const f = fnValue(el.value);
          const info = fnInfo.get(el.value);
          union(info.L[CR_THIS], K);
          if (el.kind === "constructor") { union(K, f); union(info.R, K); } else union(ctOf(K), f);
          if (el.kind === "get") union(info.R, ctOf(K));
          if (el.kind === "set") union(info.L[0], ctOf(K));
        } else if (el.type === "PropertyDefinition") {
          fnStack.push(ctx);
          if (el.value) union(ctOf(K), ev(el.value));
          fnStack.pop();
        } else if (el.type === "StaticBlock") {
          const s2 = scopeOf.get(el); enter(s2);
          fnStack.push(ctx);
          for (const st of el.body) visit(st);
          fnStack.pop();
          leave(s2);
        } else refuse(pi, el.start, `a class member the tool does not read (${el.type})`);
      }
      // s492-fix-s66-grants-r12 (r11 review LOW-1, A22): `new K()` with no explicit constructor still makes an instance
      // of K — the class's own signature has `this` and the result K (a constructor above merged its signature in)
      { const LK = lamOf(K); union(LK[CR_THIS], K); union(LK[CR_RET], K); }
      leave(sc);
      return find(K);
    };
    // the argument list's values: [{ v, spread }] (a spread hands its elements from its position on)
    const argValues = (args) => args.map((a) => (a.type === "SpreadElement" ? { v: iterOf(ev(a.argument)), spread: true } : { v: ev(a), spread: false }));
    // a call through a VALUE: its class's signature (a program function's parameters / return / `this`; a host class's
    // every slot is the class itself)
    const callThrough = (calleeCls, args, thisV) => {
      if (calleeCls < 0) return -1;
      const L = lamOf(calleeCls);
      passArgs(L, args);
      if (thisV !== undefined) union(L[CR_THIS], thisV);
      return find(L[CR_RET]);
    };
    const runtimeCall = (n, name, args) => {
      const model = CR_RUNTIME.get(name);
      if (model === undefined) { refuse(pi, n.start, `a call of impl#1's runtime function \`${name}\`, which the tool does not model (it may write a cell's value in place)`); return CELLS; }
      const [as, rt] = model.split(">");
      const codes = as.split(" ");
      const to = (k) => (k === "c" ? CELLS : k === "h" ? GLOBAL : -1);
      let loose = false;
      args.forEach((a, i) => {
        if (a.spread) loose = true;
        // a spread (or an argument after one) may stand at any later position: every later code applies
        for (let j = i; j < (loose ? Math.max(codes.length, i + 1) : i + 1); j++) {
          const c = codes[Math.min(j, codes.length - 1)];
          if (a.v < 0) continue;
          if (c === "c") union(a.v, CELLS);
          else if (c === "h") site(n.arguments[i], union(a.v, GLOBAL), `impl#1's runtime \`${name}\` writes this argument (DOM)`);
          else if (c[0] === "f") {
            const L = lamOf(a.v); for (let k = 0; k <= CR_POS; k++) union(L[k], to(c[1])); union(L[CR_RET], to(c[2]));
            // s492-fix-s66-grants-r13: the runtime calls it — `Function` there would run its arguments as code
            site(n.arguments[i], a.v, `a value that may be an inherited builtin (a constructor — \`Function\`: code from text) handed to impl#1's runtime \`${name}\` as a callback`, 3);
          }
        }
      });
      const arg = (i) => (args[i] ? args[i].v : -1);
      if (rt === "n") return -1;
      if (rt === "c") return CELLS;
      if (rt === "h") return GLOBAL;
      if (rt === "d") { const d = fresh(1); nfn[d] = 1; return d; } // the runtime's own closure (s492-fix-s66-grants-r13: not program code)
      if (rt === "p0") { const q = fresh(1); if (arg(0) >= 0) union(resOf(q), union(arg(0), resOf(arg(0)))); else resOf(q); return q; }
      if (/^\d$/.test(rt)) return arg(Number(rt));
      return CELLS;
    };
    // the stub's info when `x` is a (non-optional) CallExpression of an exempt stub by an Identifier that resolves (scope
    // analysis) to its one declaration
    const exemptCall = (x) => {
      if (!x || x.type !== "CallExpression" || x.optional || x.callee.type !== "Identifier" || !exemptStubs.has(x.callee.name)) return null;
      const info = stubFV.get(x.callee.name);
      const b = lookup(x.callee.name);
      return info && b !== undefined && find(b) === find(info.FV) ? info : null;
    };
    // an expression whose value is a promise THIS expression creates (nobody else holds it yet): an async IIFE, an exempt
    // server call, a promise method's result on one
    const definitePromise = (e) => {
      const x = unwrap(e);
      if (!x || x.type !== "CallExpression") return false;
      const c = unwrap(x.callee);
      if ((c.type === "ArrowFunctionExpression" || c.type === "FunctionExpression") && c.async && !c.generator) return true;
      if (c.type === "MemberExpression" && !c.computed && (c.property.name === "then" || c.property.name === "catch" || c.property.name === "finally")) return definitePromise(c.object);
      return exemptCall(x) !== null;
    };
    // a METHOD call `o.m(…)` / `o[k](…)` / a member-tagged template `o.m\`…\``: `this` is the receiver `o` (`args`: the
    // argument values, `argNodes` the nodes they came from — a site's position)
    const methodCall = (n, c, o, args, argNodes, discarded) => {
      const key = keyOf(c);
      // a host's code-from-text function called as a method (`window.window.eval(s)`, `frame.setTimeout(s)`)
      const fnFirst = argNodes[0] && (argNodes[0].type === "FunctionExpression" || argNodes[0].type === "ArrowFunctionExpression");
      if (CR_CODE_KEYS.has(key) && !(TIMER_CALLEES.has(key) && fnFirst)) site(c, o, `the host's \`${key}\` called with code text`, 1);
      // a promise's own methods, on a receiver that IS a promise this expression just made
      if (!c.computed && (key === "then" || key === "catch" || key === "finally") && definitePromise(c.object)) {
        const q = fresh(1);
        const fns = args.map((a) => (a.v >= 0 ? lamOf(a.v) : null));
        const onOk = key === "then" ? fns[0] : null;
        const onErr = key === "then" ? fns[1] : key === "catch" ? fns[0] : null;
        if (onOk) { for (let k = 0; k <= CR_POS; k++) union(onOk[k], resOf(o)); union(resOf(q), onOk[CR_RET]); }
        if (onErr) { for (let k = 0; k <= CR_POS; k++) union(onErr[k], REJECT); union(resOf(q), onErr[CR_RET]); }
        if (key === "finally" && fns[0]) union(resOf(q), fns[0][CR_RET]);
        union(resOf(q), resOf(o));
        return q;
      }
      // a method of a primitive (String.prototype …): a builtin — what it is handed is judged in the fixed point
      // s492-fix-s66-grants-r13: its RESULT is a builtin's too (an array from `split`, whatever a `[Symbol.split]` /
      // `[Symbol.replace]` method of an argument returned): a class of its own, widened with the call (never "nothing")
      if (o < 0) {
        const r = discarded ? -1 : fresh(1);
        if (args.length || r >= 0) invokes.push({ pi, at: c.start, kind: "prim", o: -1, key, cv: -1, args, r, discarded });
        if (r >= 0 && inheritedKey(key)) ctor[r] = 1;
        return r;
      }
      // an in-place site: the method may write its receiver
      site(c, o, "a method call on a value that may be a cell value (the method may write its receiver)");
      // a method of a value that may be an inherited builtin (the `Function` constructor's `call` …): refused
      site(c, o, "a method call on a value that may be an inherited builtin (a constructor — `Function`: code from text)", 3);
      // a function invoked with an explicit `this` / argument list may be a builtin method (`[].push.call(t, …)`): it may
      // write what it is handed
      if (key === "call" || key === "apply" || key === "bind") args.forEach((a, i) => site(argNodes[i] ?? n, a.v, `a value that may be a cell value handed to \`.${key}\` (the function may be a builtin that writes it)`));
      // a program method the receiver holds: `this` the receiver
      const r = scrmlKey(c) ? CELLS : callThrough(ctOf(o), args, o);
      // the method may be an inherited builtin itself (what the receiver holds was read under a run-time key)
      site(c, ctOf(o), "a method that may be an inherited builtin (a constructor — `Function`: code from text)", 3);
      // s492-fix-s66-grants-r13: a method called under `constructor` (or a key built at run time, which may be
      // "constructor") on a value that may be a function, a host / builtin value or an object of unknown prototype is
      // `Function` itself (a function's inherited `constructor`): code from text — judged at the end (mode 4)
      if (key === null || key === "constructor") site(c, o, "a method call under `constructor` (or a run-time key) on a value that may be a function or a builtin (its inherited `constructor` is `Function`: code from text)", 4);
      // a builtin method — decided once the flow is complete (the receiver's flags, the callee's provenance): the fixed point
      invokes.push({ pi, at: c.start, kind: "method", o, key, cv: ctOf(o), args, r, discarded });
      // a computed method may be an inherited one (`o[k](x)` with `k` "constructor"): its result may be a builtin; so may
      // the result of `__lookupGetter__` / `__lookupSetter__` (a prototype's accessor — s492-fix-s66-grants-r13)
      if (inheritedKey(key) && !discarded && r >= 0) { const c2 = mk(); ctor[c2] = 1; return union(r, c2); }
      return r;
    };
    const call = (n, discarded) => {
      const c = unwrap(n.callee);
      // a runtime function (an undeclared `_scrml_*` name)
      if (c.type === "Identifier" && lookup(c.name) === undefined && RUNTIME_NAME.test(c.name) && !CR_RUNTIME_VALUES.has(c.name)) return runtimeCall(n, c.name, argValues(n.arguments));
      // the ruled server-call exemption: the arguments reach the stub's parameters (its body is read); the result is fresh
      const stub = exemptCall(n);
      if (stub) {
        passArgs(stub.L, argValues(n.arguments));
        const q = fresh(1); resOf(q); return q;
      }
      // a host builtin by static path that only reads its arguments
      const hp = c.type === "MemberExpression" || c.type === "Identifier" ? hostPath(c) : null;
      if (hp !== null) {
        if (hp === "eval" || hp === "Function") { refuse(pi, n.start, `a call of \`${hp}\` (code from text)`); return GLOBAL; }
        // a timer handed something other than a function runs it as code text
        if (TIMER_CALLEES.has(hp) && !(n.arguments[0] && (n.arguments[0].type === "FunctionExpression" || n.arguments[0].type === "ArrowFunctionExpression"))) { refuse(pi, n.start, `\`${hp}\` with no function first (a string argument is code from text)`); return GLOBAL; }
        const kind = CR_HOST_READ.get(hp);
        // (JSON.stringify / JSON.parse with a replacer / reviver call it with the value's parts: the generic host call below)
        if (kind !== undefined && !((hp === "JSON.stringify" || hp === "JSON.parse") && n.arguments.length > 1)) {
          argValues(n.arguments);
          return kind === "n" ? -1 : hostNode();
        }
      }
      if (c.type === "MemberExpression") {
        const o = memberObject(c);
        return methodCall(n, c, o, argValues(n.arguments), n.arguments, discarded);
      }
      // any other callee — `f(x)` on a binding, `(0, f)(x)`, `f()()`, an IIFE: a call through its value (`this` undefined /
      // the global object); a host function value may write what it is handed (judged at the end)
      const cv = ev(n.callee);
      const args = argValues(n.arguments);
      const r = callThrough(cv, args, p.module ? -1 : GLOBAL);
      args.forEach((a, i) => site(n.arguments[i], a.v, "a value that may be a cell value handed to a function value that may be host code", 2, cv));
      site(n, cv, "a call of a value that may be an inherited builtin (a constructor — `Function`: code from text)", 3);
      if (cv >= 0) invokes.push({ pi, at: n.start, kind: "call", o: -1, key: hp !== null ? hp.split(".").pop() : undefined, cv, args, r, discarded });
      return r;
    };
    const ev = (e, discarded = false) => {
      if (!e) return -1;
      cur[0] = pi; cur[1] = e.start;
      switch (e.type) {
        case "Identifier": return identValue(e);
        case "Literal": return e.regex ? fresh(1) : -1;
        case "TemplateLiteral": for (const x of e.expressions) ev(x, true); return -1;
        case "TaggedTemplateExpression": {
          // s492-fix-s66-grants-r12: a tagged template IS a call — a member tag (`o.m\`…\``) a method call with `this` the
          // receiver (the r11 review's h1t: `o.m\`${t}\`` with `m` Array.prototype.push pushes into `o`)
          const tg = unwrap(e.tag);
          const quasi = () => [{ v: fresh(1), spread: false }, ...e.quasi.expressions.map((x) => ({ v: ev(x), spread: false }))];
          if (tg.type === "MemberExpression") { const o = memberObject(tg); return methodCall(e, tg, o, quasi(), [e.quasi, ...e.quasi.expressions], discarded); }
          const tv = ev(e.tag);
          const args = quasi();
          const r = callThrough(tv, args, p.module ? -1 : GLOBAL);
          site(e, tv, "a template tag that may be an inherited builtin (a constructor — `Function`: code from text)", 3);
          for (let i = 1; i < args.length; i++) site(e, args[i].v, "a value that may be a cell value handed to a template tag that may be host code", 2, tv);
          if (tv >= 0) invokes.push({ pi, at: e.start, kind: "call", o: -1, key: undefined, cv: tv, args, r, discarded });
          return r;
        }
        case "ThisExpression": case "Super": return thisNode();
        case "ArrayExpression": { const a = fresh(1); for (const x of e.elements) if (x) union(ctOf(a), x.type === "SpreadElement" ? iterOf(ev(x.argument)) : ev(x)); return find(a); }
        case "ObjectExpression": {
          const o = fresh();
          for (const pr of e.properties) {
            if (pr.type === "SpreadElement") { union(ctOf(o), ctOf(ev(pr.argument))); continue; }
            if (pr.computed) { ev(pr.key); if (!plainKey(pr.key)) ck[find(o)] = 1; }
            const v = ev(pr.value);
            // `{ __proto__: v }` sets the object's prototype: reads off it may be v's properties or builtins
            if (!pr.computed && !pr.shorthand && pr.kind === "init" && !pr.method && (pr.key.name === "__proto__" || pr.key.value === "__proto__")) {
              pu[find(o)] = 1;
              if (v >= 0) union(ctOf(o), ctOf(v));
            }
            // a method / accessor runs with `this` the object; a getter's result is read off it, a setter gets what is stored
            if (fnInfo.has(pr.value)) {
              const info = fnInfo.get(pr.value);
              union(info.L[CR_THIS], o);
              if (pr.kind === "get") union(info.R, ctOf(o));
              if (pr.kind === "set") union(info.L[0], ctOf(o));
            }
            union(ctOf(o), v);
          }
          return find(o);
        }
        case "FunctionExpression": case "ArrowFunctionExpression": return fnValue(e);
        case "ClassExpression": return classValue(e);
        case "UnaryExpression": {
          if (e.operator === "typeof" && e.argument.type === "Identifier" && lookup(e.argument.name) === undefined) return -1;
          const t = unwrap(e.argument);
          if (e.operator === "delete" && t.type === "MemberExpression") { site(t, memberObject(t), "a `delete` of a member"); return -1; }
          ev(e.argument, true);
          return -1;
        }
        case "UpdateExpression": {
          const t = unwrap(e.argument);
          if (t.type === "MemberExpression") site(t, memberObject(t), `a \`${e.operator}\` of a member`);
          else ev(t);
          return -1;
        }
        // an operator's operands are read (a primitive results; a coercion calls a program method with `this` the operand,
        // which a method's `this` already is in the flow); a `&&` / `||` / `??` / `?:` results in one of its operands —
        // unless its value is itself only tested or discarded
        case "BinaryExpression": ev(e.left, true); ev(e.right, true); return -1;
        case "LogicalExpression": { const l = ev(e.left, discarded), r = ev(e.right, discarded); return discarded ? -1 : union(l, r); }
        case "ConditionalExpression": { ev(e.test, true); const a = ev(e.consequent, discarded), b = ev(e.alternate, discarded); return discarded ? -1 : union(a, b); }
        case "SequenceExpression": { let v = -1; e.expressions.forEach((x, i) => { v = ev(x, discarded || i < e.expressions.length - 1); }); return v; }
        case "AssignmentExpression": {
          const v = ev(e.right);
          // `=` and the logical assignments store the right side's value; the arithmetic / bitwise ones a primitive
          const keeps = e.operator === "=" || e.operator === "&&=" || e.operator === "||=" || e.operator === "??=";
          const t = e.left;
          if (t.type === "MemberExpression") { memberWrite(t, keeps ? v : -1, `a write into a member (\`${e.operator}\`)`); return keeps ? v : -1; }
          if (t.type === "Identifier") { const b = identValue(t); return keeps ? union(b, v) : -1; }
          bindPattern(t, v);
          return v;
        }
        case "MemberExpression": return memberRead(e, discarded);
        case "ChainExpression": return ev(e.expression, discarded);
        case "CallExpression": return call(e, discarded);
        case "NewExpression": {
          const hp = hostPath(e.callee);
          if (hp === "Function") { refuse(pi, e.start, "`new Function(…)` (code from text)"); return GLOBAL; }
          const ncal = unwrap(e.callee);
          if (ncal.type === "MemberExpression" && keyOf(ncal) === "Function") site(ncal, memberObject(ncal), "the host's `Function` constructed (code from text)", 1);
          const cv = ev(e.callee);
          const args = argValues(e.arguments);
          if (hp !== null) {
            // a host constructor: a fresh host object that may keep (and call) what it is handed
            let r = hostNode();
            for (const a of args) r = union(r, a.v);
            args.forEach((a, i) => site(e.arguments[i], a.v, "a value that may be a cell value handed to a host constructor"));
            return r;
          }
          // a program class / function (or a host one held in a value): the instance is `this` and may be the result
          // s492-fix-s66-grants-r12: the instance's prototype is the constructor's `prototype` property — what the
          // constructor holds joins what the instance holds, and a constructor whose prototype may be any value (`pu`: a
          // `prototype` / run-time-keyed store into it) makes instances whose prototype may be any value (the fixed point)
          const inst = mk();
          if (cv >= 0) union(ctOf(inst), ctOf(cv));
          const r = callThrough(cv, args, inst);
          site(e, cv, "a `new` of a value that may be an inherited builtin (a constructor — `Function`: code from text)", 3);
          args.forEach((a, i) => site(e.arguments[i], a.v, "a value that may be a cell value handed to a constructor that may be host code", 2, cv));
          const made = union(inst, r);
          if (cv >= 0) invokes.push({ pi, at: e.start, kind: "new", o: -1, key: undefined, cv, args, r: made, discarded, inst });
          return made;
        }
        case "YieldExpression": { const v = ev(e.argument); const f = fnStack[fnStack.length - 1]; const y = e.delegate ? union(v, iterOf(v)) : v; return f ? union(f.R, y) : y; }
        case "AwaitExpression": { const v = ev(e.argument); if (v < 0) return -1; return definitePromise(e.argument) ? resOf(v) : union(v, resOf(v)); }
        case "ImportExpression": refuse(pi, e.start, "a dynamic `import(…)` (the module it loads is not read)"); return CELLS;
        // s492-fix-s66-grants-r12 (r11 review LOW-1, A31): `new.target` is the constructor — the innermost non-arrow
        // function itself (a class's constructor is merged with its class), not its `this`
        case "MetaProperty": {
          if (e.meta.name !== "new") return hostNode();
          for (let i = fnStack.length - 1; i >= 0; i--) if (!fnStack[i].arrow) return fnStack[i].FV ?? fnStack[i].T;
          return -1;
        }
        default: refuse(pi, e.start, `an expression kind the tool does not read (${e.type})`); return CELLS;
      }
    };
    const visit = (s) => {
      if (!s) return;
      const sc = scopeOf.get(s);
      const own = sc && (s.type === "Program" || s.type === "BlockStatement" || s.type === "ForStatement" || s.type === "ForInStatement" || s.type === "ForOfStatement" || s.type === "SwitchStatement");
      if (own) enter(sc);
      switch (s.type) {
        case "Program": case "BlockStatement": for (const x of s.body) visit(x); break;
        case "ExpressionStatement": ev(s.expression, true); break;
        case "EmptyStatement": case "DebuggerStatement": case "BreakStatement": case "ContinueStatement": break;
        case "VariableDeclaration": for (const d of s.declarations) bindPattern(d.id, d.init ? ev(d.init) : -1); break;
        case "FunctionDeclaration": fnValue(s); break;
        case "ClassDeclaration": { const K = classValue(s); if (s.id) union(lookup(s.id.name), K); break; }
        case "ReturnStatement": { const v = ev(s.argument); const f = fnStack[fnStack.length - 1]; if (f) union(f.R, v); break; }
        case "ThrowStatement": union(REJECT, ev(s.argument)); break;
        case "IfStatement": ev(s.test, true); visit(s.consequent); visit(s.alternate); break;
        case "WhileStatement": case "DoWhileStatement": ev(s.test, true); visit(s.body); break;
        case "ForStatement":
          if (s.init) { if (s.init.type === "VariableDeclaration") visit(s.init); else ev(s.init, true); }
          ev(s.test, true); ev(s.update, true); visit(s.body);
          break;
        case "ForInStatement": case "ForOfStatement": {
          const rv = ev(s.right);
          // for-of: each element (what the iterable holds; `for await`, their resolutions too); for-in: keys (strings)
          let v = s.type === "ForOfStatement" ? iterOf(rv) : -1;
          if (s.await && v >= 0) v = union(v, resOf(v));
          if (s.left.type === "VariableDeclaration") { for (const d of s.left.declarations) bindPattern(d.id, v); }
          else bindPattern(unwrap(s.left), v);
          visit(s.body);
          break;
        }
        case "LabeledStatement": visit(s.body); break;
        case "SwitchStatement": ev(s.discriminant, true); for (const c of s.cases) { ev(c.test, true); for (const x of c.consequent) visit(x); } break;
        case "TryStatement":
          visit(s.block);
          if (s.handler) { const hs = scopeOf.get(s.handler); enter(hs); if (s.handler.param) bindPattern(s.handler.param, REJECT); visit(s.handler.body); leave(hs); }
          visit(s.finalizer);
          break;
        case "WithStatement": refuse(pi, s.start, "a `with` statement (its names resolve at run time)"); break;
        // another module's code is not in the program this reads (a host module of the closure is read as its own program;
        // what it exports is held by the module registry)
        case "ImportDeclaration": case "ExportAllDeclaration":
          refuse(pi, s.start, "a module import (the imported module's code is not in the program the tool reads)");
          break;
        case "ExportNamedDeclaration":
          if (s.source) { refuse(pi, s.start, "a re-export from another module (its code is not in the program the tool reads)"); break; }
          if (s.declaration) { visit(s.declaration); for (const nm of declaredNames(s.declaration)) union(ctOf(MODULES), lookup(nm)); }
          for (const sp of s.specifiers ?? []) if (sp.local?.type === "Identifier") union(ctOf(MODULES), identValue(sp.local));
          break;
        case "ExportDefaultDeclaration": {
          const d = s.declaration;
          const v = d.type === "FunctionDeclaration" ? fnValue(d) : d.type === "ClassDeclaration" ? classValue(d) : ev(d);
          if ((d.type === "FunctionDeclaration" || d.type === "ClassDeclaration") && d.id) union(lookup(d.id.name), v);
          union(ctOf(MODULES), v);
          break;
        }
        default: refuse(pi, s.start, `a statement kind the tool does not read (${s.type})`);
      }
      if (own) leave(sc);
    };
    const declaredNames = (d) => {
      const out = [];
      const pat = (pt) => {
        if (!pt) return;
        if (pt.type === "Identifier") out.push(pt.name);
        else if (pt.type === "ObjectPattern") for (const q of pt.properties) pat(q.type === "RestElement" ? q.argument : q.value);
        else if (pt.type === "ArrayPattern") for (const q of pt.elements) pat(q);
        else if (pt.type === "AssignmentPattern") pat(pt.left);
        else if (pt.type === "RestElement") pat(pt.argument);
      };
      if (d.type === "VariableDeclaration") for (const x of d.declarations) pat(x.id);
      else if (d.id) out.push(d.id.name);
      return out;
    };
    try {
      visit(p.ast);
    } catch (err) {
      if (err instanceof RangeError) { refuse(pi, 0, "a program nested past the tool's stack (its in-place writes are unread)"); break; }
      throw err;
    }
  }
  if (hit) return { label: progs[hit.pi].label, at: hit.at, why: hit.why };

  // ---- s492-fix-s66-grants-r12 (the r11 review's HIGH-1): CALLEE PROVENANCE, to a fixed point. A call is read THROUGH
  // (its callee's body judged with what the call hands it — the pass above) and is nothing more ONLY when its callee is
  // PROVABLY program code: its class holds a program function the flow created (`fnv`) and nothing else — no builtin
  // read off a receiver (`nfn`), no host value (`host`), no inherited builtin (`ctor`). Any other call may run a BUILTIN
  // (or the host, or code the flow cannot see), and a builtin may keep, hand on or write what it is handed — `push`
  // stores its arguments into its `this`, `concat` returns them, `__defineGetter__` installs one, `call` / `apply` /
  // `bind` pass them on. Such a call is WIDENED: its callee, its receiver (a method call's `this`), its arguments, what
  // each of them holds and its result become one self-holding class whose functions are called with it (so whatever the
  // builtin did with them, the flow has it), and the call is an IN-PLACE SITE refused when that class may reach a cell
  // value. Where a builtin can come from, each decided here (union-find classes only merge, so a flag once set holds):
  //   (reads) a value read off a member where it flows: a BUILTIN of the receiver when the receiver may hold an object
  //        with builtins past Object.prototype's — an array, promise, regex, host / runtime / cell object (`np`), one
  //        whose prototype may be any value (`pu`), a builtin or host function itself — or the key may name an
  //        inherited one (a run-time key, Object.prototype's names, `constructor` / `__proto__` / `prototype`, or on a
  //        function Function.prototype's): the value's class is marked `nfn`. A read off a primitive is a fresh `nfn`
  //        class (pass 2), save its `length`;
  //   (method calls) `o.m(…)`: the receiver is one of the above, or what it holds is not provably program code — save
  //        the builtins modelled exactly below (Object.prototype's under one of its names or a run-time key;
  //        Function.prototype's `call` / `apply` / `bind` on a program function);
  //   (calls, tagged templates, `new`) the callee value is not provably program code — a class with no program function
  //        in it (a parameter nothing program-made reached, a primitive's method) is not;
  //   (iteration) a value iterated that holds a program function stored under a run-time key (or has an unknown
  //        prototype) may run it as its iterator: the value, what it holds and that function's signature become one
  //        class (what the iterator yields is then among the elements) — the r11 review's LOW-1 A4–A4d;
  //   (thenables) a value a promise resolves to (an `await`, an async return, a `then` callback's return) that holds a
  //        program function may be a thenable: the engine calls its `then` with resolve / reject functions, whose
  //        arguments become the resolution (and a rejection) — LOW-1 A5;
  //   and the builtins modelled exactly: Function.prototype's `call` / `apply` / `bind` on a PROVABLE program function
  //   (the receiver's signature gets the first argument as `this` and the rest as parameters — `apply`'s: what its array
  //   holds; the result its return value or, `bind`, the function); s492-fix-s66-grants-r13: of Object.prototype's, only
  //   the PROVEN ones (CR_OBJECT_PROTO_PROVEN — `valueOf`'s result is the receiver) and `__defineGetter__` /
  //   `__defineSetter__` installing a PROGRAM function (an accessor of the receiver); every other one is widened.
  //   r13 turns the rule into an ALLOW-LIST (see mayRunBuiltin): a call is read through only where a proof says it runs
  //   program code, and every value a builtin, the host or the runtime hands back is marked `nfn`.
  // Each entry is processed at most once per kind (a thenable class once per root), so the passes are bounded by the
  // entries; a flow still moving after 64 passes refuses (fail closed) ----
  const progFn = (x) => { if (x < 0) return false; const k = find(x); return fnv[k] === 1 && !nfn[k] && !host[k] && !ctor[k]; };
  const foreignRecv = (o) => { const k = find(o); return np[k] || pu[k] || host[k] || nfn[k] || ctor[k]; };
  // s492-fix-s66-grants-r13 (the r12 review's HIGH-1) — THE ALLOW-LIST. A method call `o.m(…)` is read through (its
  // callee judged as the program functions `o` holds, and nothing more) ONLY when the method it runs is PROVABLY one of
  // them: `o` holds plain program objects / functions only (no array, promise, regex, host, runtime or cell object —
  // `np` —, no unknown prototype — `pu` —, nothing builtin — `nfn` / `host` / `ctor`), what `o` holds under the key is a
  // program function and nothing else may be there (`progFn`), and the key is a literal naming no inherited member a
  // program object may have: not Object.prototype's (save the PROVEN ones, which are modelled exactly and never
  // widened), not `constructor` / `__proto__` / `prototype`, and on a function not Function.prototype's (save `call` /
  // `apply` / `bind` on a value that is provably a program function, modelled exactly: the function itself is called).
  // Anything else may run a builtin, and is widened. r12 enumerated where a builtin could come from and read a call
  // through otherwise; r13 reads a call through only where the proof above holds.
  const mayRunBuiltin = (e) => {
    if (e.kind === "prim") return true;
    if (e.kind !== "method") return !progFn(e.cv);
    if (foreignRecv(e.o)) return true;
    const c = find(e.cv), key = e.key;
    if (nfn[c] || host[c] || ctor[c]) return true;
    // the accessor positions of a `__defineGetter__` / `__defineSetter__` call (its second argument, or what a spread may
    // place there)
    const accessorArgs = () => e.args.filter((a, j) => j === 1 || (a.spread && j <= 1) || (j > 1 && e.args.slice(0, j).some((b) => b.spread)));
    if (key === null) {
      // a key built at run time on a plain program object (`_scrml_click[id](event)`, impl#1's event delegation): the
      // method is what the object holds (read through) or ANY Object.prototype method. Their effects, with the result
      // discarded: none (the proven ones; `constructor` — `Object(x)`, which makes nothing reachable the flow does not
      // have; `__lookupGetter__` / `__lookupSetter__` — an accessor, thrown away), save `__defineGetter__` /
      // `__defineSetter__`, which install their second argument — modelled exactly when it is a program function (done
      // & 8). So the call is exact only when its result is discarded and no accessor position may hold anything else;
      // otherwise widened (and its result `ctor` — see methodCall)
      if (!e.discarded) return true;
      return accessorArgs().some((a) => a.v >= 0 && !progFn(a.v));
    }
    if (CR_INHERITED_KEYS.has(key)) return true;
    if (fnv[find(e.o)] && CR_FUNCTION_PROTO.has(key) && key !== "toString") {
      // Function.prototype's `call` / `apply` / `bind` on a provable program function run that function (exact)
      return !((key === "call" || key === "apply" || key === "bind") && progFn(e.o));
    }
    if (CR_OBJECT_PROTO_PROVEN.has(key)) return false; // proven (see CR_OBJECT_PROTO_PROVEN); an own program method is read through too
    if (key === "__defineGetter__" || key === "__defineSetter__") {
      // returns undefined; installs its second argument (or what a spread may place there) as an accessor: a PROGRAM
      // function is installed exactly below (done & 8); anything else may be a builtin accessor
      return accessorArgs().some((a) => a.v >= 0 && !progFn(a.v));
    }
    if (CR_OBJECT_PROTO.has(key)) return true; // `__lookupGetter__` / `__lookupSetter__` (and `constructor`, above)
    return !fnv[c];
  };
  const WIDE = "a call of a value that may be a builtin, host or unread function (not program code the tool reads), handed a value that may reach a cell value (it may write or keep it)";
  const WIDE_CTOR = "a value that may be an inherited builtin (a constructor — `Function`: code from text — or a prototype object) handed to, or handed back by, a call of a builtin, host or unread function";
  // a widened call: the builtin may keep / hand on / write what it is handed, RETURN any of it or a builtin of its own
  // (s492-fix-s66-grants-r13: the class is marked `nfn` — what it holds is no longer provably program code), and change
  // the PROTOTYPE of any object it is handed (`Object.setPrototypeOf`, the `__proto__` setter, `Object.assign` with a
  // `__proto__` key — `pu`: reads off those objects may then be any builtin)
  const widen = (e) => {
    let all = e.cv >= 0 ? find(e.cv) : fresh();
    if (e.o >= 0) all = union(union(all, e.o), ctOf(e.o));
    for (const a of e.args) if (a.v >= 0) all = union(union(all, a.v), ctOf(a.v));
    if (!e.discarded && e.r >= 0) all = union(all, e.r);
    all = union(all, resOf(all));
    all = union(all, ctOf(all));
    for (const s of lamOf(all)) union(s, all);
    all = find(all);
    wideAll.push(all);
    nfn[all] = 1; pu[all] = 1;
    sites.push([e.pi, e.at, all, WIDE, 0]);
    sites.push([e.pi, e.at, all, WIDE_CTOR, 3]);
  };
  const thenDone = new Set();
  // s492-fix-s66-grants-r13: a generator object in a widened class may have its builtin `throw(v)` called, which hands
  // `v` to the generator body's `catch` (a caught value: REJECT) — linked in the fixed point (classes still merge)
  const wideAll = [], genLinked = new Set();
  for (let pass = 0, moved = true; moved; pass++) {
    if (pass > 64) return { label: progs[0]?.label ?? "", at: 0, why: "the compiled program's value flow did not settle (its in-place writes are unread)" };
    moved = false;
    for (const rd of reads) {
      if (rd[3]) continue;
      const [o, key, v] = rd;
      const k = find(o);
      if (np[k] || pu[k] || host[k] || nfn[k] || ctor[k] || key === null || CR_OBJECT_PROTO.has(key) || CR_INHERITED_KEYS.has(key) || (fnv[k] && CR_FUNCTION_PROTO.has(key))) {
        rd[3] = 1; moved = true; nfn[find(v)] = 1;
      }
    }
    for (const it of iters) {
      if (it[1]) continue;
      const k = find(it[0]);
      if ((ck[k] || pu[k]) && ct[k] >= 0 && fnv[find(ct[k])]) {
        it[1] = 1; moved = true;
        let all = union(k, ctOf(k));
        all = union(all, resOf(all));
        all = union(all, ctOf(all));
        for (const s of lamOf(all)) union(s, all);
      }
    }
    for (let i = 0, n0 = parent.length; i < n0; i++) {
      if (parent[i] !== i || res[i] < 0) continue;
      const r = find(res[i]);
      if (thenDone.has(r) || ct[r] < 0 || !fnv[find(ct[r])]) continue;
      thenDone.add(r); moved = true;
      // s492-fix-s66-grants-r13: `then` is handed the engine's resolve / reject functions — BUILTINS (`nfn`), whose
      // call makes its argument the resolution (or a rejection); the thenable itself is `this`
      const L = lamOf(ct[r]);
      const RS = fresh(), RJ = fresh(); nfn[RS] = 1; nfn[RJ] = 1;
      const LS = lamOf(RS), LJ = lamOf(RJ);
      for (let k = 0; k <= CR_POS; k++) { union(LS[k], r); union(LJ[k], REJECT); }
      union(L[0], RS); union(L[1], RJ);
      union(L[CR_THIS], r);
    }
    if (genObjs.length && wideAll.length) {
      const wr = new Set(wideAll.map(find));
      for (const g of genObjs) if (!genLinked.has(g) && wr.has(find(g))) { genLinked.add(g); moved = true; union(g, REJECT); }
    }
    for (const e of invokes) {
      if (!(e.done & 1) && mayRunBuiltin(e)) { e.done |= 1; moved = true; widen(e); }
      if (e.kind === "new" && !(e.done & 16) && pu[find(e.cv)]) { e.done |= 16; moved = true; pu[find(e.inst)] = 1; }
      if (e.kind !== "method") continue;
      const { o, key, args, r, discarded } = e;
      if (!(e.done & 2) && fnv[find(o)] && (key === null || key === "call" || key === "apply" || key === "bind")) {
        e.done |= 2; moved = true;
        const L = lamOf(o);
        if (key === null) { for (const a of args) { union(L[CR_THIS], a.v); for (let k = 0; k <= CR_POS; k++) { union(L[k], a.v); union(L[k], ctOf(a.v)); } } }
        else {
          if (args[0]) union(L[CR_THIS], args[0].v);
          if (key === "call") passArgs(L, args, 1);
          else if (key === "apply") { if (args[1]) for (let k = 0; k <= CR_POS; k++) union(L[k], ctOf(args[1].v)); }
          else for (const a of args.slice(1)) for (let k = 0; k <= CR_POS; k++) union(L[k], a.v);
        }
        if (!discarded) union(r, key === "bind" ? o : key === null ? union(L[CR_RET], o) : L[CR_RET]);
      }
      if (key === null || CR_OBJECT_PROTO.has(key)) {
        // s492-fix-s66-grants-r13: only `valueOf`'s result is modelled exactly — it IS the receiver (ECMA-262
        // §20.1.3.7). r12 modelled every Object.prototype method's result as "the receiver, what it holds or an
        // argument" with no builtin mark; `__lookupGetter__` / `__lookupSetter__` return a builtin accessor, and the
        // r12 review's n1–n4 / Y1–Y3 / Z1 / Z3 / P17 ran it as a program method. Every other one is widened (mayRunBuiltin).
        if (!(e.done & 4) && !discarded && key === "valueOf") { e.done |= 4; moved = true; union(r, o); }
        // the accessor a `__defineGetter__` / `__defineSetter__` installs is its SECOND argument (or one a spread may place
        // there), under a key its first argument names (a symbol among them: `ck`)
        const acc = args.filter((a, j) => j === 1 || (a.spread && j <= 1) || (j > 1 && args.slice(0, j).some((b) => b.spread)));
        if (!(e.done & 8) && acc.some((a) => a.v >= 0 && fnv[find(a.v)])) {
          e.done |= 8; moved = true;
          ck[find(o)] = 1;
          for (const a of acc) if (a.v >= 0 && fnv[find(a.v)]) { const L = lamOf(a.v); union(L[CR_THIS], o); union(L[CR_RET], ctOf(o)); union(L[0], ctOf(o)); union(ctOf(o), a.v); }
        }
      }
    }
  }

  // s492-fix-s66-grants-r13: what HOST code hands back. The host's objects are one class (GLOBAL), so a value the host
  // returns cannot be told from a DOM node by the flow — and the host's reflection returns prototype objects
  // (`Object.getPrototypeOf`: a write into one reaches every object's reads), accessors (the `__proto__` setter) and
  // `Function` / `eval` themselves (`Reflect.get(Object, "constructor")`): code from text. So a call of host code whose
  // result FLOWS is admitted only for a function in CR_HOST_RESULT_SAFE (each returns a primitive, a fresh host object, a
  // DOM node or a value the program already handed the host); any other refuses — an allow-list, not a list of
  // reflective functions
  for (const e of invokes) {
    if (e.discarded || e.r < 0 || e.cv < 0 || !host[find(e.cv)]) continue;
    if (typeof e.key === "string" && CR_HOST_RESULT_SAFE.has(e.key)) continue;
    refuse(e.pi, e.at, `a call of host code whose result is used${typeof e.key === "string" ? ` (\`${e.key}\`)` : ""}, which the tool does not know to hand back only DOM nodes, fresh values or primitives (the host's reflection hands back prototype objects, accessors and \`Function\` itself: code from text)`);
  }
  // a cell value reaching the host's objects (the DOM, the global object, a host callback's arguments): the host may write
  // it, and so may every in-place write of a host object — the root cause, named where it happened
  if (cell[find(GLOBAL)]) {
    const [pi, at] = hostCellAt ?? [0, 0];
    return { label: progs[pi]?.label ?? "", at, why: "a value that may be a cell value reaches the host's objects here (the DOM, the global object, a host function's arguments) — the host, and every in-place write of a host object, may then write it" };
  }
  // what a value that may be an inherited builtin holds may be one too (`o[k].assign`): `ctor` down the `ct` edges
  for (let i = 0; i < parent.length; i++) {
    let x = find(i);
    if (!ctor[x]) continue;
    while (ct[x] >= 0) { const y = find(ct[x]); if (ctor[y]) break; ctor[y] = 1; x = y; }
  }
  for (const [pi, at, cls, why, mode, other] of sites) {
    const k = find(cls);
    // mode 4 (s492-fix-s66-grants-r13): the class may be a function, a host / builtin value or an object of unknown
    // prototype — anything whose inherited `constructor` may be `Function`
    if (mode === 0 ? cell[k] : mode === 1 ? host[k] : mode === 3 ? ctor[k] : mode === 4 ? fnv[k] || host[k] || nfn[k] || ctor[k] || pu[k] : cell[k] && other >= 0 && host[find(other)]) refuse(pi, at, why);
  }
  // s492-fix-s66-grants-r13: a cell value thrown, rejected or written into a caught value (judged last: a site above, if
  // any, names the cause first)
  if (!hit && cell[find(REJECT)]) {
    const [pi, at] = rejectCellAt ?? [0, 0];
    return { label: progs[pi]?.label ?? "", at, why: "a value that may be a cell value is thrown, rejected, or written into a caught value here (a caught value may be an object the host or a builtin holds, which the tool cannot name)" };
  }
  if (!hit) return null;
  return { label: progs[hit.pi].label, at: hit.at, why: hit.why };
}

// ---------------------------------------------------------------------------
// Initializer classification
// ---------------------------------------------------------------------------

/**
 * Classify a legacy initializer ExprNode. Returns
 *   { kind: "literal", type, valueText }      — a literal: reads no cell, no call
 *   { kind: "expr", valueText }               — any other plain expression (parenthesized)
 *   { kind: "blocked", reason }
 */
function classifyInit(e, text, annotation, enums) {
  const paren = (t) => `(${t.trim()})`;
  if (!e) return { kind: "blocked", reason: "initializer not parsed by impl#1" };
  if (!PLAIN_EXPR_KINDS.has(e.kind)) return { kind: "blocked", reason: `initializer kind '${e.kind}' (positional / escape-hatch form — §66.18)` };
  if (e.kind === "lit") {
    if (e.litType === "number") return { kind: "literal", type: annotation ?? "number", valueText: text.trim() };
    if (e.litType === "string") return { kind: "literal", type: annotation, valueText: text.trim() };
    if (e.litType === "bool" || e.litType === "boolean") return { kind: "literal", type: annotation, valueText: text.trim() };
    if (e.litType === "not") {
      if (!annotation) return { kind: "blocked", reason: "`not` initializer needs a type (CTX — O35)" };
      return { kind: "literal", type: annotation, valueText: "not" };
    }
    if (e.litType === "template") {
      if (e.hasInterpolation) return { kind: "expr", valueText: paren(text) };
      return { kind: "literal", type: annotation ?? "string", valueText: paren(text) };
    }
    return { kind: "blocked", reason: `literal type '${e.litType}'` };
  }
  if (e.kind === "ident" && typeof e.name === "string" && e.name.startsWith(".")) {
    const v = e.name.slice(1);
    if (annotation) return { kind: "literal", type: annotation, valueText: e.name };
    const owners = [...enums].filter(([, vs]) => vs.has(v)).map(([n]) => n);
    if (owners.length !== 1) return { kind: "blocked", reason: `bare variant ${e.name} declared by ${owners.length} enums (needs a type)` };
    return { kind: "literal", type: owners[0], valueText: e.name };
  }
  if (e.kind === "member" && e.object && e.object.kind === "ident" && enums.has(e.object.name) && enums.get(e.object.name).has(e.property)) {
    return { kind: "literal", type: annotation ?? e.object.name, valueText: paren(text) };
  }
  if (e.kind === "unary" && e.op === "-" && e.argument && e.argument.kind === "lit" && e.argument.litType === "number") {
    return { kind: "literal", type: annotation ?? "number", valueText: paren(text) };
  }
  if (e.kind === "array") {
    if (e.elements.length === 0) {
      if (!annotation) return { kind: "blocked", reason: "empty `[]` needs an element type (CTX — O35)" };
      return { kind: "literal", type: annotation, valueText: "[]", sequence: true };
    }
    const kinds = new Set(e.elements.map((x) => (x && x.kind === "lit" ? (x.litType === "boolean" ? "bool" : x.litType) : x && x.kind === "unary" && x.argument?.litType === "number" ? "number" : "other")));
    if (kinds.size !== 1 || ![...kinds].every((k) => k === "number" || k === "string" || k === "bool")) {
      if (!annotation) return { kind: "blocked", reason: "array of non-scalar / mixed elements needs a type (CTX — O35)" };
      return { kind: "expr", valueText: paren(text), sequence: true };
    }
    const el = [...kinds][0];
    return { kind: "literal", type: annotation ?? `${el}[]`, valueText: paren(text), sequence: true };
  }
  if (e.kind === "object" || e.kind === "map-lit") {
    if (!annotation) return { kind: "blocked", reason: "object literal needs a struct type (CTX)" };
    return { kind: "expr", valueText: paren(text) };
  }
  if (e.kind === "ident" && typeof e.name === "string" && e.name.startsWith("@") && /^@[A-Za-z_$][\w$]*$/.test(text.trim())) {
    // untyped: the type comes from §66.3 rule 5 (O35(d)) — inferOwnValueType, after every literal cell is typed
    return { kind: "expr", valueText: text.trim(), ...(annotation ? {} : { infer: true }) };
  }
  return { kind: "expr", valueText: paren(text), ...(annotation ? {} : { infer: true }) };
}

// ---------------------------------------------------------------------------
// §66.3 rules 5–10 (O35(d), RULED S462) — the type of an untyped NON-literal own value
// ---------------------------------------------------------------------------

const NUMERIC = new Set(["int", "number"]);
const ARITH_OPS = new Set(["+", "-", "*", "%"]);
const COMPARE_OPS = new Set(["<", "<=", ">", ">=", "==", "!="]);

/**
 * §66.3 rule 6: the BASE type — a §53 refinement's predicate and a sequence's grants are dropped
 * (`int(>0)` → `int`, `int[append]` → `int[]`); `integer` / `boolean` are spelled `int` / `bool`.
 * Anything else (a union, a struct, an enum, a map) is returned as written.
 */
function baseType(t) {
  let s = String(t).trim();
  const ref = s.match(/^([A-Za-z_$][\w$]*)\s*\(.*\)$/s);
  if (ref) s = ref[1];
  const seq = s.match(/^(.*?)\s*\[[^\]]*\]$/s);
  if (seq && seq[1] && !/[|\s]/.test(seq[1].trim())) return `${baseType(seq[1])}[]`;
  if (s === "integer") return "int";
  if (s === "boolean") return "bool";
  return s;
}

/** Does an inferred value read an undecided `int` cell? */
const hasVars = (r) => Array.isArray(r.vars) && r.vars.length > 0;
/** The undecided cells two `int` operands / arms read, together (undefined when none). */
function unionVars(a, b) {
  const all = [...new Set([...(a.vars ?? []), ...(b.vars ?? [])])];
  return all.length ? all : undefined;
}

/** Two arms / operands of one base type: equal, or `int` with `number` → `number`; else null. */
function joinBase(a, b) {
  if (a === b) return a;
  if (NUMERIC.has(a) && NUMERIC.has(b)) return "number";
  return null;
}

/**
 * The §66.3 rule-5 type of an initializer ExprNode — the inferable set, which is CLOSED:
 *   (a) a literal (rule 3: an integer literal is `int`, any other numeric literal `number`; string; bool);
 *       a qualified UNIT variant `E.V` is a literal of `E` (PA reading S462);
 *   (b) a typed `@ref` — `ctx.cellType(name)` (the type the twin writes, or itself inferred);
 *   (c) `+ - * %` and unary `-` over numbers (two `int`s → `int`, else `number`); `+` over two strings;
 *   (c′) `/` over two numbers → `number` (two `int`s is E-INT-DIVISION — reported here, never written);
 *   (d) a comparison `< <= > >= == !=` over members → `bool`;
 *   (e) a ternary whose test is a `bool` member and whose arms are members of one base type;
 *   (f) `.length` of a `string` or a sequence member → `int`;
 *   (g) a call of a function whose return type is DECLARED (`-> T`) — and a payload variant's
 *       construction `E.V(…)`, a call whose declared type is `E` (PA reading S462).
 * Returns `{ type }` or `{ outside: reason }` — never a guess. The INFERRED-AND-PROVEN half of (g) is
 * not attempted: such a call is reported (the set it accepts is a subset of the rule's — safe).
 * ctx: { cellType(name) → { type, vars? } | { outside }, fnReturn(name) → string | null, enums, payloads }
 * An `int` result also carries `jsNumber` (its int-ness comes only from untyped integer literals /
 * `.length`, which impl#1 reads as JS numbers) and `vars` (the UNDECIDED cells it reads — untyped
 * `int`-valued cells whose `:int` / `:number` is decided from their uses, see decideIntCells): the
 * value is `int` exactly when every cell in `vars` is written `:int`, else `number`. Either one makes
 * the cell itself undecided (its type is decided from ITS uses, together with the cells it reads).
 */
function inferOwnValueType(e, ctx) {
  const out = (why) => ({ outside: why });
  if (!e || typeof e !== "object") return out("an initializer impl#1 did not parse");
  switch (e.kind) {
    case "lit":
      if (e.litType === "number") return isIntLit(e) ? { type: "int", jsNumber: true } : { type: "number" };
      if (e.litType === "string") return { type: "string" };
      if (e.litType === "bool" || e.litType === "boolean") return { type: "bool" };
      if (e.litType === "template" && !e.hasInterpolation) return { type: "string" };
      return out(`the literal \`${e.raw ?? e.litType}\``);
    case "ident":
      if (typeof e.name === "string" && /^@[A-Za-z_$][\w$]*$/.test(e.name)) return ctx.cellType(e.name.slice(1));
      return out(`\`${e.name}\` (not a typed \`@ref\`)`);
    case "unary": {
      if (e.op !== "-") return out(`the operator \`${e.op}\``);
      const a = inferOwnValueType(e.argument, ctx);
      if (a.outside) return a;
      return NUMERIC.has(a.type) ? { type: a.type, jsNumber: a.jsNumber, vars: a.vars } : out(`unary \`-\` over \`${a.type}\``);
    }
    case "binary": {
      const isArith = ARITH_OPS.has(e.op) || e.op === "/";
      if (!isArith && !COMPARE_OPS.has(e.op)) return out(`the operator \`${e.op}\``);
      const l = inferOwnValueType(e.left, ctx);
      if (l.outside) return l;
      const r = inferOwnValueType(e.right, ctx);
      if (r.outside) return r;
      if (COMPARE_OPS.has(e.op)) return { type: "bool" };
      if (e.op === "+" && l.type === "string" && r.type === "string") return { type: "string" };
      if (!NUMERIC.has(l.type) || !NUMERIC.has(r.type)) return out(`\`${e.op}\` over \`${l.type}\` and \`${r.type}\``);
      // An operand that reads an undecided cell (`vars`): `/` there is a NUMBER-ONLY use of that cell
      // (decideIntCells — the cell is then written `:number`, or refused if it also has an `int` use),
      // so the result is `number`. Two decided `int`s is E-INT-DIVISION — reported, never written.
      if (e.op === "/") return l.type === "int" && r.type === "int" && !hasVars(l) && !hasVars(r) ? out("`/` between two `int`s (E-INT-DIVISION)") : { type: "number" };
      return l.type === "int" && r.type === "int" ? { type: "int", jsNumber: !!(l.jsNumber && r.jsNumber), vars: unionVars(l, r) } : { type: "number" };
    }
    case "ternary": {
      const t = inferOwnValueType(e.condition, ctx);
      if (t.outside) return t;
      if (t.type !== "bool") return out(`a ternary test of type \`${t.type}\``);
      const a = inferOwnValueType(e.consequent, ctx);
      if (a.outside) return a;
      const b = inferOwnValueType(e.alternate, ctx);
      if (b.outside) return b;
      const j = joinBase(a.type, b.type);
      return j ? { type: j, jsNumber: j === "int" && !!(a.jsNumber && b.jsNumber), vars: j === "int" ? unionVars(a, b) : undefined } : out(`ternary arms of types \`${a.type}\` and \`${b.type}\``);
    }
    case "member": {
      if (e.optional) return out("an optional chain `?.`");
      const o = e.object;
      if (o && o.kind === "ident" && ctx.enums.has(o.name) && ctx.enums.get(o.name).has(e.property)) {
        return ctx.payloads.get(o.name)?.has(e.property) ? out(`the payload variant \`${o.name}.${e.property}\` (not called)`) : { type: o.name };
      }
      if (e.property !== "length") return out(`the member path \`.${e.property}\``);
      const m = inferOwnValueType(o, ctx);
      if (m.outside) return m;
      return m.type === "string" || /\[\]$/.test(m.type) ? { type: "int", jsNumber: true } : out(`\`.length\` of \`${m.type}\``);
    }
    case "call": {
      if (e.optional) return out("an optional call `?.()`");
      const c = e.callee;
      if (c && c.kind === "member" && !c.optional && c.object?.kind === "ident" && ctx.payloads.get(c.object.name)?.has(c.property)) {
        return { type: c.object.name };
      }
      if (c && c.kind === "ident" && typeof c.name === "string" && !c.name.startsWith("@")) {
        const rt = ctx.fnReturn(c.name);
        return rt ? { type: baseType(rt) } : out(`the call \`${c.name}(…)\` (no declared, client-side, non-failable \`-> T\`)`);
      }
      return out("a call whose return type is not declared");
    }
    case "match-expr":
      return inferMatchValueType(e, ctx);
    default:
      return out(`an initializer of kind '${e.kind}'`);
  }
}

/**
 * Split `text` at each top-level occurrence of `sep` (outside strings and `(…)` / `[…]` / `{…}`).
 * Returns null when a string or a bracket does not close.
 */
function splitTopLevel(text, sep) {
  const parts = [];
  let from = 0;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      const j = skipString(text, i);
      if (j <= i || j > text.length) return null;
      i = j;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") {
      const j = skipBalanced(text, i);
      if (j <= i || j > text.length || !")]}".includes(text[j - 1])) return null;
      i = j;
      continue;
    }
    if (ch === ")" || ch === "]" || ch === "}") return null;
    if (text.startsWith(sep, i)) { parts.push(text.slice(from, i)); i += sep.length; from = i; continue; }
    i++;
  }
  parts.push(text.slice(from));
  return parts;
}

/** One expression's text read by impl#1's expression parser — null unless it reads ALL of it. */
function parseWholeExpr(text, ctx) {
  let e = null;
  try {
    e = captureTrailingContentWarnings(() => parseExprToNode(text, ctx?.filePath ?? "t.scrml", 0)).result;
  } catch { e = null; }
  return e && typeof e === "object" && e.kind !== "escape-hatch" && !hasLostTrailingContent(e) ? e : null;
}

/**
 * §66.3 rule 5 for an untyped value `match` (§18) — ruling:user-voice-scrml.md-S487-q2-untyped-match:
 * each arm's value is typed by the existing inference and the arms are joined to ONE base type, as the
 * ternary (e) is (`int` with `number` → `number`; an `int` result stays undecided — decided from the
 * cell's uses, S486). impl#1 keeps a value match's arms as raw text (`rawArms`), so each arm is read
 * here: `PATTERN :> RESULT`, split at its first top-level `:>`; the RESULT is
 *   - an expression impl#1's expression parser reads whole, typed by inferOwnValueType; or
 *   - a `{ … }` block holding ONE expression (`{ e }` / `{ e; }`, that expression), or `const NAME = EXPR`
 *     locals (EXPR inferable) then `lift` of an inferable expression or of one of those locals' NAME
 *     (§18.5: once the block holds a statement its value is `lift`ed — a bare tail is E-ARM-TAIL-VALUE,
 *     so a legacy bare tail after a statement is refused).
 * Refused — never a guess — when any arm is anything else: a leaving arm (`return`, `fail`, `break`,
 * `continue`), an unannotated `let` / an annotated local, any other statement, a member of an object
 * literal, an arm whose result type is undetermined, or arms of two base types. (An arm holding a comment is
 * refused too, belt-and-braces: impl#1 strips comments from `rawArms`, so none reaches the check today.)
 */
function inferMatchValueType(e, ctx) {
  const out = (why) => ({ outside: why });
  const arms = Array.isArray(e.rawArms) ? e.rawArms : null;
  if (!arms || arms.length === 0 || !arms.every((a) => typeof a === "string")) return out("a value `match` whose arms impl#1 did not keep");
  let acc = null;
  for (const raw of arms) {
    const arm = raw.trim().replace(/,\s*$/, "");
    // Belt-and-braces (#2267 NIT-3): impl#1 strips comments from `rawArms`, so this is unreachable today
    // for a real comment; it is kept in case that changes, and reads only outside string literals (a
    // `"http://…"` arm is a string, not a comment — it was refused).
    if (/\/\/|\/\*/.test(blankStrings(arm))) return out("a value `match` arm holding a comment");
    const halves = splitTopLevel(arm, ":>");
    if (!halves || halves.length < 2) return out(`the value \`match\` arm \`${arm.slice(0, 40)}\``);
    const result = halves.slice(1).join(":>").trim();
    const t = inferArmResult(result, ctx);
    if (t.outside) return t;
    if (!acc) { acc = t; continue; }
    const j = joinBase(acc.type, t.type);
    if (!j) return out(`value \`match\` arms of types \`${acc.type}\` and \`${t.type}\``);
    acc = { type: j, jsNumber: j === "int" && !!(acc.jsNumber && t.jsNumber), vars: j === "int" ? unionVars(acc, t) : undefined };
  }
  return acc;
}

/** The type of one value-`match` arm's RESULT text (inferMatchValueType). */
function inferArmResult(result, ctx) {
  const out = (why) => ({ outside: why });
  // belt-and-braces: impl#1's expression parser does not read a leaving arm whole either (parseWholeExpr)
  if (/^(?:return|fail|break|continue)\b/.test(result)) return out("a leaving value `match` arm");
  if (!result.startsWith("{")) {
    const x = parseWholeExpr(result, ctx);
    return x ? inferOwnValueType(x, ctx) : out(`the value \`match\` arm result \`${result.slice(0, 40)}\``);
  }
  if (!result.endsWith("}") || skipBalanced(result, 0) !== result.length) return out("a value `match` block arm impl#1's text does not close");
  const stmts = splitTopLevel(result.slice(1, -1), ";");
  if (!stmts) return out("a value `match` block arm impl#1's text does not close");
  const body = stmts.map((st) => st.trim()).filter((st) => st !== "");
  if (body.length === 0) return out("a value `match` block arm with no tail value");
  const locals = new Map();
  for (const st of body.slice(0, -1)) {
    const m = st.match(/^const\s+([A-Za-z_$][\w$]*)\s*=\s*([\s\S]+)$/);
    if (!m) return out(`the statement \`${st.slice(0, 40)}\` in a value \`match\` block arm (only \`const\` locals with an inferable initializer)`);
    const x = parseWholeExpr(m[2], ctx);
    if (!x) return out(`the local \`${m[1]}\` in a value \`match\` block arm`);
    const t = inferOwnValueType(x, ctx);
    if (t.outside) return t;
    locals.set(m[1], t);
  }
  let tail = body[body.length - 1];
  // §18.5 (RULED S469; the one-expression brace, SPEC.md ~:8748): a brace holding ONE expression (`{ e }` / `{ e; }`) is that
  // expression; once it holds a statement its value must be `lift`ed — "a bare tail after a statement is
  // E-ARM-TAIL-VALUE". A legacy bare tail there is not a §66 program as written: refused, not rewritten.
  if (body.length > 1) {
    const lifted = tail.match(/^lift\s+([\s\S]+)$/);
    if (!lifted) return out("a value `match` block arm whose value is a bare tail after a statement (E-ARM-TAIL-VALUE in the §66 dialect — `lift` it, §18.5)");
    tail = lifted[1].trim();
  }
  if (/^(?:const|let|lin|function|fn|return|fail|break|continue|lift)\b/.test(tail)) return out("a value `match` block arm with no tail value");
  if (/^[A-Za-z_$][\w$]*$/.test(tail)) return locals.get(tail) ?? out(`the tail \`${tail}\` of a value \`match\` block arm (not a \`const\` local of the block)`);
  const x = parseWholeExpr(tail, ctx);
  return x ? inferOwnValueType(x, ctx) : out(`the tail \`${tail.slice(0, 40)}\` of a value \`match\` block arm`);
}

/** Does a type expression contain whitespace outside every bracket (`string | not`)? */
function hasTopLevelSpace(t) {
  let depth = 0;
  const s = t.trim();
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") depth--;
    else if (/\s/.test(ch) && depth === 0) return true;
  }
  return false;
}

/**
 * A union type whose every top-level space sits beside a top-level `|` (`User | not`,
 * `number(>0) | date`), re-spelled with one space each side of every `|`; else null.
 * §66.2.4 (S451, made the only reading S469 — g-spec-66-union-type-in-opener-unruled): "A union type
 * is legal in the opener's type position … written with `|`, bare". Any OTHER top-level space
 * (`Role oneOf([.Admin])`, a predicate) stays unruled and is still reported.
 */
function bareUnionSpelling(t) {
  const s = t.trim();
  const parts = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") depth--;
    else if (ch === "|" && depth === 0) { parts.push(s.slice(from, i).trim()); from = i + 1; }
  }
  parts.push(s.slice(from).trim());
  if (parts.length < 2 || parts.some((p) => p === "" || hasTopLevelSpace(p))) return null;
  return parts.join(" | ");
}

const isSequenceType = (t) => typeof t === "string" && /\]\s*$/.test(t.trim());

// ---------------------------------------------------------------------------
// The declaration site parser
// ---------------------------------------------------------------------------

/**
 * Is `parsed` (the source text of a candidate initializer extent, read by impl#1's expression parser)
 * the reading impl#1's AST holds (`initExpr`)? `deepEqualExprNode`, except for the two RAW-TEXT fields
 * an ExprNode carries: a value `match`'s `rawArms` and an escape hatch's `raw`. impl#1 builds `initExpr`
 * from the declaration's TOKENS re-joined with spaces (`init`: `. Low :> "green" ,`), so those fields
 * differ from the source's own text in spacing only (`.Low :> "green",`). They are compared with the
 * whitespace OUTSIDE string and template literals removed; a literal's spacing is its value, kept byte
 * for byte AS FAR AS impl#1's AST KEEPS IT (a run of spaces is not one space, a tab is not a space — but
 * `parseExprToNode` already collapses a newline run inside a match-arm literal before this comparison
 * sees it: `"x\n  y"` and `"x y"` give the same `rawArms`, #2248 review NIT-3; harmless, because the
 * locator then writes the SOURCE slice, never the AST's text). Every other field is
 * compared exactly. A wrong extent still fails: it adds or drops non-whitespace text, which survives
 * the squash.
 *
 * `deepEqualExprNode` itself compares those two fields through `normalizeWhitespace` (every run of
 * whitespace to one space, string interiors included), so the squash leaves NO whitespace in its
 * result: a whitespace character inside a literal is written as `%<hex>;` (its code point; `%` itself is
 * written `%25` first, and no whitespace code point is 0x25 or begins with `25`), an injective spelling
 * the re-normalization cannot touch. The comparison is
 * therefore never looser than the squash.
 */
export function sameInitReading(parsed, target) {
  const keep = (lit) => lit.replace(/%/g, "%25").replace(/\s/g, (w) => `%${w.codePointAt(0).toString(16)};`);
  const squash = (s) => {
    const t = String(s);
    let out = "";
    for (let i = 0; i < t.length;) {
      const ch = t[i];
      if (ch === '"' || ch === "'" || ch === "`") { const e = skipString(t, i); out += keep(t.slice(i, e)); i = e; continue; }
      if (!/\s/.test(ch)) out += ch;
      i++;
    }
    return out;
  };
  const seen = new WeakMap();
  const norm = (n) => {
    if (!n || typeof n !== "object") return n;
    if (seen.has(n)) return seen.get(n);
    const out = Array.isArray(n) ? [] : {};
    seen.set(n, out);
    for (const [k, v] of Object.entries(n)) {
      if (k === "rawArms" && n.kind === "match-expr" && Array.isArray(v)) out[k] = [squash(v.join(""))];
      else if (k === "raw" && n.kind === "escape-hatch" && typeof v === "string") out[k] = squash(v);
      else out[k] = norm(v);
    }
    return out;
  };
  return deepEqualExprNode(norm(parsed), norm(target));
}

/**
 * Locate and parse the legacy declaration text for a `state-decl` node. Returns
 * { start, end, attrsText, annotation, exprStart, exprEnd } or { blocked: reason }.
 */
function parseDeclSite(src, node, filePath) {
  const name = node.name;
  const s0 = node.span?.start ?? -1;
  // `<Type> @name` — an instance of a §52 state type (`stateType`): not a `<name> = v` cell, and no
  // §66.21 row rewrites it (its type is a legacy state-constructor definition, not a §66 declaration).
  if (typeof node.stateType === "string" && node.stateType) {
    return { blocked: `\`<${node.stateType}> @${name}\` — an instance of the state type \`${node.stateType}\` (§52), not a \`<${name}> = v\` cell: no §66.21 rule rewrites it (left untouched)` };
  }
  const re = new RegExp(`<${name.replace(/\$/g, "\\$")}(?![\\w$\\-])`, "g");
  let best = -1;
  for (const m of src.matchAll(re)) {
    if (Math.abs(m.index - s0) <= 64 && (best === -1 || Math.abs(m.index - s0) < Math.abs(best - s0))) best = m.index;
  }
  if (best === -1) return { blocked: "declaration text not found at the AST site" };
  let start = best;
  const pre = src.slice(Math.max(0, best - 40), best);
  const constM = pre.match(/\bconst\s+$/);
  if (node.isConst) {
    if (!constM) return { blocked: "`const` keyword not found before the derived declaration" };
    start = best - constM[0].length;
  }
  if (/\bexport\s+(const\s+)?$/.test(pre)) return { blocked: "exported cell (cross-file write set unknown — §66.14)" };
  const op = scanOpener(src, best);
  if (!op || op.selfClosing) return { blocked: "declaration opener not closed" };
  const attrsText = src.slice(op.nameEnd, op.end - 1).trim();
  let j = op.end;
  while (src[j] === " " || src[j] === "\t") j++;
  let annotation = null;
  const annoColon = j;
  if (src[j] === ":") {
    let k = j + 1;
    while (k < src.length) {
      const ch = src[k];
      if (ch === "\n") break;
      if (ch === '"' || ch === "'" || ch === "`") { k = skipString(src, k); continue; }
      if (ch === "(" || ch === "[" || ch === "{") { k = skipBalanced(src, k); continue; }
      if (ch === "=" && src[k + 1] !== "=" && src[k + 1] !== ">" && !/[<>!]/.test(src[k - 1])) break;
      k++;
    }
    annotation = src.slice(j + 1, k).trim();
    j = k;
  }
  while (src[j] === " " || src[j] === "\t") j++;
  if (src[j] !== "=" || src[j + 1] === "=") {
    if (!annotation) return { blocked: "declaration with no `=` initializer" };
    return shape4Site();
  }
  j++;
  while (src[j] === " " || src[j] === "\t") j++;
  const exprStart = j;
  // Candidate ends: each depth-0 newline / `;` / enclosing closer, verified against the AST.
  const target = node.initExpr;
  // A `?{…}` initializer is held as `sqlNode`, not as an ExprNode: its value is the query's result,
  // whose type is the row type — outside §66.3 rule 5's inferable set ("Everything else is outside the
  // set"), and a `server` cell needs a written `:T` (rule 9). Not an extent the AST can verify either.
  // With a `:T` WRITTEN, type is not why it stays: the extent is (S487 NIT-1) — the reason says so.
  // The `:T` is the site's own text: impl#1 sets `typeAnnotation` on a `?{}` legacy declaration only from
  // a `:` token right after the opener (ast-builder.js `scan.typedDecl` → `collectTypeAnnotation`), which
  // the scan above reads too (after spaces / tabs); a newline or a comment between `>` and `:` makes
  // impl#1 surface no declaration at all (probed S487 item 4, #2248 review M3) — so no fallback to
  // `node.typeAnnotation` is reachable, and none is kept.
  if (!target && node.sqlNode) {
    if (annotation) return { blocked: `\`?{…}\` SQL initializer — its \`:${annotation}\` is written, but impl#1 holds the initializer as a SQL node, not an ExprNode, so its extent cannot be verified against the AST (left untouched)` };
    return { blocked: "`?{…}` SQL initializer — its type is the query's row type, outside §66.3 rule 5's inferable set (and a `server` cell needs a written `:T`, rule 9); the row type is not mechanical (left untouched)" };
  }
  if (!target) return { blocked: "initializer not parsed by impl#1" };
  let k = exprStart;
  let depth = 0;
  let tries = 0;
  const tryEnd = (end) => {
    const text = src.slice(exprStart, end).replace(/\s+$/, "");
    if (!text) return null;
    try {
      const { result: parsed } = captureTrailingContentWarnings(() => parseExprToNode(text, filePath, exprStart));
      if (parsed && !hasLostTrailingContent(parsed) && sameInitReading(parsed, target)) return exprStart + text.length;
    } catch { /* not this extent */ }
    return null;
  };
  while (k <= src.length && tries < 12) {
    const ch = src[k];
    if (k === src.length) { const e = tryEnd(k); if (e !== null) return finish(e); break; }
    if (ch === '"' || ch === "'" || ch === "`") { k = skipString(src, k); continue; }
    if (ch === "/" && src[k + 1] === "/" && depth === 0) {
      const e = tryEnd(k); if (e !== null) return finish(e);
      tries++;
      while (k < src.length && src[k] !== "\n") k++;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") { depth++; k++; continue; }
    if (ch === ")" || ch === "]" || ch === "}") {
      if (depth === 0) { const e = tryEnd(k); if (e !== null) return finish(e); break; }
      depth--; k++; continue;
    }
    if ((ch === "\n" || ch === ";") && depth === 0) {
      const e = tryEnd(k); if (e !== null) return finish(e);
      tries++;
    }
    k++;
  }
  return { blocked: "initializer extent could not be verified against impl#1's AST" };

  function finish(exprEnd) {
    let end = exprEnd;
    let m = end;
    while (src[m] === " " || src[m] === "\t") m++;
    if (src[m] === ";") end = m + 1;
    return { start, end, attrsText, annotation, exprStart, exprEnd };
  }

  /**
   * §6.2 Shape 4 — `<x>: T` with no `= expr` (O31, RULED S473 D6). The site ends where impl#1's own
   * `typeAnnotation` ends: the annotation text must start, verbatim, right after the `:`, and what
   * follows it on the line may only be a `;`, a comment, or the enclosing block's closer — otherwise
   * the extent is unverified and the declaration is reported. The VALUE is impl#1's: its AST
   * synthesizes the canonical empty (`init` / `initExpr`), the translator never computes one.
   */
  function shape4Site() {
    // `const <x>: T` with no RHS is E-DECL-NEEDS-INITIALIZER (§6.2 closing parenthetical); impl#1
    // drops that node and may re-read `<x>: T` alone, so the `const` before it is checked here too.
    if (node.isConst || constM) return { blocked: "`const` derived declaration with no initializer (E-DECL-NEEDS-INITIALIZER — Shape 4 covers plain cells only)" };
    const ta = typeof node.typeAnnotation === "string" ? node.typeAnnotation.trim() : "";
    if (!ta || !node.initExpr || typeof node.init !== "string") return { blocked: "typed declaration with no initializer: impl#1 synthesized no canonical empty (Shape 4)" };
    // impl#1 joins the annotation's tokens (`string | not` → `string|not`) and reads a trailing `;` or
    // comment INTO the type (`<y>: int;` → type `int;`, defaulted to `not`): such a site is reported.
    if (/[;\s]|\/[/*]/.test(ta)) return { blocked: `typed declaration with no initializer: impl#1 read the annotation as \`${ta}\` (Shape 4 — not verified)` };
    let p = annoColon + 1;
    while (src[p] === " " || src[p] === "\t") p++;
    const annoStart = p;
    for (let i = 0; i < ta.length; i++) {
      while (src[p] === " " || src[p] === "\t") p++;
      if (src[p] !== ta[i]) return { blocked: "typed declaration with no initializer: the annotation text does not match impl#1's AST (Shape 4)" };
      p++;
    }
    const annoEnd = p;
    let m = annoEnd;
    while (src[m] === " " || src[m] === "\t") m++;
    if (!(m >= src.length || src[m] === "\n" || src[m] === "\r" || src[m] === "}")) {
      return { blocked: "typed declaration with no initializer: text after the annotation is not verified (Shape 4)" };
    }
    // impl#1 reads an initializer on a LATER line as this declaration's (`<c>: int` ⏎ `  = 5` → init
    // `5`; S239 r1 HIGH-1): the next non-whitespace text after the annotation — newlines and comments
    // skipped — being `=` (not `==`) means there IS an initializer, and the site is not Shape 4.
    let q = annoEnd;
    for (;;) {
      while (q < src.length && /\s/.test(src[q])) q++;
      if (src[q] === "/" && src[q + 1] === "/") { while (q < src.length && src[q] !== "\n") q++; continue; }
      if (src[q] === "/" && src[q + 1] === "*") { const c = src.indexOf("*/", q + 2); q = c === -1 ? src.length : c + 2; continue; }
      break;
    }
    if (src[q] === "=" && src[q + 1] !== "=") {
      return { blocked: "typed declaration whose `=` initializer follows on a later line (not Shape 4 — the initializer's extent is not verified)" };
    }
    if (/^\(.*\bto\b.*\)$/s.test(ta)) return { blocked: "lifecycle-typed declaration with no initializer (Shape 4 — `(A to B)` needs a written initial value)" };
    return { start, end: annoEnd, attrsText, annotation: src.slice(annoStart, annoEnd).trim(), noInit: true };
  }
}

// ---------------------------------------------------------------------------
// fixS66
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// engine-machine — a §51.3 named machine's arrow body → §66 state-children with guarded `rule=` edges
// (S487; SPEC §66.21 `<engine>` row, the arrow-body mapping steps (1)–(6); §51.0.F.2; ruling
// ruling:user-voice-scrml.md-S487-guarded-edge-given). The body is read the way impl#1 reads it — its
// `splitRuleLines` / `expandAlternation` / rule regex (type-system.ts `parseMachineRules`) are mirrored
// below, since impl#1 does not export them — and a rule impl#1 reads differently from what it says
// (a guard it drops, a line it skips) is refused, never translated to either reading.
// ---------------------------------------------------------------------------

/** impl#1's `splitRuleLines`: a machine body split on `\n` / `;` at bracket depth 0 (strings, comments kept). */
function machineRuleLines(raw) {
  const out = [];
  let cur = "";
  let depth = 0;
  let inStr = null;
  let inLine = false;
  let inBlock = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (inLine) { cur += ch; if (ch === "\n") inLine = false; continue; }
    if (inBlock) { cur += ch; if (ch === "*" && next === "/") { cur += "/"; i++; inBlock = false; } continue; }
    if (inStr) {
      cur += ch;
      if (ch === "\\") { cur += raw[i + 1] ?? ""; i++; continue; }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === "/" && next === "/") { inLine = true; cur += ch; continue; }
    if (ch === "/" && next === "*") { inBlock = true; cur += ch; continue; }
    if (ch === '"' || ch === "'" || ch === "`") { inStr = ch; cur += ch; continue; }
    if (ch === "{" || ch === "(" || ch === "[") { depth++; cur += ch; continue; }
    if (ch === "}" || ch === ")" || ch === "]") { depth--; cur += ch; continue; }
    if ((ch === "\n" || ch === ";") && depth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** impl#1's top-level `|` split (expandAlternation's `splitTopLevelPipe`). */
function machineSplitPipe(s) {
  const out = [];
  let buf = "";
  let pd = 0;
  for (const ch of s) {
    if (ch === "(") { pd++; buf += ch; continue; }
    if (ch === ")") { pd--; buf += ch; continue; }
    if (ch === "|" && pd === 0) { if (buf.trim()) out.push(buf.trim()); buf = ""; continue; }
    buf += ch;
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

/** impl#1's `extractBindingSignature` (the E-ENGINE-016 parity key of one alternative). */
function machineBindingSignature(ref) {
  const p = ref.indexOf("(");
  if (p === -1) return "";
  const c = ref.lastIndexOf(")");
  if (c <= p) return "";
  const raw = ref.slice(p + 1, c).trim();
  return raw ? raw.split(",").map((s) => s.replace(/\s+/g, "").trim()).filter(Boolean).sort().join(",") : "";
}

/**
 * impl#1's `expandAlternation`: `.A | .B => .C given (g)` → one line per (from, to) pair, the suffix
 * (guard / label / effect) copied onto each. `{ lines }`, or `{ e016 }` where impl#1 raises E-ENGINE-016
 * (alternatives on one side binding different names).
 */
function expandMachineAlternation(line) {
  const arrow = line.indexOf("=>");
  if (arrow < 0) return { lines: [line] };
  const lhsRaw = line.slice(0, arrow).trim();
  const rhsRest = line.slice(arrow + 2);
  let suffixStart = rhsRest.length;
  for (let i = 0, pd = 0; i < rhsRest.length; i++) {
    const ch = rhsRest[i];
    if (ch === "(") pd++;
    else if (ch === ")") pd--;
    else if (pd === 0) {
      if (ch === "[" || ch === "{") { suffixStart = i; break; }
      if (rhsRest.slice(i, i + 5) === "given" && (i + 5 >= rhsRest.length || /\s|\(/.test(rhsRest[i + 5]))) { suffixStart = i; break; }
    }
  }
  const rhsVariants = rhsRest.slice(0, suffixStart).trim();
  const suffix = rhsRest.slice(suffixStart).trimStart();
  const lhsParts = machineSplitPipe(lhsRaw);
  const rhsParts = machineSplitPipe(rhsVariants);
  if (lhsParts.length <= 1 && rhsParts.length <= 1) return { lines: [line] };
  if (lhsParts.length === 0 || rhsParts.length === 0) return { lines: [line] };
  for (const parts of [lhsParts, rhsParts]) {
    if (parts.length < 2) continue;
    const sig = parts.map(machineBindingSignature);
    if (sig.some((s) => s !== sig[0])) return { e016: parts.join(" | ") };
  }
  const lines = [];
  for (const l of lhsParts) for (const r of rhsParts) lines.push(suffix ? `${l} => ${r} ${suffix}` : `${l} => ${r}`);
  return { lines };
}

/** impl#1's rule regex (type-system.ts parseMachineRules `ruleMatch`), verbatim. */
const MACHINE_RULE = /^(?:\.|\:\:|\*)\s*([A-Z][A-Za-z0-9_]*|\*)?(?:\(([^)]*)\))?\s*=>\s*(?:\.|\:\:|\*)\s*([A-Z][A-Za-z0-9_]*|\*)?(?:\(([^)]*)\))?\s*(?:given\s*\(([^)]*)\))?\s*(?:\[(\w+)\])?\s*(\{[\s\S]*\})?\s*$/;
/** impl#1's `after <duration>` (§51.12 temporal rule) fragment. */
const MACHINE_AFTER = /\s+after\s+(\$\{[^}]*\}|\d+(?:\.\d+)?)\s*(ms|s|m|h)\s+(?==>)/i;
/** impl#1's fallback readings of a line the full regex refuses: it keeps only the `.From => .To` head. */
const MACHINE_LOOSE = /^(?:(?:\.|::)\w+|\*)\s*=>\s*(?:\.|::)\w+/;

/**
 * Every identifier a guard / effect text MENTIONS (not a `.member`, not an `@cell`), strings and
 * comments skipped. A template literal is read through (its `${…}` may name one): an over-approximation,
 * which only ever refuses more.
 */
function identMentions(text) {
  const out = new Set();
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"' || c === "'") { i = skipString(text, i); continue; }
    if (c === "/" && text[i + 1] === "/") { const e = text.indexOf("\n", i); i = e < 0 ? text.length : e; continue; }
    if (c === "/" && text[i + 1] === "*") { const e = text.indexOf("*/", i + 2); i = e < 0 ? text.length : e + 2; continue; }
    if (/[0-9]/.test(c)) { while (i < text.length && /[\w.]/.test(text[i])) i++; continue; }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i;
      while (j < text.length && /[\w$]/.test(text[j])) j++;
      const before = text.slice(0, i).replace(/\s+$/, "");
      const prev = before[before.length - 1];
      // a spread `...x` READS `x`: only a single `.` is member access (S239 #2280 HIGH-1)
      if ((prev !== "." || before.endsWith("...")) && prev !== "@") out.add(text.slice(i, j));
      i = j;
      continue;
    }
    i++;
  }
  return out;
}

/**
 * True when a guard / effect text MAY hold a regex literal (S239 #2280 HIGH-1): any `/` (not `//`, `/*`)
 * outside a string or comment where a division operand cannot end — text start, an operator or
 * punctuator, `}`, a keyword (`return /x/`), or the `)` of an `if` / `while` / `for` / `with` head. Not a
 * regex lexer: it errs toward "yes", and a yes refuses (`identMentions` reads a regex's quote as a string
 * and its contents as names, so a name inside one would be hidden).
 */
function mayHoldRegexLiteral(text) {
  const KW = /(?:^|[^\w$])(?:return|typeof|instanceof|in|of|new|delete|void|throw|case|do|else|yield|await)$/;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"' || c === "'") { i = skipString(text, i); continue; }
    if (c === "/" && text[i + 1] === "/") { const e = text.indexOf("\n", i); i = e < 0 ? text.length : e; continue; }
    if (c === "/" && text[i + 1] === "*") { const e = text.indexOf("*/", i + 2); i = e < 0 ? text.length : e + 2; continue; }
    if (c === "/") {
      const before = text.slice(0, i).replace(/\s+$/, "");
      const prev = before[before.length - 1];
      if (prev === undefined || !/[\w$)\]]/.test(prev) || KW.test(before)) return true;
      if (prev === ")") {
        // the `)` closes a statement head (`if (c) /re/.test(s)`): find its `(` and the word before it
        let d = 0;
        let k = before.length - 1;
        for (; k >= 0; k--) { if (before[k] === ")") d++; else if (before[k] === "(" && --d === 0) break; }
        if (k < 0 || /(?:^|[^\w$])(?:if|while|for|with)$/.test(before.slice(0, k).replace(/\s+$/, ""))) return true;
      }
    }
    i++;
  }
  return false;
}

/**
 * True when a guard / effect text holds a `\` outside a `'…'` / `"…"` string — an identifier escape
 * (`\u0065vent`), which identMentions reads as another name (S239 #2280 LOW-R2). Coarse: a `\` in a
 * comment refuses too.
 */
function hasCodeBackslash(text) {
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"' || c === "'") { i = skipString(text, i); continue; }
    if (c === "\\") return true;
    i++;
  }
  return false;
}

/** Text with string literals blanked (offsets kept): a comment check that a `//` in a string cannot fool. */
function blankStrings(text) {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"' || c === "'" || c === "`") { const e = skipString(text, i); out += c + " ".repeat(Math.max(0, e - i - 1)); i = e; continue; }
    out += c;
    i++;
  }
  return out;
}

/**
 * The variants of an enum declaration, in order, from impl#1's token-joined `raw` (`{ A ( x : int ) , B }`):
 * `[{ name, fields }]` (`fields` null for a unit variant), or null when a variant is not plain
 * `Name` / `Name(field: T, …)`.
 */
function enumVariantFields(raw) {
  const body = String(raw).replace(/^\s*\{/, "").replace(/\}\s*$/, "");
  const parts = [];
  let depth = 0;
  let cur = "";
  for (const ch of body) {
    if (ch === "(" || ch === "{" || ch === "[") depth++;
    if (ch === ")" || ch === "}" || ch === "]") depth--;
    if ((ch === "," || ch === "\n") && depth === 0) { parts.push(cur); cur = ""; continue; }
    cur += ch;
  }
  parts.push(cur);
  const out = [];
  for (const p of parts.map((s) => s.trim()).filter(Boolean)) {
    const m = p.match(/^([A-Za-z_$][\w$]*)\s*(?:\(([\s\S]*)\))?$/);
    if (!m) return null;
    if (m[2] === undefined) { out.push({ name: m[1], fields: null }); continue; }
    const fields = [];
    let d = 0;
    let f = "";
    const segs = [];
    for (const ch of m[2]) {
      if (ch === "(" || ch === "{" || ch === "[" || ch === "<") d++;
      if (ch === ")" || ch === "}" || ch === "]" || ch === ">") d--;
      if (ch === "," && d === 0) { segs.push(f); f = ""; continue; }
      f += ch;
    }
    segs.push(f);
    for (const s of segs.map((x) => x.trim()).filter(Boolean)) {
      const fm = s.match(/^([A-Za-z_$][\w$]*)\s*:/);
      if (!fm) return null;
      fields.push(fm[1]);
    }
    out.push({ name: m[1], fields: fields.length ? fields : null });
  }
  return out;
}

/**
 * A rule's binding group (`x`, `_, h`, `field: local`) against its variant, read as impl#1's
 * `resolveRuleBindings` reads it, and written the §51.0.B.1 / §18.7 way: a positional group shorter
 * than the payload padded with `_` (§18.7 arity). `{ text, locals }` or `{ refuse }`.
 */
function machineBinding(raw, v, side) {
  if (!v.fields) return { refuse: `\`.${v.name}\` is a unit variant and the rule binds a payload on it (${side} side) — impl#1 raises E-ENGINE-015` };
  const parts = raw.split(",").map((s) => s.trim()).filter((s) => s.length > 0);
  if (parts.length === 0) return { refuse: `an empty binding group on \`.${v.name}\` (${side} side)` };
  const named = parts.map((p) => p.includes(":"));
  if (named.some(Boolean) && !named.every(Boolean)) return { refuse: `a binding group on \`.${v.name}\` mixes positional and named bindings (§18.7: E-TYPE-021 in the §66 form)` };
  const locals = new Set();
  const norm = [];
  for (const p of parts) {
    const [f, l] = p.includes(":") ? p.split(":").map((s) => s.trim()) : [null, p];
    if (f !== null && !v.fields.includes(f)) return { refuse: `\`.${v.name}\` has no payload field \`${f}\` (${side} side) — impl#1 raises E-ENGINE-015` };
    if (!/^[A-Za-z_$][\w$]*$/.test(l)) return { refuse: `binding \`${p}\` on \`.${v.name}\` is not a plain local name` };
    if (l !== "_") locals.add(l);
    norm.push(f === null ? l : `${f}: ${l}`);
  }
  if (!named[0]) {
    if (norm.length > v.fields.length) return { refuse: `more positional bindings on \`.${v.name}\` than it has payload fields (${side} side) — impl#1 raises E-ENGINE-015` };
    while (norm.length < v.fields.length) norm.push("_");
  }
  return { text: `(${norm.join(", ")})`, locals };
}

/**
 * Translate a machine body (steps (1)–(5)): the state-children, in the enum's variant order, as text
 * lines (child lines indented by 4 relative to their state-child), or `{ refuse }`.
 */
function translateMachineBody(rulesRaw, variants) {
  const refuse = (reason) => ({ refuse: reason });
  const vmap = new Map(variants.map((v) => [v.name, v]));
  const pairs = [];
  const seen = new Set();
  for (const line of machineRuleLines(rulesRaw)) {
    if (line.startsWith("//") || /\/\/|\/\*/.test(blankStrings(line))) {
      return refuse("a comment in the machine body — a state-child has no place that keeps it beside its rule; move it out or drop it by hand");
    }
    if (MACHINE_AFTER.test(line)) return refuse(`a §51.12 temporal rule (\`${line}\`) — its §66 spelling (\`<onTimeout>\`, §51.0.M) is not one of the §66.21 mapping steps`);
    const ex = expandMachineAlternation(line);
    if (ex.e016) return refuse(`\`${ex.e016}\`: alternatives binding different names — impl#1 raises E-ENGINE-016 (the expanded §66 edges would compile)`);
    for (const l of ex.lines) {
      const m = l.match(MACHINE_RULE);
      if (!m) {
        if (MACHINE_LOOSE.test(l)) return refuse(`impl#1 does not read \`${l}\` as written: it keeps only the \`.From => .To\` head and drops the rest (an unparenthesized \`given\`, a guard holding parentheses, …) — translated, one reading or the other would change`);
        return refuse(`impl#1 skips \`${l}\` (it reads no transition from it)`);
      }
      const [, from, fromB, to, toB, guard, label, effect] = m;
      if (!from || from === "*" || !to || to === "*") return refuse(`a wildcard rule (\`${l}\`) — not one of the §66.21 mapping steps (a struct \`* => * given (self.…)\` is step (7), the §66.13.5 invariant)`);
      for (const v of [from, to]) if (!vmap.has(v)) return refuse(`\`.${v}\` is not a variant of the governed enum — impl#1 raises E-ENGINE-004`);
      const key = `${from}\u0000${to}`;
      if (seen.has(key)) return refuse(`\`.${from} => .${to}\` is written twice — one \`rule=\` target carries one guard (§51.0.F.2 rule 3, E-ENGINE-014): merge them by hand (\`given (p || q)\`)`);
      seen.add(key);
      if (guard !== undefined && !guard.trim()) return refuse(`an empty guard in \`${l}\``);
      // a template literal is not lexed: a quote, `//` or `/*` in its text hid every later name from
      // identMentions and mayHoldRegexLiteral — refused coarsely, before either reads it (S239 #2280 HIGH-R1)
      if ((guard !== undefined && guard.includes("`")) || (effect !== undefined && effect.includes("`"))) {
        return refuse(`\`${l}\` holds a template literal — the names a guard or effect reads are not read through one (a quote, \`//\` or \`/*\` in its text hides the names after it), so the refusals below cannot be checked`);
      }
      // a `\` outside a string is an identifier escape (`\u0065vent` is `event`): the names read are not
      // the names written (S239 #2280 LOW-R2)
      if ((guard !== undefined && hasCodeBackslash(guard)) || (effect !== undefined && hasCodeBackslash(effect.slice(1, -1)))) {
        return refuse(`\`${l}\` holds a \`\\\` outside a string (an identifier escape) — the names a guard or effect reads are not read through one, so the refusals below cannot be checked`);
      }
      if ((guard !== undefined && mayHoldRegexLiteral(guard)) || (effect !== undefined && mayHoldRegexLiteral(effect.slice(1, -1)))) {
        return refuse(`\`${l}\` may hold a regex literal — the names a guard or effect reads are not read through one (a quote inside it reads as a string), so the refusals below cannot be checked`);
      }
      // §51.0.F.1 / §51.0.F.2 rule 5: under §66 a self-write is a no-op that evaluates no guard and fires
      // no `<onTransition>` — a self rule's guard, effect or binding would silently stop applying
      if (from === to && (guard !== undefined || effect !== undefined || fromB !== undefined || toB !== undefined)) {
        return refuse(`a self rule \`${l}\` with a guard, an effect or a binding group — impl#1 (§51.3.3) evaluates it on a self-write, which §66 makes a no-op that evaluates no guard and fires no \`<onTransition>\` (§51.0.F.1, §51.0.F.2 rule 5); a bare \`.${from} => .${to}\` translates`);
      }
      pairs.push({ l, from, fromB, to, toB, guard: guard === undefined ? null : guard.trim(), label: label ?? null, effect: effect === undefined ? null : effect.slice(1, -1).trim() });
    }
  }
  const children = [];
  for (const v of variants) {
    const ps = pairs.filter((p) => p.from === v.name);
    let opener = null;
    for (const p of ps) {
      if (p.fromB === undefined) continue;
      const b = machineBinding(p.fromB, v, "from");
      if (b.refuse) return refuse(b.refuse);
      p.fromParsed = b;
      if (!opener) opener = b;
      else if (opener.text !== b.text) {
        return refuse(`rules from \`.${v.name}\` bind its payload as ${opener.text} and ${b.text} — §66.21 step (4) gives the state-child ONE opener binding and renames within each guard; that rename is not built in this rule`);
      }
    }
    const targets = [];
    const hooks = [];
    for (const p of ps) {
      const reads = new Set([...identMentions(p.guard ?? ""), ...identMentions(p.effect ?? "")]);
      if (opener && !p.fromParsed) {
        const hit = [...opener.locals].find((x) => reads.has(x));
        if (hit) return refuse(`\`.${v.name}\`'s opener binding \`${hit}\` (another rule's From-side group) would shadow the \`${hit}\` that \`${p.l}\` reads`);
      }
      let toPart = "";
      let toLocals = new Set();
      if (p.toB !== undefined) {
        const b = machineBinding(p.toB, vmap.get(p.to), "to");
        if (b.refuse) return refuse(b.refuse);
        toPart = b.text;
        toLocals = b.locals;
        if (opener) {
          const clash = [...toLocals].find((x) => opener.locals.has(x));
          if (clash) return refuse(`\`${p.l}\` binds \`${clash}\` on both sides`);
        }
      }
      if (p.guard !== null) {
        const g = identMentions(p.guard);
        if (g.has("self")) return refuse(`the guard of \`${p.l}\` reads \`self\` — not bound in a §66 edge guard (§51.0.F.2 rule 6; a struct \`self\` guard is the §66.13.5 invariant, step (7))`);
        if (g.has("event")) return refuse(`the guard of \`${p.l}\` reads \`event\` — not in scope in a §66 edge guard (§51.0.F.2 rule 6, §51.6)`);
      }
      if (p.effect) {
        const e = identMentions(p.effect);
        if (e.has("event")) return refuse(`(b) the effect of \`${p.l}\` reads \`event\` (§51.6), which no §66 hook spelling has (§66.21 non-mapping shape (b))`);
        const fromLocals = opener ? opener.locals : new Set();
        const readsTo = [...toLocals].some((x) => e.has(x));
        const readsFrom = [...fromLocals].some((x) => e.has(x));
        if (readsTo && readsFrom) return refuse(`(a) the effect of \`${p.l}\` reads both a From-side and a To-side binding — no §66 hook sees both payloads (§66.21 non-mapping shape (a))`);
        if (readsTo) return refuse(`the effect of \`${p.l}\` reads a To-side binding — step (5) puts the effect in \`<${p.from}>\`, whose \`to=\` hook sees only the From payload`);
      }
      if (p.toB !== undefined && p.guard === null) {
        return refuse(`\`${p.l}\` binds the To-side payload on an unguarded rule — §51.0.F.2 rule 8 writes a target-binding only on a guarded target (where a guard reads it)`);
      }
      targets.push({ text: `.${p.to}${toPart}${p.guard !== null ? ` given (${p.guard})` : ""}${p.label ? ` [${p.label}]` : ""}`, guarded: p.guard !== null });
      if (p.effect) hooks.push(`<onTransition to=.${p.to}>\${ ${p.effect} }</>`);
    }
    let attr = "";
    if (targets.length === 1 && !targets[0].guarded) attr = ` rule=${targets[0].text}`;
    else if (targets.length > 0) attr = ` rule=(${targets.map((t) => t.text).join(" | ")})`;
    const head = `<${v.name}${opener ? opener.text : ""}${attr}`;
    children.push(hooks.length ? [`${head}>`, ...hooks.map((h) => `    ${h}`), "</>"] : [`${head}/>`]);
  }
  return { children };
}

/**
 * @param {string} source
 * @param {{ filePath?: string, entry?: boolean, auxSources?: Record<string,string>, rules?: string[], verify?: boolean }} [opts]
 *   entry       the file is an application entry (program-wrap / program-move apply). Default true.
 *   auxSources  sibling files (path → source) consulted for enum declarations, and written beside
 *               the file for the verify compile.
 *   scanSources further files (path → source) read only for writes to this file's cells.
 *   rules       restrict to a subset of S66_RULES (default: all).
 *   inPlaceClean the caller (the `scrml fix` CLI gate) compiled the file in place, clean: a rule's
 *               scratch compile that errors then reports "the scratch compile diverges", not
 *               "does not compile" (fix-verify-shared.js `scratchRefusalReason`).
 *   allowNonCompiling  do not refuse pre-migrate / the structural rules on a file that does not
 *               compile (S464 ruling) — for a caller that twins files which fail to compile BY
 *               DESIGN (scripts/bootstrap-conformance.ts: the conformance error cases). The CLI
 *               never sets it.
 *   wrapPageRoot  program-wrap an entry whose root is `<page>` (S475 ruling) — for the twin
 *               generator, where each case is a whole program. The CLI never sets it: in a
 *               project a `<page>` root is a route file, and stays unwrapped (reported).
 *   loopInterim  the loop rules write the INTERIM impl#1-compilable heads `for (; cond; )` / `for (;;)`
 *               (fix-loops.js `interim`; PA decision S481, the self-host) instead of `for (cond)` / `for {}`.
 *   verify     compile the structural-only rewrite with impl#1 and withdraw it unless the diagnostic
 *               codes are unchanged (default true).
 * @returns {{ output: string, changed: boolean, applied: Array<{rule:string,line:number,detail:string}>,
 *             blockers: Array<{rule:string,line:number,reason:string,snippet:string}> }}
 */
export function fixS66(source, opts = {}) {
  try {
    return fixS66Unguarded(source, opts);
  } catch (e) {
    // s489-fix-s66-fu2 (#2346 r1): input nested deeper than the walkers' recursion can follow (~7,000-deep
    // markup in a project / scanned file: a tree impl#1 builds, then a walker over it overflows the stack)
    // threw a RangeError out of the tool. Fail closed: the file is left untouched and refused with the reason.
    if (!(e instanceof RangeError)) throw e;
    const why = String(e && e.message ? e.message : e).split("\n")[0];
    return {
      output: source, changed: false, applied: [], infos: [],
      blockers: [{ rule: "parse", line: 0, reason: `the file or a project file is nested too deep for the tool to read (${why}) — nothing rewritten`, snippet: "" }],
    };
  }
}

function fixS66Unguarded(source, opts = {}) {
  const filePath = opts.filePath ?? "input.scrml";
  const entry = opts.entry !== false;
  const enabled = new Set(opts.rules ?? S66_RULES);
  /** Any §66 declaration rule on: legacy-declaration blockers are reported only then. */
  const declMode = S66_DECL_RULES.some((r) => enabled.has(r));
  const applied = [];
  const blockers = [];
  // impl#1's full compile of a text of this file (compiledReading), once per text: the tape grants' compile check
  // (tapeProgramRefusal) and the structural rules' verify read the same final text
  const readingMemo = new Map();
  const compiledReadingOf = (text) => {
    if (!readingMemo.has(text)) readingMemo.set(text, compiledReading(filePath, text, opts.auxSources));
    return readingMemo.get(text);
  };

  let src = source;
  if (enabled.has("pre-migrate")) {
    // The older rules are text rewrites; comments are masked first so prose in a comment
    // (`// was <machine>`) is never rewritten.
    const masked = maskComments(src);
    const pm0 = applyMigrations(masked.text);
    const pm = { ...pm0, rewritten: masked.restore(pm0.rewritten) };
    pm.changed = pm.rewritten !== src;
    if (pm.changed) {
      // The older migrate rules are verified the same way as the structural ones: impl#1 must read
      // the migrated file with the same codes, aside from the codes those rules exist to clear (incl.
      // E-DEPRECATED-001, the hard error impl#1 now raises on `<machine>`).
      const PM_LINTS = new Set(["W-WHITESPACE-001", "W-DEPRECATED-001", "E-DEPRECATED-001", "W-PURE-DEPRECATED", "W-CONST-AT-DEPRECATED"]);
      const strip = (cs) => cs && cs.filter((c) => !PM_LINTS.has(c));
      const ra = opts.verify === false ? null : compiledReading(filePath, src, opts.auxSources);
      const rb = opts.verify === false ? null : compiledReading(filePath, pm.rewritten, opts.auxSources);
      const a = opts.verify === false ? [] : strip(ra?.codes ?? null);
      const b = opts.verify === false ? [] : strip(rb?.codes ?? null);
      // S464 ruling: not verifiable on a file that does not compile. The migrations exist to clear
      // E-DEPRECATED-001 (impl#1's hard error on `<machine>`), so the original may carry that and no
      // other error, and the migrated file must then compile — "same codes" alone would be vacuous.
      const otherErrs = (ra?.errs ?? []).filter((c) => c !== "E-DEPRECATED-001");
      if (!opts.allowNonCompiling && ra && otherErrs.length > 0) {
        blockers.push({ rule: "pre-migrate", line: 0, reason: `${scratchRefusalReason(otherErrs, filePath, src, opts.inPlaceClean)} — not applied`, snippet: "" });
      } else if (!opts.allowNonCompiling && rb && rb.errs.length > 0) {
        blockers.push({ rule: "pre-migrate", line: 0, reason: `the migrated file does not compile (impl#1 reports ${rb.errs.join(", ")} after the rewrite) — not applied`, snippet: "" });
      } else if (a && b && a.join() === b.join()) {
        src = pm.rewritten;
        applied.push({ rule: "pre-migrate", line: 0, detail: JSON.stringify(pm.migrations) });
      } else {
        blockers.push({ rule: "pre-migrate", line: 0, reason: "the chained `scrml migrate` rewrites change impl#1's reading of this file — not applied", snippet: "" });
      }
      // S466 r2 N1: the original carries E-DEPRECATED-001, a FRONT-END error that stops the compile
      // before any later check — the file was let through only because pre-migrate clears it. If
      // pre-migrate did not apply, nothing has shown the file compiles: no later rule runs on it.
      if (!opts.allowNonCompiling && ra && ra.errs.includes("E-DEPRECATED-001") && src === source) {
        return { output: source, changed: false, applied: [], blockers, infos: [] };
      }
    }
  }

  if (enabled.has("arm-pipe")) {
    // §19.4.5 / §51.0.S.2.3 (S452) — `|`-led `!{}` and message arms → §18.2 match arms. Chained
    // like pre-migrate: its own structural location + verification (commands/fix-arm-pipe.js);
    // a file it cannot verify is left untouched and reported.
    const ap = fixArmPipe(src, { filePath, auxSources: opts.auxSources, verify: opts.verify, inPlaceClean: opts.inPlaceClean });
    if (ap.changed) src = ap.output;
    applied.push(...ap.applied);
    blockers.push(...ap.blockers);
  }


  /** INFO lines (not blockers): client-server-call's "callers no longer abort", sql-failable's "a failure used to throw". */
  const infos = [];
  if (enabled.has("client-server-call")) {
    // §19.9.10 (S454 F8) — an unhandled client call of a server function → a local `.Transport`
    // handler. Chained like arm-pipe: its own location (Route Inference + AST) + per-file gate.
    const cs = fixClientServerCall(src, { filePath, auxSources: opts.auxSources, verify: opts.verify, inPlaceClean: opts.inPlaceClean, entry });
    if (cs.changed) src = cs.output;
    applied.push(...cs.applied);
    blockers.push(...cs.blockers);
    infos.push(...cs.infos);
  }
  if (enabled.has("sql-failable")) {
    // §19.8.3 (S451 R11) — an unhandled `?{}` outside a `!` function → the superseded silent
    // meaning written out. Chained like client-server-call: its own location + per-file gate.
    const sf = fixSqlFailable(src, { filePath, auxSources: opts.auxSources, verify: opts.verify, inPlaceClean: opts.inPlaceClean });
    if (sf.changed) src = sf.output;
    applied.push(...sf.applied);
    blockers.push(...sf.blockers);
    infos.push(...sf.infos);
  }
  if (enabled.has("is-some")) {
    // §42.2.2a / §55.1 (S462) — `is some` → `is given`. Chained after sql-failable (the handler rules keep their place right after arm-pipe); like arm-pipe: its own structural
    // location + verification (commands/fix-is-some.js); a file it cannot verify is left untouched
    // and reported.
    const is = fixIsSome(src, { filePath, auxSources: opts.auxSources, verify: opts.verify, inPlaceClean: opts.inPlaceClean });
    if (is.changed) src = is.output;
    applied.push(...is.applied);
    blockers.push(...is.blockers);
  }

  if (enabled.has("given-presence")) {
    // §42.2.3 / §63 (S462) — the in-place `given` presence guard / `given x :>` arm → the S460 a′
    // presence test. Chained like arm-pipe: its own structural location + per-site verification
    // (commands/fix-given-presence.js); a site it cannot verify is left untouched and reported.
    const gp = fixGivenPresence(src, { filePath, auxSources: opts.auxSources, verify: opts.verify, inPlaceClean: opts.inPlaceClean });
    if (gp.changed) src = gp.output;
    applied.push(...gp.applied);
    blockers.push(...gp.blockers);
  }

  if (enabled.has("variant-colons")) {
    // §14.5 / §63 (S482, ruling:user-voice-scrml.md-S482-deprecate-colons) — the deprecated `::`
    // enum variant access → `.`. Chained like is-some: its own location (impl#1's splitter +
    // tokenizer) + per-file verify (commands/fix-variant-colons.js); a site it cannot verify is left
    // untouched and reported.
    const vc = fixVariantColons(src, { filePath, auxSources: opts.auxSources, verify: opts.verify, inPlaceClean: opts.inPlaceClean, allowNonCompiling: opts.allowNonCompiling });
    if (vc.changed) src = vc.output;
    applied.push(...vc.applied);
    blockers.push(...vc.blockers);
  }

  if (enabled.has("stmt-semi") || enabled.has("arm-comma")) {
    // S469 dpa-073 F1 / F2 / F3 / F5 (S480 Track M step 1) — the `;` statement terminator and the
    // `,` arm separator, inserted at impl#1-legacy's statement / arm boundaries. Chained last of the
    // text rules: its verify compiles the file with impl#1 (identical artifacts), which the §66
    // declaration rules below make impossible (impl#1 does not compile their output).
    // commands/fix-terminators.js.
    const tr = fixTerminators(src, {
      filePath, auxSources: opts.auxSources, verify: opts.verify, inPlaceClean: opts.inPlaceClean,
      allowNonCompiling: opts.allowNonCompiling, rules: ["stmt-semi", "arm-comma"].filter((r) => enabled.has(r)),
    });
    if (tr.changed) src = tr.output;
    applied.push(...tr.applied);
    blockers.push(...tr.blockers);
  }

  // S469 loops ruling (S481 Track M step 2) — `while (c)` → `for (c)`, `do … while (c)` → the
  // body-first `for { … }` (§49.4.1 / §49.3.6). Planned and verified here, on the impl#1-readable
  // text (its verify compiles impl#1-readable heads, commands/fix-loops.js), but APPLIED with the
  // other edits at the end: its output is a head impl#1 does not compile, so the structural verify
  // below must not see it.
  let loopEdits = [];
  if (LOOP_RULES.some((r) => enabled.has(r))) {
    const lr = fixLoops(src, {
      filePath, auxSources: opts.auxSources, verify: opts.verify, inPlaceClean: opts.inPlaceClean,
      allowNonCompiling: opts.allowNonCompiling, rules: LOOP_RULES.filter((r) => enabled.has(r)), interim: opts.loopInterim === true,
    });
    loopEdits = lr.edits;
    applied.push(...lr.applied);
    blockers.push(...lr.blockers);
  }

  // §6.8.4 `reset-on=[…]` (S487 item 2): impl#1 READS the file with each grammar-exact `reset-on=`
  // attribute of a declaration opener blanked (`rd` — every offset the same as `src`), so the legacy
  // declaration that carries it surfaces; the declaration site is still read from `src`, so the
  // attribute is carried into the §66 opener verbatim. `src` is what is written.
  const resetOn = declMode ? resetOnAttrs(src) : { attrs: [], bad: [], dup: [] };
  const rd = resetOn.attrs.length > 0 ? blankSpans(src, resetOn.attrs) : src;

  // The same memoized front-end reading moduleEdges / the CLI's project walk use (one parse per file).
  let ast = frontEndMemo(filePath, rd)?.ast ?? null;
  if (!ast) try {
    ast = parseAst(filePath, rd);
  } catch (e) {
    blockers.push({ rule: "parse", line: 0, reason: `impl#1 front end threw: ${String(e?.message ?? e).split("\n")[0]}`, snippet: "" });
    return { output: source, changed: false, applied: [], blockers, infos };
  }
  if (!ast) {
    blockers.push({ rule: "parse", line: 0, reason: "impl#1 front end built no AST", snippet: "" });
    return { output: source, changed: false, applied: [], blockers, infos };
  }

  // The project: every other file (aux / resolved imports). Its ASTs feed the enum lookup AND the
  // write set — a component in another file can write this file's cell (an ambient `@count`).
  const project = Object.entries(opts.auxSources ?? {}).filter(([p]) => absKey(filePath, p) !== resolve(filePath));
  // scanSources: further files read ONLY for writes (the CLI passes the rest of the target tree).
  const projKeys = new Set(project.map(([q]) => absKey(filePath, q)));
  const scanOnly = Object.entries(opts.scanSources ?? {}).filter(([p]) => absKey(filePath, p) !== resolve(filePath) && !projKeys.has(absKey(filePath, p)));
  const auxAsts = [];
  const projectAsts = []; // parallel to `project` (null where impl#1 built no AST)
  let projectUnknown = false; // a file we cannot read for writes: every cell is then `let`
  for (const [p, s] of project) {
    const a = parseAstMemo(p, s);
    projectAsts.push(a);
    if (a) auxAsts.push(a); else projectUnknown = true;
  }
  const scanAsts = [];
  const scanOnlyAsts = []; // parallel to `scanOnly`
  for (const [p, s] of scanOnly) {
    const a = parseAstMemo(p, s);
    scanOnlyAsts.push(a);
    if (a) scanAsts.push(a); else projectUnknown = true;
  }
  // The import graph, AS IMPL#1 READS IT (moduleEdges: impl#1's front end + its module resolver).
  // A file impl#1 cannot read, an import it cannot resolve, or an edge to a file outside the
  // project hides a file that may write a cell → every cell is `let` (S239 re-review r4).
  const known = new Set([resolve(filePath), ...project.map(([p]) => absKey(filePath, p))]);
  const unextracted = [];
  // For the USES of a cell (S486 int-vs-number decision) the question is narrower: can a file the tool
  // does not read use the cell? A front-end error in a readable file hides no file unless its text
  // could hold an import / `use` / re-export (a coarse text superset — a false hit only refuses more);
  // an unreadable file, an unresolved import or an edge outside the project does.
  let usesUnknown = projectUnknown;
  for (const [p, s] of [[filePath, rd], ...project]) {
    const base = p === filePath ? resolve(filePath) : absKey(filePath, p);
    const me = moduleEdges(base, s);
    if (!me.ok || me.unresolved.length > 0) {
      unextracted.push(`${relative(dirname(resolve(filePath)), base) || basename(base)}: ${me.unresolved.join(", ") || "unreadable"}`);
      const frontEndOnly = me.unresolved.length > 0 && me.unresolved.every((u) => u.startsWith("front end "));
      if (!frontEndOnly || IMPORT_TEXT.test(s ?? "")) usesUnknown = true;
    }
    for (const target of me.edges) if (!known.has(target)) { unextracted.push(`${relative(dirname(resolve(filePath)), base) || basename(base)}: import of ${target} is outside the project`); usesUnknown = true; }
  }
  if (unextracted.length > 0) projectUnknown = true;
  const enumPayloads = new Map();
  const enums = collectEnums([ast, ...auxAsts], enumPayloads);
  const block = (rule, off, reason) => {
    const ls = src.lastIndexOf("\n", off - 1) + 1;
    const le = src.indexOf("\n", off);
    blockers.push({ rule, line: lineOf(src, off), reason, snippet: src.slice(ls, le === -1 ? src.length : le).trim().slice(0, 120) });
  };

  const topNodes = Array.isArray(ast.nodes) ? ast.nodes : [];
  const programs = topNodes.filter((n) => n.kind === "markup" && n.tag === "program");
  const program = programs.length === 1 ? programs[0] : null;
  /**
   * Is this node in an ITEM position — the file root, the single top-level program's body, or (only
   * through such bodies) a `<channel>` / `<page>` / `<db>` / `<theme>` body? SPEC §66.2.5 (S469, O61):
   * declarations are items in "a program body …, a declaration body, and *(S469, O61)* a `<db>`,
   * `<channel>`, `<page>` or `<theme>` body (scoped to and owned by the block, readable program-wide)";
   * O38 RULED S486 (ruling:user-voice-scrml.md-S486-o38-item-position): program and page bodies are
   * item positions. Any other enclosing markup (`<div>`, `<span>`, an element's `renders`) is a
   * free-text body (§4.18.1) — a declaration there stays reported.
   */
  const atDepth0 = (stack) => {
    const markups = stack.filter((a) => a.kind === "markup");
    return markups.every((m) => m === program || ITEM_BODY_TAGS.has(m.tag));
  };
  /**
   * Is this node inside a `${ … }` logic block that unwrap-logic does not unwrap (S239 r1 MED-1)?
   * Only a block that is a direct child of the program (or sits at a file root outside every markup /
   * state node — the program-wrap / program-move case) is unwrapped and split, with its S480 seed-order
   * check; one in a `<page>` / `<channel>` / `<db>` / `<theme>` body is not, and a §66 opener left inside
   * a `${}` is forbidden (S480: "a §66 cell declaration may not stand inside a `${}` logic block").
   */
  const unsplitLogicAt = (stack) => stack.findIndex((a, i) => a.kind === "logic" && !a._synthetic
    && stack[i - 1] !== program && stack.slice(0, i).some((x) => x.kind === "markup" || x.kind === "state"));
  const inUnsplitLogic = (stack) => unsplitLogicAt(stack) >= 0;
  // Where that `${}` stands, named for the report (S239 r1 NIT: the reason named page / channel / db /
  // theme even for a `${}` nested under an `if`, or one in a `< session>` state block).
  const unsplitLogicWhere = (stack) => {
    const i = unsplitLogicAt(stack);
    const p = stack[i - 1];
    if (p?.kind === "markup" && typeof p.tag === "string") return `inside a \`<${p.tag}>\` body`;
    if (p?.kind === "state") return `inside a \`< ${p.stateType ?? "…"}>\` state block`;
    return `nested inside ${p?.kind ? `an \`${p.kind}\` node` : "another construct"} (not one of the program's own top-level \`\${}\` blocks)`;
  };

  // ---- collect the legacy sites --------------------------------------------------------------
  const decls = [];   // { node, stack }
  const engines = []; // { node, stack }
  const edits = [...loopEdits];   // { start, end, text, rule, detail }
  const tagUses = new Map(); // tag name → first offset (render-by-tag detection)
  // A `^{}` meta block can write any cell at runtime: in ANY file whose writes this decision reads
  // (the fixed file, its import closure, the scanned target files) it makes every cell `let` /
  // int-unknown (S239 re-review r5 — was the fixed file only). Additional fail-closed only.
  const hasMeta = [src, ...project.map(([, s]) => s), ...scanOnly.map(([, s]) => s)].some((s) => typeof s === "string" && /\^\{/.test(s));
  // For the USES of a cell (S486): a `^{}` in the file or its import closure, or in a scanned file that
  // impl#1 reads as importing this one (or cannot read); an unrelated file of the target tree reads no
  // cell here.
  const importsThis = (p, s) => {
    const me = moduleEdges(absKey(filePath, p), s);
    if (me.edges.includes(resolve(filePath))) return true;
    // what impl#1 could not read: a front-end error hides an import only where import text exists
    const frontEndOnly = me.unresolved.every((u) => u.startsWith("front end "));
    return me.unresolved.length > 0 && (!frontEndOnly || IMPORT_TEXT.test(s));
  };
  const usesMeta = [src, ...project.map(([, s]) => s)].some((s) => typeof s === "string" && /\^\{/.test(s))
    || scanOnly.some(([p, s]) => typeof s === "string" && /\^\{/.test(s) && importsThis(p, s));
  const markupStarts = new Set();
  // A `reset-on=` outside §6.8.4's grammar ("'reset-on=' '[' '@' identifier (',' '@' identifier)* ']'"):
  // its declaration is not read, and it is reported for what it is.
  for (const off of resetOn.bad) {
    block(src.lastIndexOf("const", off) > src.lastIndexOf("\n", off) ? "const-cell" : "rhs-decl", off,
      "`reset-on=` value outside §6.8.4's grammar (`reset-on=[@a, @b]` — `@`-names only, or `[]`): the declaration is not read, left untouched");
  }
  // A `reset-on=` written twice on one opener: §6.8.4's `reset-on-attr` is ONE list per declaration
  // (S239 #2254 NIT-3) — reported once per opener, at its `<`.
  for (const lt of resetOn.dup) {
    block(src.lastIndexOf("const", lt) > src.lastIndexOf("\n", lt) ? "const-cell" : "rhs-decl", lt,
      "`reset-on=` written more than once on one opener — §6.8.4's grammar has one `reset-on=[@a, @b]` list per declaration: the declaration is not read, left untouched");
  }

  /**
   * Is a declaration at FILE SCOPE (SPEC §7.6; §66.2.5: a `<page>` / `<channel>` / `<db>` / `<theme>`
   * body cell is "readable program-wide")? An item position, outside every compound cell, function,
   * engine and component body.
   */
  const fileScopeAt = (stack) => atDepth0(stack)
    && !stack.some((a) => a.kind === "state-decl" || a.kind === "function-decl" || a.kind === "engine-decl" || a.kind === "component-def");
  /**
   * The NAME SCOPE a node is in (S488 Q6, ruling:user-voice-scrml.md-S488-s487-qs-your-recs, owner-delegated:
   * "a nested `<program>` is its own name scope for E-NAME-COLLIDES-STATE and E-SCOPE-010" — §4.12.1 /
   * §43.3 "fully isolated"): its innermost enclosing NESTED `<program>` node, or the file root. A number —
   * 0 for the file root, else one id per nested `<program>` node. S488 r1 HIGH-2: only a `<program>` that
   * has an enclosing `<program>` opens a scope — the OUTERMOST `<program>` is the file's own and shares
   * scope 0 with the file root (a cell at the root beside an import / `const` / local / duplicate inside the
   * outermost `<program>` is one scope, as before Q6). A file with two top-level `<program>`s reads both as
   * scope 0 — that only refuses more.
   */
  const unitIds = new Map(); // program node → id
  const unitOfNode = (p) => {
    if (!p) return 0;
    if (!unitIds.has(p)) unitIds.set(p, unitIds.size + 1);
    return unitIds.get(p);
  };
  const isProgramNode = (a) => a && a.kind === "markup" && a.tag === "program";
  const unitAt = (stack) => {
    let inner = null, depth = 0;
    for (const a of stack) if (isProgramNode(a)) { depth++; inner = a; }
    return depth >= 2 ? unitOfNode(inner) : 0;
  };
  /**
   * A §66 cell opener impl#1's tree holds as a markup element (`<s="b"/>`, `<s:int=1/>`, `let <s/>`)
   * at file scope — a declaration of `s`, not a use of the tag. offset → name.
   */
  const s66FileOpeners = new Map(); // offset → { name, unit }
  const isS66CellOpener = (n, off) => {
    const at = off + 1 + n.tag.length;
    if (src.slice(off, at) !== `<${n.tag}`) return false;
    if (src[at] === ":" || src[at] === "=") return true;
    return src.startsWith("/>", at) && /\b(?:let|const)[ \t]+$/.test(src.slice(src.lastIndexOf("\n", off - 1) + 1, off));
  };

  walkAst(ast, (n, stack) => {
    const off = n.span?.start ?? 0;
    if (n.kind === "markup" && typeof n.tag === "string" && n.span && isS66CellOpener(n, off) && fileScopeAt(stack)) {
      markupStarts.add(off);
      s66FileOpeners.set(off, { name: n.tag, unit: unitAt(stack) });
      return;
    }
    if (n.kind === "state-decl" && n.structuralForm && !n._isReactiveAssign) decls.push({ node: n, stack: [...stack] });
    else if (n.kind === "engine-decl") engines.push({ node: n, stack: [...stack] });
    else if (n.kind === "component-def" && declMode) block("component-const", off, "component `const X = <root …>` (structural rewrite — §66.15; hand-migrate)");
    else if (n.kind === "theme-decl" && declMode) block("theme-body", off, "`<theme>` body (§66.17 — blocked on O17)");
    else if (n.kind === "export-decl" && declMode && typeof n.raw === "string" && /^export\s+(const\s+)?</.test(n.raw)) block("rhs-decl", off, "exported cell (cross-file write set unknown — §66.14)");
    else if (n.kind === "markup" && typeof n.tag === "string") {
      markupStarts.add(off);
      if (!tagUses.has(n.tag)) tagUses.set(n.tag, off);
    }
  });

  const cellNames = new Set(decls.map((d) => d.node.name));
  // ---- a duplicated file-scope cell name (SPEC §7.6) --------------------------------------------
  // §7.6: "A file-scope name is bound once in its file, whatever it names (S473). … two declarations of
  // one name — SHALL be a compile error (E-SCOPE-010: duplicate binding in file scope). A program cell
  // (`<count:int=0/>`) is a file-scope binding too (§7.6.1)." The file does not compile whichever
  // declaration is rewritten, so the tool names the real problem — ONE blocker per name — and leaves
  // EVERY declaration of it untouched (S239 #2254 r2 NIT-R2): never half legacy / half §66, and a
  // rewritten one would vanish from impl#1's tree (a §66 opener is markup to it), so run 2 would read
  // the name as declared once and decide differently from run 1.
  // keyed by name SCOPE too (S488 Q6: a nested `<program>` is its own — `unitAt`): `${unit}\0${name}`
  const scopeDecls = new Map(); // key → { name, unit, offs: [offset] }
  const addScope = (name, off, unit) => {
    const key = `${unit}\0${name}`;
    const e = scopeDecls.get(key) ?? { name, unit, offs: [] };
    e.offs.push(off);
    scopeDecls.set(key, e);
  };
  for (const { node, stack } of decls) if (fileScopeAt(stack)) addScope(node.name, node.span?.start ?? 0, unitAt(stack));
  for (const [off, { name, unit }] of s66FileOpeners) if (cellNames.has(name)) addScope(name, off, unit);
  // An IMPORTED name is a file-scope binding too: §7.6 (S474) "a file that imports a name and also
  // declares it is E-SCOPE-010 (the import-vs-local rule above, whatever the import's source)" — a cell
  // named like any name this file's imports bind (a named import's LOCAL name, an alias included; a
  // default import; a namespace import `* as v`, ruled S475 — `importBoundNames`) is a duplicate.
  // (A same-named cell in another file, not imported, is that file's own: names are per file, S474.)
  const importOffs = new Set();
  walkAst(ast, (n, stack) => {
    if (n.kind !== "import-decl") return;
    for (const local of new Set(importBoundNames(n))) {
      if (!cellNames.has(local)) continue;
      const off = n.span?.start ?? 0;
      importOffs.add(off);
      // (an import impl#1 hoists to the file's `imports` is reached there first: the file root's scope —
      // a nested program's import is then read as the root's, which only refuses more)
      addScope(local, off, unitAt(stack));
    }
  });
  // A same-file `const` / `let` / `function` / `type` of a cell's name is a file-scope binding too: §7.6
  // "a cell beside a `function` or a `type` of its name in its file is the same error" (S239 #2267 NIT-1
  // — counted imports only, so `${ const v = 1 }` + `<v> = "x"` rewrote the cell with no blocker and
  // the bootstrap then raised E-SCOPE-010).
  // S487 translator5: a DESTRUCTURING `const { v } = …` / `let [v] = …` binds `v` too (impl#1 holds the
  // pattern object as `name`), and so does a `lin`, and impl#1's `tilde-decl` (`v = 4`, and the second
  // binding of `const q = 1, v = 2`, which impl#1 splits off as one) — each was missed, so the cell was
  // rewritten with no blocker. S487 translator5 r1 (#2293 MED-1): so does `export const v` / `export let v`
  // (impl#1 holds ONE `export-decl` — `exportedName` — and no `const-decl`; `exportBoundNames`).
  //
  // A binding INSIDE a block — an `if` / `while` / `for` / `match`-arm / `switch` / function / lambda /
  // event-handler body, or a `for` loop's own binder — is not a file-scope binding: it is a LOCAL, and a
  // local named like a cell in scope, in any block, is §6.1.3's E-NAME-COLLIDES-STATE (S473 D14: "a
  // function-body local named like a cell is an error (S55 stands)"; §7.6: "a `let` / `const` / `lin`
  // declared inside a function body (at any nesting depth)"; §7.3.3: "in any block"), not §7.6's
  // E-SCOPE-010 (#2293 LOW-1). The file does not compile either way (impl#1 raises E-NAME-COLLIDES-STATE on
  // a function-local or `if`-block `const v`; the bootstrap rejects the rewritten output), so the cell is
  // refused BY NAME with that code and every declaration is left untouched — fail-closed. That covers a
  // `for` loop's binder (`for (const v of …)`, `for (v of …)`, C-style `for (let v = 0; …)`, `for (let a
  // = 0, v = 1; …)`, `for (let [a, v] = …; …)`, keyword-less `for (v = 0; …)`): the bootstrap reads it as a
  // `const` / `let` local of the loop (§49.3.5) → E-NAME-COLLIDES-STATE (s487-analyze-next4,
  // `forBinderCellClash` / a counted head's `let`). #2293 r2 LOW-1 (s487-fix-translator6): the locals
  // impl#1 holds only as TEXT are read too (`textLocalBinders`) — a `const` / `let` / `lin` in a
  // block-bodied arrow / lambda / `function` expression (`const f = () => { const v = 1 }`,
  // `[1].forEach((x) => { const v = x })`), in an event handler (`onclick=${ () => { const v = 1 } }`,
  // `onclick=${ const v = 2 }`) and in a braced `switch` case (`case 1: { const v = 1 }`); and a block
  // `lin [v] = …` / `lin { v } = …` (impl#1 holds a `bare-expr`). Shapes refused that NO ruling decides:
  // a `catch (v)` binding (S488 Q3 rules the names a CALLER supplies legal and the names a BODY introduces
  // E-NAME-COLLIDES-STATE; a `catch` binding is named by neither) and a `type` declared in a block —
  // refusing loses nothing, rewriting would guess. A `function` / `fn` declared in a block outside every
  // function (`${ if (c) { function v() {} } }`) is a name that block's BODY introduces: S488 Q3 decides
  // it — E-NAME-COLLIDES-STATE (r1 item 5; it was an undecided refusal before).
  //
  // TWIN MODE (`allowNonCompiling`, PA ruling S487-twin-error-carry, option (b)): the bootstrap-conformance
  // twin generator rewrites error cases that fail to compile BY DESIGN — `reactive/name-collides-state-pos`
  // is §6.1.3's own worked example. There, and only there, a cell whose same-named locals are ALL of a
  // shape impl#1 itself rejects with E-NAME-COLLIDES-STATE is not refused: the cell is rewritten and the
  // error carries to the twin, which the bootstrap must then reject the same way. The shapes, each checked
  // by compiling it with impl#1 (cell before and after the local; in an `if` / `while` / match arm / a
  // function body, and a function nested in one): a `const` / `let` / `lin` (plain or destructuring) impl#1
  // holds as a node — an unbraced `switch` case's included — a `name = …` binding (`IMPL1_COLLIDES`), and
  // a `for … of` loop's DESTRUCTURING binder (`for (const [k, v] of …)`, `for (const { v } of …)` — impl#1
  // rejects the pattern, not the loop) — none of them inside an attribute's `${…}` value: impl#1 parses
  // an inline handler block (`onclick=${ a = 1; v = 2 }`, `onclick=${ const v = 2 }`) into the same
  // nodes but never checks a handler body, so it COMPILES each (#2300 MED-1; `inAttrValue`). Every other
  // local stays refused in every mode — impl#1 compiles it (a plain `for … of` / C-style binder, a
  // text-held lambda / handler / braced-case local, any binding in an attribute value) or rejects it
  // with another code (`lin [v] = …`: E-SCOPE-001; `catch`: E-TRY-NOT-IN-SCRML; a block-local `type`:
  // E-SCOPE-001), so the twin could not carry E-NAME-COLLIDES-STATE from impl#1 — and every other mode
  // (verify, review, the CLI) refuses them all.
  //
  // WHAT THIS STILL DOES NOT SEE — binders neither impl#1's tree nor the text read above holds (a cell
  // beside one is rewritten with no blocker; every one is a compile error in the bootstrap on the output,
  // not a silent change): `let a, v` / `let a = 1, v` (impl#1 drops the `v`), a keyword-less `{ v } = …` /
  // `[v] = …` (impl#1 holds a `bare-expr`), a binding inside a bare `{ … }` block (dropped), a keyword-less
  // `v = 1` or `for (v of …)` inside a text-held body (text cannot tell it from an assignment), a `, v`
  // declarator continuation inside a division `blankCodeText` misreads as a regex holding no `;` (`let a =
  // x! / 2, v = 1 / 3` — after a postfix `!`, a token impl#1 drops from its raw text such as a non-ASCII
  // name, or a markup close tag: impl#1 rejects each, E-CODEGEN-INVALID-LOGIC; a misread literal or a
  // comment a misread regex opens hides no declaration STATEMENT — `blankCodeText` is fail-closed by
  // construction, #2300 r2 / r3: at r2 a comment opener in a regex read as a division after `)` / `}` /
  // a name / `of` still hid one), a binding impl#1
  // drops after a statement it mis-parses (`i++ / 2; const v = …` in a
  // function body: impl#1 E-SCOPE-001), and a binding in a body impl#1 reports as a parse error (string
  // / computed-key / nested-rest patterns: E-PARSE-001). A function PARAMETER (an arrow's included) is
  // not one of these: it is LEGAL (S488 Q3, ruling:user-voice-scrml.md-S488-s487-qs-your-recs — "names a
  // CALLER supplies (parameters, lambda parameters, component props) are legal"), so it is never read.
  // A `function` / `fn` nested in a function / engine / component body IS read since S488 Q3 ("names a
  // BODY introduces (… nested functions …) are E-NAME-COLLIDES-STATE") — from impl#1's tree, and by name
  // from a text-held body (`declTextBinders` → `fns`); impl#1 compiles it, so it is refused in twin mode
  // too. (A `function` in a block outside every function is a decided local too — r1 item 5, above.)
  const otherOffs = new Map(); // offset → what it declares
  const OTHER_KINDS = {
    "const-decl": "a `const`", "let-decl": "a `let`", "lin-decl": "a `lin`", "tilde-decl": "a `name = …` binding",
    "function-decl": "a function", "type-decl": "a type", "export-decl": "an `export`", "for-stmt": "a `for` loop binder",
    // s489-fix-s66-fu2: `const v = f()?` / `let v = f()?` (§19.5) — impl#1 holds a `propagate-expr` whose
    // `binding` is the declared name, never a `const-decl` / `let-decl`: it was read by nothing
    "propagate-expr": "a `const` / `let` bound by `?` propagation",
  };
  /** Inside a block — some ancestor below the innermost markup / state node is not a `${}` logic node. */
  const inBlock = (stack) => {
    for (let i = stack.length - 1; i >= 0 && stack[i].kind !== "markup" && stack[i].kind !== "state"; i--) if (stack[i].kind !== "logic") return true;
    return false;
  };
  /**
   * A C-style `for (let v = 0, w = 1; …)` header's binders. impl#1 holds its init as raw text (an escape
   * hatch: `let a = 0 , v = 1`, `let [ a , v ] = …`, a keyword-less sequence `(a = 0 , v = 1)`) or as an
   * `assign` node (keyword-less `v = 0`).
   */
  const cStyleBinders = (n) => {
    const init = n.cStyleParts?.initExpr;
    if (!init || typeof init !== "object") return [];
    if (init.kind === "assign") {
      const out = [];
      const targetNames = (t) => {
        if (!t || typeof t !== "object") return;
        if (t.kind === "ident" && typeof t.name === "string" && !t.name.startsWith("@")) out.push(t.name);
        else if (t.kind === "array") for (const e of t.elements ?? []) targetNames(e);
        else if (t.kind === "object") for (const p of t.props ?? []) targetNames(p?.value ?? p);
        else if (t.kind === "spread") targetNames(t.argument);
      };
      targetNames(init.target);
      return out;
    }
    const raw = typeof init.raw === "string" ? init.raw.trim().replace(/^\(([\s\S]*)\)$/, "$1") : null;
    if (raw === null) return [];
    if (new RegExp(`^(?:${kwAlt(TEXT_BINDER_KW.decl)})\\s`).test(raw)) return textLocalBinders(raw).names;
    // keyword-less: each depth-0 `,`-separated `name = …` / `[a, v] = …` / `{ v } = …`
    const out = [];
    let depth = 0, from = 0;
    const piece = (p) => {
      const s = p.trim();
      if (s[0] === "[" || s[0] === "{") { const e = closeBracketAt(s, 0); if (/^\s*=(?!=)/.test(s.slice(e))) patternTextNames(s.slice(0, e), out); }
      else { const m = /^([A-Za-z_$][\w$]*)\s*=(?!=)/.exec(s); if (m) out.push(m[1]); }
    };
    for (let k = 0; k <= raw.length; k++) {
      const c = raw[k];
      if (c === "(" || c === "[" || c === "{") depth++;
      else if (c === ")" || c === "]" || c === "}") depth--;
      else if (k === raw.length || (c === "," && depth === 0)) { piece(raw.slice(from, k)); from = k + 1; }
    }
    return out;
  };
  // cell name → [{ off, what, collides, undecided }] — collides: impl#1 rejects it itself (twin mode);
  // undecided: no ruling decides the shape (refused in every mode, named so)
  // keyed by name SCOPE too (S488 Q6 — `unitAt`): `${unit}\0${name}` → { name, unit, locals }
  const localDecls = new Map();
  const addLocal = (name, l, unit) => {
    const key = `${unit}\0${name}`;
    const e = localDecls.get(key) ?? { name, unit, locals: [] };
    if (e.locals.some((p) => p.off === l.off && p.what === l.what)) return;
    e.locals.push(l);
    localDecls.set(key, e);
  };
  // cell name → the statements whose text MAY hide a declaration of it (#2325 r2 LOW-1: a `bare-expr`'s
  // text read both ways — `literalHiddenBinders`): `${unit}\0${name}` → { name, unit, at: [{ off, inBody }] }.
  // Refused in every mode, by a reason that names the doubt — never a misparse or a duplicate it cannot show.
  const hiddenDecls = new Map();
  // `sup`: read ONLY by the superset reading (#2325 r3 — `supersetTextBinders`)
  const addHidden = (name, off, inBody, unit, sup = false) => {
    const key = `${unit}\0${name}`;
    const e = hiddenDecls.get(key) ?? { name, unit, at: [] };
    const had = e.at.find((a) => a.off === off);
    if (had) had.sup = had.sup && sup;
    else e.at.push({ off, inBody, sup });
    hiddenDecls.set(key, e);
  };
  // a `?`-propagation binding of a shape this tool does not read (#2356 r1 MED-2): { off, unit } — every cell of
  // its name scope is refused (below), since which names it binds is exactly what is not known
  const unreadBindings = [];
  /**
   * The names a `propagate-expr` (`const v = f()?`, `const { v } = f()?`, `let [a, v] = f()?` — §19.5) binds
   * (#2356 r1 MED-2): impl#1 holds its `binding` as the declared name, `null` (a bare `f()?`), or a
   * `destructure-object` / `destructure-array` pattern (read by `boundNames`). Any other shape is recorded in
   * `unreadBindings` (refused) — never read as binding nothing.
   */
  const propagateBound = (n, off, stack) => {
    const b = n.binding;
    if (typeof b === "string") return [b];
    if (b === null || b === undefined) return [];
    if (knownDestructure(b)) return boundNames(b);
    unreadBindings.push({ off, unit: unitAt(stack) });
    return [];
  };
  /**
   * A `for (var v of xs)` head impl#1 misreads (#2325 r2): it holds `variable: "var"` (the keyword) and
   * `iterable: "v of xs"` (a `ruledHead: "condition"` loop) — the binder is in the iterable's text. Read
   * `<keyword> <iterable>` as a declaration (`textLocalBinders`); an over-read only refuses more.
   */
  const keywordHeadBinders = (n) => typeof n.variable === "string" && TEXT_BINDER_KW.decl.includes(n.variable) && typeof n.iterable === "string"
    ? textLocalBinders(`${n.variable} ${n.iterable}`).names : [];
  const IMPL1_COLLIDES = new Set(["const-decl", "let-decl", "lin-decl", "tilde-decl"]);
  /**
   * The declarations impl#1 splits off a keyword it does not know as one (#2325 r3 LOW-1): `var v = 1` is held
   * as a `bare-expr` `var` (an escape hatch: impl#1 raises E-SCOPE-001 on it) then a `tilde-decl` `v`. The
   * twin's error there is not the one impl#2 raises (E-NAME-COLLIDES-STATE), so the local is never let
   * through in twin mode: every node right after a `bare-expr` whose text ENDS in a binder keyword.
   */
  const kwSplitDecls = new WeakSet();
  const kwEndRe = new RegExp(`(?<![\\w$])(?:${kwAlt(TEXT_BINDER_KW.decl)})\\s*$`);
  {
    const seenArr = new WeakSet();
    const scan = (x) => {
      if (!x || typeof x !== "object" || seenArr.has(x)) return;
      seenArr.add(x);
      if (Array.isArray(x)) {
        for (let k = 1; k < x.length; k++) {
          const p = x[k - 1];
          if (p?.kind === "bare-expr" && typeof p.expr === "string" && kwEndRe.test(p.expr) && x[k] && typeof x[k] === "object") kwSplitDecls.add(x[k]);
        }
      }
      for (const [k, v] of Object.entries(x)) if (k !== "span" && v && typeof v === "object") scan(v);
    };
    scan(ast);
  }
  /** impl#1 raises E-NAME-COLLIDES-STATE on this local binding of a cell's name (twin mode, above). */
  const impl1Collides = (n) => !kwSplitDecls.has(n) && (IMPL1_COLLIDES.has(n.kind) || (n.kind === "for-stmt" && typeof n.variable === "object" && n.variable !== null));
  /**
   * Under an attribute's `${…}` value (impl#1 holds it as an `expr` node whose `stmts` it parsed: an
   * inline handler block `onclick=${ a = 1; v = 2 }`). impl#1 does NOT check a handler body for
   * E-NAME-COLLIDES-STATE — it COMPILES `onclick=${ v = 2 }` / `onclick=${ const v = 2 }` beside a cell
   * `v` — so a local there is never one impl#1 rejects itself: refused in twin mode too (#2300 MED-1).
   */
  const inAttrValue = (stack) => stack.some((a) => a.kind === "expr");
  /**
   * The names an `<each>` opener's explicit `as` clause binds: what impl#1 holds (a structural each's
   * `asName` / `asNames`; a lifted each's `as` attribute — a `variable-ref`, or the `(k, v)` text), and
   * what the opener's own TEXT holds — impl#1 drops `as=v` (`asName: null`), so the opener is read from
   * the source at the node's offset: every `as v` / `as=v` / `as (k, v)` in it (raw text — an `as` inside
   * another attribute's value is over-read, which only refuses more).
   */
  const eachAsNames = (n) => {
    const out = [];
    if (typeof n.asName === "string") out.push(n.asName);
    if (Array.isArray(n.asNames)) for (const a of n.asNames) if (typeof a === "string") out.push(a);
    for (const a of Array.isArray(n.attrs) ? n.attrs : []) {
      if (a?.name !== "as" || !a.value) continue;
      if (typeof a.value.name === "string") out.push(a.value.name.replace(/^@/, ""));
      if (typeof a.value.raw === "string") for (const m of a.value.raw.matchAll(/[A-Za-z_$][\w$]*/g)) out.push(m[0]);
    }
    const at = n.span?.start;
    if (typeof at === "number" && /^<\s*each\b/.test(src.slice(at, at + 8))) {
      const op = scanOpener(src, at);
      const text = op ? src.slice(at, op.end) : "";
      for (const m of text.matchAll(/(?<![\w$.-])as(?:\s*=\s*|\s+)([A-Za-z_$][\w$]*)/g)) out.push(m[1]);
      for (const m of text.matchAll(/(?<![\w$.-])as\s*=?\s*\(\s*([A-Za-z_$][\w$]*)\s*,\s*([A-Za-z_$][\w$]*)\s*\)/g)) out.push(m[1], m[2]);
    }
    return out;
  };
  // The cells a bare local can collide with: not a compound cell's FIELD (`<bolForm> <filename req> = …`
  // is `@bolForm.filename`, so a local `const filename` names no cell — examples/23 load-detail.scrml).
  const plainCells = decls.filter((d) => !d.stack.some((a) => a.kind === "state-decl"));
  walkAst(ast, (n, stack) => {
    const off = n.span?.start ?? 0;
    // an `<each … as v>` / `as=v` / `as (k, v)` name (S488, ruling:user-voice-scrml.md-S488-s487-qs-your-recs,
    // owner-delegated: "an explicit `as` name named like a cell in scope is E-NAME-COLLIDES-STATE" — §17.7.3
    // "the bound `name` is a local identifier per §6.1"). Never the minted `item` when no `as` is written.
    if (n.kind === "each-block" || (n.kind === "markup" && n.tag === "each")) {
      for (const name of new Set(eachAsNames(n))) {
        if (cellNames.has(name)) addLocal(name, { off, what: "an `<each … as>` name", collides: false, undecided: false }, unitAt(stack));
      }
    }
    // a `catch (v)` parameter (impl#1 holds the header as text): a parameter — no ruling decides it
    if (n.kind === "try-stmt" && typeof n.catchNode?.header === "string") {
      for (const name of new Set(textLocalBinders(`catch ${n.catchNode.header}`).catches)) {
        if (cellNames.has(name)) addLocal(name, { off, what: "a `catch` parameter", collides: false, undecided: true }, unitAt(stack));
      }
      return;
    }
    // a block-local `type v:…` (S488 r2 LOW-2): impl#1 holds it as a `bare-expr` — in an `if` / bare `{ … }`
    // block or a function body (`type v : enum = { A , B }`) — never a `type-decl`; no ruling decides it
    // (§7.6 names file scope only): refused, in every mode (impl#1 raises E-SCOPE-001, never E-NAME-COLLIDES-STATE)
    if (n.kind === "bare-expr" && typeof n.expr === "string") {
      for (const name of new Set(textTypeNames(n.expr))) {
        if (cellNames.has(name)) addLocal(name, { off, what: "a `type` declared in a block", collides: false, undecided: true }, unitAt(stack));
      }
    }
    // a `lin [v] = …` / `lin { v } = …` (impl#1 holds a `bare-expr`; it raises E-SCOPE-001 on it)
    if (n.kind === "bare-expr" && typeof n.expr === "string" && /^\s*lin\s*[[{]/.test(n.expr)) {
      const fileScope = fileScopeAt(stack);
      for (const name of new Set(textLocalBinders(n.expr).names)) {
        if (!cellNames.has(name)) continue;
        if (!fileScope || inBlock(stack)) addLocal(name, { off, what: "a `lin`", collides: false, undecided: false }, unitAt(stack));
        else { otherOffs.set(off, "a `lin`"); addScope(name, off, unitAt(stack)); }
      }
      return;
    }
    // a statement impl#1 holds as one `bare-expr` string may hide declarations no tree node holds
    // (#2325 r1 audit, r2 MED-1): impl#1's tokenizer can misread a literal in code it parses — a regex
    // after a statement-position `}` (`if (s) { g() } /'/.test(s) ; const v = 2; f('x')`) read as a
    // division, its `'` opening a string to the next `'` — and hold the whole run as ONE `bare-expr`. Its
    // text is read both ways (`literalHiddenBinders`); a name read there is only POSSIBLY a declaration
    // (a string holding `; let v …` reads the same), so it is reported as such (#2325 r2 LOW-1 — never as
    // a misparse or a duplicate): refused in every mode (`hiddenDecls`, below). In a body it would be a
    // local (E-NAME-COLLIDES-STATE), at file scope a second file-scope binding (E-SCOPE-010) — `inBody`
    // picks the clause. A `catch` binding read there is undecided, as anywhere.
    if (n.kind === "bare-expr" && typeof n.expr === "string") {
      const tb = literalHiddenBinders(n.expr);
      const inBody = !fileScopeAt(stack) || inBlock(stack);
      for (const name of new Set([...tb.names, ...tb.fns])) if (cellNames.has(name)) addHidden(name, off, inBody, unitAt(stack));
      // #2325 r3: the conservative superset reading — every name after a binder keyword anywhere in the
      // text, literal boundaries / brackets / separators / escapes ignored — ADDS possibly-hidden names
      for (const name of new Set(supersetTextBinders(n.expr))) if (cellNames.has(name)) addHidden(name, off, inBody, unitAt(stack), true);
      for (const name of new Set(tb.catches)) if (cellNames.has(name)) addLocal(name, { off, what: "a `catch` parameter", collides: false, undecided: true }, unitAt(stack));
    }
    if (!OTHER_KINDS[n.kind]) return;
    const fileScope = fileScopeAt(stack);
    const local = n.kind === "for-stmt" || !fileScope || inBlock(stack);
    // a `function` / `fn` inside a function / engine / component body (S488 Q3, ruling:user-voice-scrml.md-
    // S488-s487-qs-your-recs: "names a BODY introduces (let/const/lin, nested functions, …) are
    // E-NAME-COLLIDES-STATE"): a decided local — impl#1 compiles it, so it is refused in twin mode too.
    // Its PARAMETERS are names a caller supplies — legal, never read here.
    const nestedFn = n.kind === "function-decl" && stack.some((a) => a.kind === "function-decl" || a.kind === "engine-decl" || a.kind === "component-def");
    // an `export` inside a function / engine / component body — or a `function` / `export` outside every
    // item position (a free-text markup body, a nested `<program>`'s own top level): not decided here — passed
    // (S488 r2 LOW-2: a `type-decl` impl#1 does hold inside a function / engine / component body is a
    // block-local `type` — refused undecided, like the text-held one above. S488 r3 LOW-3: so is one in a
    // `${}` held by markup (`<div>${ type v:enum = { A, B } }</div>`, q9 C4) or at a nested `<program>`'s own
    // top level — any `type-decl` off file scope; fileScopeAt is false under every function / engine /
    // component body, so those are in it)
    const bodyType = n.kind === "type-decl" && !fileScope;
    if ((n.kind === "function-decl" || n.kind === "type-decl" || n.kind === "export-decl") && !fileScope && !nestedFn && !bodyType) return;
    const names = n.kind === "export-decl" ? exportBoundNames(n)
      : n.kind === "for-stmt" ? [...boundNames(n.variable), ...cStyleBinders(n), ...keywordHeadBinders(n)]
        : n.kind === "propagate-expr" ? propagateBound(n, off, stack)
          : boundNames(n.name);
    for (const name of new Set(names)) {
      if (!cellNames.has(name)) continue;
      if (nestedFn) addLocal(name, { off, what: "a function nested in a function / engine / component body", collides: false, undecided: false }, unitAt(stack));
      else if (local) addLocal(name, { off, what: OTHER_KINDS[n.kind], collides: impl1Collides(n) && !inAttrValue(stack), undecided: n.kind === "type-decl" }, unitAt(stack));
      else { otherOffs.set(off, OTHER_KINDS[n.kind]); addScope(name, off, unitAt(stack)); }
    }
  });
  // The locals impl#1 holds only as TEXT — an escape hatch anywhere in the tree (expression positions
  // included, which walkAst skips): a lambda's text (its `raw` — a parameter default's lambda included —
  // and its block `bodyRaw`), or the `raw` of one impl#1 could not parse (an inline handler block, a
  // braced `switch` case); a function parameter's `defaultValue` text (`function g(a = [1].map((x) => {
  // const v = x }))`). Every declaration there is inside a body, so a LOCAL (impl#1 compiles them: never
  // let through in twin mode). A `for` header: its iterable / condition / update are read like any
  // expression (a lambda there: `for (const x of xs.map(() => { const v = 1 }))`); a C-style header's
  // INIT is not — cStyleBinders reads it, as the loop's binder (above) — so the whole-header escape hatch
  // (`iterExpr`) is read from its first depth-0 `;` on (#2300 LOW-1). A declaration is reported at its
  // enclosing statement's line.
  {
    const seen = new WeakSet();
    const textLocal = (text, at, unit) => {
      const tb = textLocalBinders(text);
      for (const name of new Set(tb.names)) if (cellNames.has(name)) addLocal(name, { off: at, what: "a `const` / `let` / `lin` / `var` in a body impl#1 holds as text (a lambda / handler / `switch` case)", collides: false, undecided: false }, unit);
      for (const name of new Set(tb.catches)) if (cellNames.has(name)) addLocal(name, { off: at, what: "a `catch` parameter", collides: false, undecided: true }, unit);
      // S488 r2 LOW-2: a `type` in a text-held body is block-local — no ruling decides it
      for (const name of new Set(textTypeNames(text))) if (cellNames.has(name)) addLocal(name, { off: at, what: "a `type` declared in a block", collides: false, undecided: true }, unit);
      // S488 Q3: a `function` / `fn` in a body impl#1 holds as text is nested in that body — decided
      for (const name of new Set(tb.fns)) if (cellNames.has(name)) addLocal(name, { off: at, what: "a function nested in a body impl#1 holds as text (a lambda / handler / `switch` case)", collides: false, undecided: false }, unit);
      // #2325 r3: the conservative superset reading of the same text (`supersetTextBinders`) — a name a
      // misread literal / escape hides from the readings above is refused as possibly hidden (every
      // declaration in a text-held body is inside a body)
      for (const name of new Set(supersetTextBinders(text))) if (cellNames.has(name)) addHidden(name, at, true, unit, true);
    };
    /** A C-style header's text `( init ; cond ; update )` from just past the init's depth-0 `;` ("" when none). */
    const afterInit = (raw) => {
      const info = { capped: false };
      const t = blankCodeText(raw, null, false, info);
      // a scan past its depth cap kept unblanked text, whose brackets / `;` are not the code's: the whole header
      if (info.capped) return raw;
      let depth = 0;
      for (let k = t.indexOf("(") + 1; k > 0 && k < t.length; k++) {
        if (t[k] === "(" || t[k] === "[" || t[k] === "{") depth++;
        else if (t[k] === ")" || t[k] === "]" || t[k] === "}") depth--;
        else if (t[k] === ";" && depth === 0) return raw.slice(k + 1);
      }
      // no depth-0 `;` (a literal misread into an unbalanced bracket): the whole header — a name read
      // twice only reports twice, a lost cond / update would hide its locals (#2300 r2)
      return raw;
    };
    // `inExpr`: below an expression key (SKIP_KEYS), an attribute's `expr` value, a destructuring
    // pattern (a default's lambda) or a `for` header, where impl#1's spans are relative to the
    // expression text — the offset stays the enclosing statement's / element's
    // `unit`: the name scope (S488 Q6 — `unitAt`), the innermost NESTED `<program>` this walk is inside;
    // `progs`: how many `<program>`s enclose it (the outermost one is scope 0 — r1 HIGH-2)
    const visit = (x, off, inExpr, unit, progs = 0) => {
      if (!x || typeof x !== "object" || seen.has(x)) return;
      seen.add(x);
      if (Array.isArray(x)) { for (const y of x) visit(y, off, inExpr, unit, progs); return; }
      if (isProgramNode(x) && ++progs >= 2) unit = unitOfNode(x);
      const exprHere = inExpr || x.kind === "expr" || x.kind === "destructure-object" || x.kind === "destructure-array";
      const at = !exprHere && typeof x.kind === "string" && typeof x.span?.start === "number" ? x.span.start : off;
      // #2356 r1 LOW-3: a keyword-less assignment / update of a bare name in an expression impl#1 PARSED
      // (`return v = 2`, `const q = ({ a: v } = s)`, `return (v)++`) — read like the text-held ones
      // (`supersetTextBinders`): a possibly-hidden local of that name
      if (x.kind === "assign" || (x.kind === "unary" && (x.op === "++" || x.op === "--"))) {
        for (const name of new Set(assignTargetNames(x.kind === "assign" ? x.target : x.argument))) if (cellNames.has(name)) addHidden(name, at, true, unit, true);
      }
      if (x.kind === "escape-hatch") {
        for (const text of new Set([x.raw, x.bodyRaw])) if (typeof text === "string") textLocal(text, at, unit);
        return;
      }
      // a template literal impl#1 holds as ONE `lit` (`raw`: the whole backtick text) — its `${ … }`
      // interiors are code it never parsed into nodes, so a lambda there (`a${ [1].map((x) => { const v
      // = x }) }b`) was read by nothing (#2325 r2 item 5b, review cli/tmpl-interp-lambda2). Read with the
      // same text reader: `scanCodeText` reads each `${ … }` as code and blanks the literal chunks (a
      // chunk holding a separator then a declaration keyword is re-read — an over-read refuses more).
      // Every declaration in an interior is inside a function body (an expression holds no statement),
      // so a local.
      if (x.kind === "lit" && x.litType === "template" && typeof x.raw === "string" && x.raw.includes("${")) textLocal(x.raw, at, unit);
      // a component body impl#1 holds only as TEXT (S488 r3 LOW-3, q9 C1–C3: a `component-def` `raw`, an
      // `export const C = <…>`): each `${ … }` in it is a body — its `const` / `let` / `type` / nested
      // function / `catch` read like any text-held body: the whole body from its first `${` on, in one
      // reading — the markup between is read as code too (fail closed: `interpolationText`)
      const cbody = componentBodyOf(x);
      const ctext = cbody === null ? "" : interpolationText(cbody);
      if (ctext !== "") textLocal(ctext, at, unit);
      if (Array.isArray(x.params)) for (const p of x.params) if (typeof p?.defaultValue === "string") textLocal(p.defaultValue, at, unit);
      const cStyle = x.kind === "for-stmt" && x.cStyleParts && typeof x.cStyleParts === "object";
      for (const [k, v] of Object.entries(x)) {
        if (k === "span" || !v || typeof v !== "object") continue;
        if (cStyle && k === "iterExpr" && v.kind === "escape-hatch" && typeof v.raw === "string") { seen.add(v); textLocal(afterInit(v.raw), at, unit); continue; }
        if (cStyle && k === "cStyleParts") { for (const [ck, cv] of Object.entries(v)) if (ck !== "initExpr") visit(cv, at, true, unit, progs); continue; }
        visit(v, at, exprHere || SKIP_KEYS.has(k) || (x.kind === "for-stmt" && k === "iterExpr"), unit, progs);
      }
    };
    visit(ast, 0, false, 0);
  }
  // The name scopes holding a plain cell of `name` — a reading of the file's TEXT knows no scope, so a name it
  // reads is charged to every one (fail closed: refuses more).
  const cellUnits = (name) => new Set(plainCells.filter((d) => d.node.name === name).map((d) => unitAt(d.stack)));
  // #2325 r7 LOW: a match / error arm's binders (`.Some(v) :>`, `!{ .Transport(v) :> … }`), read from the
  // file's TEXT in every context (`armBinderRuns`) — impl#1 holds some arms as nodes (`binding` /
  // `payloadBindings`), some only as text, and DROPS a paren-free `!{ .Transport v :> … }` arm altogether.
  // An arm binder named like a cell in scope is E-NAME-COLLIDES-STATE (SPEC §6.1.3: "loop / arm / `given`
  // binders"); impl#1 compiles it, so it is refused in twin mode too. Read on the raw text (offsets) and on
  // its escape-decoded text (`.Some(\u0076)` — reported at the file's first `\`).
  {
    const firstEsc = src.indexOf("\\");
    // s489-fix-s66-fu3-r2: a file the whole-file blanked reading MISREADS is read fail-closed (`blankerMisread`)
    // (r3: its code regions bound the fail-closed spans — in the decoded text, mapped through `decodeEscapesMapped`;
    // a decoding that differs from `decodeEscapes`' leaves them unbounded). s489-fix-s66-fu3-r4 (r3 HIGH-2): the
    // regions are passed for a file that is no misread too (the r1 closer rule's fail-closed span; none: unbounded)
    const mw = {};
    const misread = blankerMisread(src, ast, mw) ? { regions: mw.regions ?? null } : false;
    const regions = mw.regions ?? null;
    // the text readings of TEXT (the source, or the source with its token-split arrows joined — same offsets)
    const textArmReadings = (text) => {
      let dec = [];
      if (firstEsc >= 0) {
        const dText = decodeEscapes(text);
        let dRegions = null;
        if (regions) {
          const { text: mText, map } = decodeEscapesMapped(text);
          if (mText === dText) dRegions = regions.map(([s, e]) => [map[s], map[e]]);
        }
        dec = armBinderRuns(dText, undefined, misread && { regions: dRegions }, dRegions).map(([name]) => [name, firstEsc]);
      }
      // s489-fix-s66-fu3: plus a reading whose `//` comments end at any JS line terminator (a union — see supersetTextBinders)
      const anyEnd = NON_LF_BREAK.test(text) ? armBinderRuns(text, spaceCommentSkipper(text, true), misread, regions) : [];
      return [...armBinderRuns(text, undefined, misread, regions), ...dec, ...anyEnd];
    };
    for (const [name, at] of textArmReadings(src)) {
      if (!cellNames.has(name)) continue;
      for (const unit of cellUnits(name)) addLocal(name, { off: at, what: "a match / error-arm binder", collides: false, undecided: false }, unit);
    }
    // s490-fix-s66-fu4 (#2368 r6 Candidate A): the same readings over the source with every TOKEN-SPLIT arrow
    // joined (`joinSplitArrows`: `- >`, `-\n>`, `- /* c */ >` → `->` + the same gap; offsets and lines unchanged),
    // a union. impl#1's arrow reader (`matchArrowGlyphAt`) takes a `-` token then a `>` token as `->`; the text
    // readings scan characters, so without this a split arrow is no arrow to them — and the arm impl#1 DROPS or
    // misparses around it (`1 | .A(v) - > 1`, `!{ .E v - > 0 }`, `(v, _) - > { … }` in a statement match) is read
    // by nothing at all
    // s490-fix-s66-fu4-r2 (the PA's direction for #2411 r1 — close the class): two joined readings, a union.
    //  - impl#1's OWN reading: the split arrows its tokenizer produced (`frontEndMemo`'s `splitArrows` — a `-` token
    //    then a `>` token in a stream its AST builder made), joined at exactly those offsets (`joinSplitArrowsAt`);
    //  - the text reading, for text impl#1 holds unread (code after a `lift` that swallowed it, a template body,
    //    a masked match's string — no tokenizer alignment there): EVERY `-` whose gap of impl#1's gap characters
    //    and comments reaches a `>` (`joinSplitArrows` — non-consuming, the gap class derived from the tokenizer).
    // The text reading is a positional superset of the token reading; the token reading keeps the clean `->` + gap
    // form for a real arrow whose gap the text reading shares with an over-read `-` (rewritten in place there).
    //  - and the r0 / r1 text reading (`joinSplitArrowsGreedy`), kept: not strictly subsumed — its text keeps the
    //    comments an overlap's in-place join rewrites, and the readings over it can read more there (measured)
    const srcJ = joinSplitArrows(src);
    const srcT = joinSplitArrowsAt(src, frontEndMemo(filePath, rd)?.splitArrows ?? []);
    const srcG = joinSplitArrowsGreedy(src);
    for (const text of new Set([srcJ, srcT, srcG])) if (text !== src) for (const [name, at] of textArmReadings(text)) {
      if (!cellNames.has(name)) continue;
      for (const unit of cellUnits(name)) addLocal(name, { off: at, what: "a match / error-arm binder (a token-split `- >` arrow, read joined as impl#1 reads it)", collides: false, undecided: false }, unit);
    }
    // s489-fix-s66-fu3-r6 (the PA's direction for #2368 r5): impl#1's OWN reading of every arm binder
    // (`astArmBinders` — the tree it built for this file), unioned with the text readings above: an arm binder
    // impl#1 holds named like a cell is refused exactly as a text-found one, whatever the text readings made of
    // the literals around it (a regex after a control statement's `)`, a test body outside every region, …)
    for (const [name, at, what] of astArmBinders(ast)) {
      if (!cellNames.has(name)) continue;
      for (const unit of cellUnits(name)) addLocal(name, { off: at, what, collides: false, undecided: false }, unit);
    }
    // s490-fix-s66-fu4 (#2368 r6 Candidate B — the fail-closed backstop): a file impl#1's front end reports an
    // error for is a file whose arms impl#1 may have DROPPED or misread (`match s { (v, _) => 1 }` — E-SYNTAX-043,
    // the arm gone from its tree; `1 | .A(v) - > 1` — E-PARSE-001), and no reading above can say what such an arm
    // binds. impl#1's errors carry no span to place them, so every name in the source text of every match /
    // error-handler node it built (`errorMatchNames`) reads — over the API only (the CLI refuses a file that does
    // not compile; the twin generator does not)
    const fe = frontEndMemo(filePath, rd);
    if (!fe || fe.errorCodes.length > 0) {
      for (const [name, at] of errorMatchNames(ast, src)) {
        if (!cellNames.has(name)) continue;
        for (const unit of cellUnits(name)) addLocal(name, { off: at, what: "a name in a match / error handler of a file impl#1 reports a front-end error for (an arm it dropped or misread binds what no reading decides — fail closed)", collides: false, undecided: false }, unit);
      }
    }
    // #2356 r1 LOW-4: a `given` rebind head's binder (`given v = s :> { … }`) — §6.1.3 lists `given` binders with
    // arm binders; read the same way (raw text and escape-decoded text, every context, every mode)
    const decGiven = firstEsc < 0 ? [] : givenRebindRuns(decodeEscapes(src)).map(([name]) => [name, firstEsc]);
    const anyEndGiven = NON_LF_BREAK.test(src) ? givenRebindRuns(src, spaceCommentSkipper(src, true)) : [];
    for (const [name, at] of [...givenRebindRuns(src), ...decGiven, ...anyEndGiven]) {
      if (!cellNames.has(name)) continue;
      for (const unit of cellUnits(name)) addLocal(name, { off: at, what: "a `given` rebind binder", collides: false, undecided: false }, unit);
    }
    // s489-fix-s66-fu3 (#2356 r1 LOW-B): a `[` / `(` after a line break that is not a `\n` — a lone `\r`, U+2028,
    // U+2029 (`g(s)\r[a, v] = s`). impl#1 reads past such a break, so its tree holds an INDEX / a call
    // (`g(s)[a, v] = s`) and no text; a reader that ends a statement at every JS line terminator reads a
    // destructuring target. Read from the file's TEXT in every context, every mode (fail closed): the runs of
    // every keyword-less assignment target (`assignTargetSpans`) that exists only because of such a break —
    // the spans of the text minus those of the same text with each such break read as a space.
    if (/[\r\u2028\u2029]/u.test(src)) {
      const plain = src.replace(/\r(?!\n)|[\u2028\u2029]/gu, " ");
      const spansOf = (t) => assignTargetSpans(t, spaceCommentSkipper(t));
      const base = spansOf(plain);
      const breakNear = loneBreakNear(src);
      let b = 0;
      let floor = 0;
      for (const [o, c] of spansOf(src)) {
        while (b < base.length && base[b][1] < o) b++;
        // the same target without the break \u2014 subtracted only when no such break stands in the span or in the gap
        // before it (whitespace / block comments, `loneBreakNear`): the plain reading's own span can be a misread
        // (s489-fix-s66-fu3-r1 MED-1: `g(s) /* c */\r[a, v] = s`, `x = "q"\r[a, v] = s` \u2014 `indexes` looks back
        // over whitespace only and lands on the `/` / `"`), and nothing else reads it
        const near = breakNear(o, c, floor);
        floor = c + 1;
        if (b < base.length && base[b][0] <= o && base[b][1] >= c && !near) continue;
        for (const name of new Set(patternTextBinders(src.slice(o, c + 1)))) {
          if (!cellNames.has(name)) continue;
          for (const unit of cellUnits(name)) addLocal(name, { off: o, what: "a keyword-less destructuring / parenthesized assignment target after a `\\r` / U+2028 / U+2029 line break (read as a pattern — fail closed)", collides: false, undecided: false }, unit);
        }
      }
    }
  }
  // #2325 r7 NIT: an identifier spelled with a `\u` escape (`let \u0076 = 2`) — impl#1 drops the `\` and reads
  // `u0076`, so its tree shows neither a declaration nor a use of the name JS reads (`v`). The first one per
  // cell name (raw text: one in a string or comment reads too — an over-read refuses more).
  const escapedIds = new Map(); // name → offset
  for (const m of src.matchAll(ESCAPED_ID_RUN)) {
    if (!m[0].includes("\\")) continue;
    const name = decodeEscapes(m[0]);
    if (cellNames.has(name) && !escapedIds.has(name)) escapedIds.set(name, m.index);
  }
  // the declarations reported by name below (a node set, not a name set: S488 Q6 — a name may be a
  // duplicate in one `<program>` scope and fine in another)
  const dupDecls = new Set();
  const dupLines = new Set();
  for (const { name, unit, offs } of declMode ? scopeDecls.values() : []) {
    if (offs.length < 2) continue;
    offs.sort((a, b) => a - b);
    for (const d of decls) if (d.node.name === name && unitAt(d.stack) === unit && offs.includes(d.node.span?.start ?? 0)) dupDecls.add(d.node);
    for (const o of offs) if (!importOffs.has(o)) dupLines.add(lineOf(src, o));
    const first = decls.find((d) => (d.node.span?.start ?? 0) === offs[0]);
    const imported = (offs.some((o) => importOffs.has(o)) ? ", one an import (§41.7)" : "")
      + [...new Set(offs.filter((o) => otherOffs.has(o)).map((o) => otherOffs.get(o)))].map((w) => `, one ${w}`).join("");
    block(first?.node.isConst ? "const-cell" : "rhs-decl", offs[0],
      `${offs.length} declarations of \`${name}\` at file scope (lines ${offs.map((o) => lineOf(src, o)).join(", ")}${imported}) — a file-scope name is bound once in its file (SPEC §7.6: E-SCOPE-010, duplicate binding in file scope); rename one — every declaration left untouched`);
  }
  // the name scopes whose local blocker below is reported — a name ONLY the superset reading (#2325 r3)
  // reads as possibly hidden there is not reported a second time (the cell is refused by that blocker)
  const localBlocked = new Set();
  // A local named like a cell (§6.1.3, above): one blocker per name, at the cell's first declaration.
  // S488 Q6: a local collides only with a cell of its own name SCOPE (its innermost `<program>` — `unitAt`)
  for (const { name, unit, locals } of declMode ? localDecls.values() : []) {
    const cells = plainCells.filter((d) => d.node.name === name && unitAt(d.stack) === unit).sort((a, b) => (a.node.span?.start ?? 0) - (b.node.span?.start ?? 0));
    if (cells.length === 0) continue;
    // twin mode: impl#1 rejects every one of these locals itself — rewrite, and the error carries (above)
    if (opts.allowNonCompiling && locals.every((l) => l.collides)) continue;
    localBlocked.add(`${unit}\0${name}`);
    for (const d of cells) dupDecls.add(d.node);
    for (const d of cells) dupLines.add(lineOf(src, d.node.span?.start ?? 0));
    const at = [...new Set(locals.map((l) => l.off))].sort((a, b) => a - b);
    const whats = [...new Set(locals.map((l) => l.what))].join(", ");
    const decided = locals.filter((l) => !l.undecided);
    const undecided = [...new Set(locals.filter((l) => l.undecided).map((l) => l.what))];
    // S488 Q3 decides every parameter (legal) and every name a body introduces (E-NAME-COLLIDES-STATE): what
    // is left undecided is a `catch` binding — named by neither — and a block-local `type`
    const undecidedWhy = [
      ...(undecided.some((w) => w.includes("`catch`")) ? ["S488 Q3 / SPEC §6.1.3 decide a parameter a caller supplies (legal) and a name a body introduces (a collision); a `catch` binding is neither"] : []),
      ...(undecided.some((w) => !w.includes("`catch`")) ? ["§7.6 does not decide a block-local `type`"] : []),
    ].join("; ");
    const undecidedText = `${undecided.join(", ")}: no ruling decides it (${undecidedWhy}) — refused rather than rewritten by guess`;
    const verdict = decided.length > 0
      ? `a local named like a cell in scope is a compile error (SPEC §6.1.3: E-NAME-COLLIDES-STATE; S473 D14)${undecided.length > 0 ? ` (${undecidedText})` : ""}`
      : undecidedText;
    block(cells[0].node.isConst ? "const-cell" : "rhs-decl", cells[0].node.span?.start ?? 0,
      `cell \`${name}\` (line ${lineOf(src, cells[0].node.span?.start ?? 0)}) beside a local of its name in a block / function body (line${at.length > 1 ? "s" : ""} ${at.map((o) => lineOf(src, o)).join(", ")}: ${whats}) — ${verdict}; rename the local — every declaration left untouched`);
  }
  // A declaration a statement's text MAY hide (#2325 r2 LOW-1, `hiddenDecls` above): one blocker per name,
  // at the cell's first declaration, in every mode (twin included — whether impl#1 or impl#2 sees a
  // declaration there is exactly what the tool cannot tell).
  for (const { name, unit, at } of declMode ? hiddenDecls.values() : []) {
    if (localBlocked.has(`${unit}\0${name}`) && at.every((a) => a.sup)) continue;
    const cells = plainCells.filter((d) => d.node.name === name && unitAt(d.stack) === unit).sort((a, b) => (a.node.span?.start ?? 0) - (b.node.span?.start ?? 0));
    if (cells.length === 0) continue;
    for (const d of cells) dupDecls.add(d.node);
    for (const d of cells) dupLines.add(lineOf(src, d.node.span?.start ?? 0));
    const lines = [...new Set(at.map((a) => lineOf(src, a.off)))].sort((a, b) => a - b);
    const would = [
      ...(at.some((a) => !a.inBody) ? ["at file scope: a second file-scope binding of the name, SPEC §7.6 E-SCOPE-010"] : []),
      ...(at.some((a) => a.inBody) ? ["in a block / function body: a local named like the cell, SPEC §6.1.3 E-NAME-COLLIDES-STATE"] : []),
    ].join("; ");
    // #2325 r3 review LOW-2: a name ONLY the superset reading found (at some statement) may be prose in a
    // string or a comment — no rename is called for then, and the tool still cannot convert it: by hand.
    const byHand = at.some((a) => a.sup) ? `; if it does not declare \`${name}\` (it is in a string or comment), convert this cell by hand` : "";
    block(cells[0].node.isConst ? "const-cell" : "rhs-decl", cells[0].node.span?.start ?? 0,
      `cell \`${name}\` (line ${lineOf(src, cells[0].node.span?.start ?? 0)}): a declaration of \`${name}\` may be hidden inside the text of the statement${lines.length > 1 ? "s" : ""} at line${lines.length > 1 ? "s" : ""} ${lines.join(", ")} — impl#1 holds ${lines.length > 1 ? "each" : "it"} as text, and read as code it may declare \`${name}\` (${would}); the tool cannot tell which reading impl#1 uses, so it is refused rather than rewritten by guess — rename it if it does declare \`${name}\`${byHand}; every declaration left untouched`);
  }
  // A `?`-propagation binding of a shape the tool does not read (`unreadBindings`, #2356 r1 MED-2): every cell of
  // its name scope refused, one blocker per binding, in every mode.
  for (const { off, unit } of declMode ? unreadBindings : []) {
    const cells = plainCells.filter((d) => unitAt(d.stack) === unit);
    if (cells.length === 0) continue;
    for (const d of cells) dupDecls.add(d.node);
    for (const d of cells) dupLines.add(lineOf(src, d.node.span?.start ?? 0));
    block("rhs-decl", off, `the \`?\`-propagation binding at line ${lineOf(src, off)} has a shape the tool does not read — which names it binds (a local named like a cell is SPEC §6.1.3 E-NAME-COLLIDES-STATE) is not known, so every cell in its scope (${[...new Set(cells.map((d) => `\`${d.node.name}\``))].join(", ")}) is refused rather than rewritten by guess; convert by hand`);
  }
  // An escaped identifier spelling a cell's name (`escapedIds`, above): one blocker per name, at the cell's
  // first declaration, in every mode and every name scope holding the cell — what the name declares or
  // reads is exactly what impl#1's tree cannot show.
  for (const [name, at] of declMode ? escapedIds : []) {
    const cells = plainCells.filter((d) => d.node.name === name).sort((a, b) => (a.node.span?.start ?? 0) - (b.node.span?.start ?? 0));
    if (cells.length === 0) continue;
    for (const d of cells) dupDecls.add(d.node);
    for (const d of cells) dupLines.add(lineOf(src, d.node.span?.start ?? 0));
    block(cells[0].node.isConst ? "const-cell" : "rhs-decl", cells[0].node.span?.start ?? 0,
      `cell \`${name}\` (line ${lineOf(src, cells[0].node.span?.start ?? 0)}): the identifier at line ${lineOf(src, at)} spells \`${name}\` with a \`\\u\` escape — impl#1 drops the \`\\\` and reads another name, so the tool cannot see whether it declares \`${name}\` (a local named like the cell: SPEC §6.1.3 E-NAME-COLLIDES-STATE); refused rather than rewritten by guess — spell it without the escape; every declaration left untouched`);
  }
  const engineNames = new Set(engines.map((e) => e.node.varName).filter(Boolean));
  for (const [tag, off] of declMode ? tagUses : []) {
    if (cellNames.has(tag) || engineNames.has(tag)) block("render-by-tag", off, `markup tag \`<${tag}>\` shares a cell's name — render-by-tag (→ \`<*${tag}/>\`, SAME-ARC) or a collision; in §66 it would be an instance of the declaration (CTX — §66.6.6)`);
  }
  for (const e of declMode ? engines : []) {
    if (e.node.governedType && tagUses.has(e.node.governedType)) {
      block("render-by-tag", tagUses.get(e.node.governedType), `\`<${e.node.governedType}/>\` mounts an engine by name (→ \`<*${e.node.varName}/>\`, CTX — §66.13.3)`);
    }
  }

  // Per-cell resolution over the project's ASTs (files[0] = this file): which declaration each
  // `@name` in each file refers to. `int`-ness is read from THAT declaration only (S239 r3 HIGH 2).
  const cellFiles = [
    { path: resolve(filePath), ast, source: rd },
    ...project.map(([p, s], k) => ({ path: absKey(filePath, p), ast: projectAsts[k], source: s })),
    ...scanOnly.map(([p, s], k) => ({ path: absKey(filePath, p), ast: scanOnlyAsts[k], source: s, scanOnly: true })),
  ].filter((f) => f.ast);
  // The write set: every write event impl#1's trees yield, in every project file (writeEvents).
  const writes = new Set();
  for (const f of cellFiles) for (const w of astWrites(f.ast, f.path)) writes.add(w);
  const allSources = [rd, ...project.map(([, s]) => s), ...scanOnly.map(([, s]) => s)];
  // the files as written: a `reset-on=[…]` entry must be writable (§6.8.4 rule 2: "a declared, mutable,
  // non-derived reactive cell") — lifecycleNamedCells reads the lists `rd` blanks
  const rawSources = [src, ...allSources.slice(1)];
  const lifecycleCells = new Set(rawSources.flatMap((s) => [...lifecycleNamedCells(s)]));
  const resolver = cellResolver(cellFiles);
  // A §66 declaration (opener / typed attribute) may stand in some project file: impl#1's tree does
  // not show what it reads, so a cell's uses are incomplete there and no undecided `int`-valued cell is
  // written — neither `:int` nor `:number` (hasS66Opener; S239 r3 → r4; S486 item 3). A file the tool
  // itself half-migrated is one of these, so a second run refuses what the first one refused.
  const halfMigrated = allSources.some(hasS66Opener);
  // ... unless every §66 declaration reads nothing — a literal / a declared enum's variant, save
  // `reset-on=[…]` entries, which are typeless reads (S487 item 2, §6.8.4 rule 6: a §66 engine
  // resetting on a legacy cell; S487 fix-translator3 item 1: one that reads nothing at all). ⚠ INTERIM
  // (s66ReadsNothing): a §66 declaration that may READ something keeps S486's over-refusal.
  // (per file: a `T.X` clears only for an enum `T` that file declares or imports — enumsInScope)
  const halfMigratedClear = halfMigrated && s66ReadsNothing([
    { path: resolve(filePath), source: src, parseSource: rd },
    ...project.map(([p, s]) => ({ path: absKey(filePath, p), source: s })),
    ...scanOnly.map(([p, s]) => ({ path: absKey(filePath, p), source: s })),
  ]);
  const HALF_MIGRATED = "the file / project may already hold a §66 declaration (an opener or a typed attribute), and impl#1's tree does not show what one reads — an `int` use or a `/` on the cell may be hidden there";
  // OPT-IN `--boot-reads` (opts.bootReads; ruling:user-voice-scrml.md-S489-fix-s66-spike): a project the
  // default does not clear has its §66 declarations read by the bootstrap's parser (s66DeclReads).
  // `s66Reads.ok` lifts the project-wide refusal and its use events join impl#1's (decideUndecided); not ok
  // → the HALF_MIGRATED refusal, as without the flag (the reason appended). Without the flag nothing here
  // runs and the bootstrap is never loaded.
  // s489-fix-s66-fu2 (#2346 r1 LOW-2): a scanned file a project file shadows (one absolute key in both) is passed
  // too — s66DeclReads reads one text per file, and refuses when one file is given two texts
  const s66Entries = [
    { path: resolve(filePath), source: src, parseSource: rd },
    ...project.map(([p, s]) => ({ path: absKey(filePath, p), source: s })),
    ...scanOnly.map(([p, s]) => ({ path: absKey(filePath, p), source: s })),
    ...Object.entries(opts.scanSources ?? {}).filter(([p]) => projKeys.has(absKey(filePath, p))).map(([p, s]) => ({ path: absKey(filePath, p), source: s })),
  ];
  const s66Reads = opts.bootReads === true && halfMigrated && !halfMigratedClear
    ? (() => { const pf = bootParseFile(opts.bootNotify); return pf ? s66DeclReads(s66Entries, pf) : { ok: false, why: bootWhy() }; })()
    : null;
  const halfMigratedRead = !!(s66Reads && s66Reads.ok);

  // ---- declarations ----------------------------------------------------------------------------
  // Every per-declaration table below is keyed by declaration NODE, never by cell name (S239 #2254
  // r1 MED-R1 / LOW-R1): two declarations of one name — a program cell and a `<page>` / `<channel>`
  // body cell, or two side by side — are two entries. A read `@name` reaches one only through the
  // resolver, and only when the name has ONE declaration; a name with two is refused or reported at
  // the read (`resolveCell(…).decls.length !== 1`), never decided from whichever entry was last.
  // The type each rewritten cell's opener carries (written or literal-inferred), by declaration — what
  // a typed `@ref` (§66.3 rule 5 (b)) reads; and the untyped non-literal own values, typed after the loop.
  const twinTypes = new Map(); // node → type
  /**
   * UNDECIDED cells (S486): an untyped cell whose §66.3 type is `int` but which impl#1 runs as a JS
   * number — `:int` or `:number` is decided from its uses after every declaration is read (see the
   * use-analysis section). node → { node, rule, off, site, writeAttr, opener(type) → text }.
   */
  const undecided = new Map();
  /**
   * Every rewritten declaration's edit, by declaration NODE — withdrawn when a reader decision or the
   * S480 `${}` check refuses it. Keyed by node, not by cell name: two declarations of one name (a
   * program cell and a `<page>` / `<channel>` body cell, or two in one block) are two edits, and a
   * name key let the second overwrite the first, which then escaped every withdrawal (S239 #2254 MED-1).
   */
  const cellEdits = new Map(); // node → { ed, node, rule, off }
  const pushCellEdit = (node, rule, off, start, end, text) => {
    const ed = { start, end, text, rule, detail: text };
    edits.push(ed);
    cellEdits.set(node, { ed, node, rule, off });
  };
  const deferred = new Map(); // node → { node, site, attrToks, isLet, rule, off, cls, writeAttr }

  // ---- written-sequence grants (§66.12; s490-fix-s66-grants — see tapeUseEvents' section header) ----
  const tapeWalks = new Map(); // file index → Map name → its classified mentions (one walk per file, shared by every cell)
  const tapeEventsOf = (fi, name) => {
    if (!tapeWalks.has(fi)) {
      const byName = new Map();
      for (const e of tapeUseEvents(cellFiles[fi].ast, { filePath: cellFiles[fi].path, source: cellFiles[fi].source ?? "" })) {
        if (!byName.has(e.name)) byName.set(e.name, []);
        byName.get(e.name).push(e);
      }
      tapeWalks.set(fi, byName);
    }
    return tapeWalks.get(fi).get(name) ?? [];
  };
  // every sequence cell — written or not — is read against its file's mentions and impl#1's write sites
  // (s490-fix-s66-grants-r3 2): each is grouped by name ONCE per file, so the per-cell reads stay linear in the project
  const mentionMaps = new Map(); // file index → Map name → lexicalMentions offsets
  const mentionsOf = (fi, name) => {
    if (!mentionMaps.has(fi)) mentionMaps.set(fi, lexicalMentionsByName(cellFiles[fi].source ?? ""));
    return mentionMaps.get(fi).get(name) ?? [];
  };
  const writeSiteMaps = new Map(); // file index → Map name → impl#1's write events of it (writeEventSites, `div` excluded)
  const writeSitesOf = (fi, name) => {
    if (!writeSiteMaps.has(fi)) {
      const byName = new Map();
      for (const w of writeEventSites(cellFiles[fi].ast, cellFiles[fi].path, cellFiles[fi].source ?? "")) {
        if (w.w === "div") continue;
        if (!byName.has(w.name)) byName.set(w.name, []);
        byName.get(w.name).push(w);
      }
      writeSiteMaps.set(fi, byName);
    }
    return writeSiteMaps.get(fi).get(name) ?? [];
  };
  // s492-fix-s66-grants-r6 (ruling:user-voice-scrml.md-S492-server-call-result-fresh): the program's own functions impl#1's
  // compile of the final text places on the server (serverFreshCallees — read from the emitted JS, and from every file's
  // text: this file, its project files, the files scanned beside it). A compile that throws or reports an error places
  // nothing (fail closed — the tape rule refuses such a file anyway).
  let serverFreshMemo; // { names: Set of N, stubs: Map N → stub identifier }
  const serverFreshRd = () => {
    if (serverFreshMemo === undefined) {
      const rd0 = compiledReadingOf(src);
      // r7 NIT: the calls of every `.scrml` project file (`auxSources`) are counted. Safe: a project file the compile does
      // not reach compiles to no stub reference here, so its calls only make (j4)'s count refuse; one it reaches is in
      // `rd0.js` (its client artifact's references count, its server artifact is read by (j5))
      serverFreshMemo = !rd0 || rd0.errs.length > 0 || rd0.unread.length > 0 ? { names: new Set(), stubs: new Map() } : serverFreshReading(rd0.js, [
        { text: src, closure: true },
        // a host (`.js` / `.ts`) module of the closure: any mention of the name there is one this rule does not read
        ...project.map(([p, s]) => ({ text: s, closure: /\.scrml$/i.test(p) })),
        ...scanOnly.map(([, s]) => ({ text: s, closure: false })),
      ]);
    }
    return serverFreshMemo;
  };
  const serverFresh = () => serverFreshRd().names;
  // s492-fix-s66-grants-r11 (ruling:user-voice-scrml.md-S492-2447-read-compiled-js): the first in-place site of the program
  // impl#1 COMPILED that may reach a cell value (cellReachSiteJs — every client-side artifact of the final text's compile
  // and every host module of the closure, read by acorn with exact scoping and a whole-program value flow), or null. A
  // compile that throws, reports an error or emits an output the tool does not read is itself the site (fail closed)
  let cellReachMemo; // null | { where, why }
  const cellReachSite = () => {
    if (cellReachMemo !== undefined) return cellReachMemo;
    const rd = compiledReadingOf(src);
    if (!rd || rd.errs.length > 0 || rd.unread.length > 0) return (cellReachMemo = { where: "the compiled program", why: "impl#1's compile of the file is unread (it threw, reports an error, or emits an output the tool does not read)" });
    const hostFiles = Object.entries(opts.auxSources ?? {}).filter(([p]) => !/\.scrml$/i.test(p)).map(([p, s]) => ({ label: relative(dirname(resolve(filePath)), absKey(filePath, p)) || basename(p), code: String(s ?? "") }));
    const h = cellReachSiteJs(rd.js, hostFiles, new Set(serverFreshRd().stubs.values()));
    if (!h) return (cellReachMemo = null);
    const code = [...rd.js, ...hostFiles].find((a) => a.label === h.label)?.code ?? "";
    const ls = code.lastIndexOf("\n", h.at - 1) + 1;
    const le = code.indexOf("\n", h.at);
    const snippet = code.slice(Math.max(ls, h.at - 40), Math.min(le === -1 ? code.length : le, h.at + 60)).trim();
    return (cellReachMemo = { where: `the compiled JS, ${h.label} line ${lineOf(code, h.at)}: \`${snippet}\``, why: h.why });
  };
  let inPlaceMemo; // { fi, at } | { js } | null — the project's first possible in-place mutation
  const inPlaceSite = () => {
    if (inPlaceMemo === undefined) {
      inPlaceMemo = null;
      // HERE the server-placed callees are read only when some text holds a possible in-place write (the exemption can
      // only remove a site). serverFresh() itself (an impl#1 compile, memoized) is shared with the write-freshness
      // check below, which reads it for any write whose values are calls (`freshCalls`) — not only on this path.
      // r11: the text reading (inPlaceMutationSite, a superset) only ADDS refusals; the reading that admits is the
      // compiled JS's (cellReachSite): a tape is admitted only where neither finds a site
      const any = cellFiles.some((f) => inPlaceMutationSite(f.source ?? "") >= 0);
      const exempt = any ? serverFresh() : null;
      for (let fi = 0; any && fi < cellFiles.length && !inPlaceMemo; fi++) {
        const at = inPlaceMutationSite(cellFiles[fi].source ?? "", exempt);
        if (at >= 0) inPlaceMemo = { fi, at };
      }
      if (!inPlaceMemo) { const js = cellReachSite(); if (js) inPlaceMemo = { js }; }
    }
    return inPlaceMemo;
  };
  const inPlaceWhere = (ip) => (ip.js ? `${ip.js.where} — ${ip.js.why}` : tapeWhere(ip.fi, ip.at));
  // the import closure's first possible prototype write (prototypeTouchSite): this file and its project files
  // (`auxSources`); a file the CLI scans beside it (`scanOnly`) is not in the closure (ruling:user-voice-scrml.md-S490-fix-s66-meta-closure)
  let protoMemo; // { fi, at } | null
  const protoSite = () => {
    if (protoMemo === undefined) {
      protoMemo = null;
      for (let fi = 0; fi < cellFiles.length && !protoMemo; fi++) {
        if (cellFiles[fi].scanOnly) continue;
        const at = prototypeTouchSite(fi === 0 ? src : cellFiles[fi].source ?? "");
        if (at >= 0) protoMemo = { fi, at };
      }
    }
    return protoMemo;
  };
  const tapeWhere = (fi, off) => (fi === 0 ? `line ${lineOf(src, off)}` : `${relative(dirname(resolve(filePath)), cellFiles[fi].path) || basename(cellFiles[fi].path)}:${lineOf(cellFiles[fi].source ?? "", off)}`);
  const tapeLoopHeads = allSources.some((t) => typeof t === "string" && S49_LOOP_TEXT.test(t));
  const LOCKED_SEQ = "locked sequence (no write the lock decision reads, or derived) — its uses must read the §66 tape as impl#1 reads its JS array";
  const TAPE_EDIT_ORDER = ["append", "pop", "prepend", "shift", "insert", "remove", "write"];
  const TAPE_RESIZING = new Set(["append", "pop", "prepend", "shift", "insert", "remove"]);
  /**
   * The §66 type of a WRITTEN legacy sequence cell — its type with the least §66.12 grants its writes use
   * (§66.21 row 1; §66.12.4: "the smallest grant they actually use") — or `{ refused }`. `typeText` is
   * the type the opener carries without grants (`T[]`, or a map type `[K:V]`).
   *
   * `unwritten` (s490-fix-s66-grants-r3 2): a sequence cell the LOCK decision reads as never written (a locked opener
   * with no grants), or a derived one. Its uses are read exactly as a written one's — impl#1's tree (tapeUseEvents),
   * every mention accounted for (tapeCoverageMiss), an element leaving a non-scalar tape only where nothing mutates in
   * place — because a use is where the tape can be written WITHOUT a write the lock decision reads (`` t`${@xs}` `` whose
   * tag pops; `JSON.stringify(@xs, rep)`; an `<each>` / `for … of` / `...@xs` element mutated through an alias). Any
   * write this walk classifies refuses (the lock decision did not read it); a `when … changes` subscription is no use
   * of the value. `{ type }` (no grants) or `{ refused }`.
   *
   * s490-fix-s66-grants-r4 F-B → r5 (r4 review F4, F2): a tape the uses admit is rewritten only where impl#1 COMPILES
   * the file CLEANLY — its compile of the final text returns with ZERO error-severity diagnostics (the compiler's own
   * fatal predicate). A compile that throws (a RangeError on input nested past its recursion, measured at 4,000 nested
   * `if`s) or reports an error leaves the legacy program's meaning unread, and so whether the rewrite keeps it. Then the
   * program impl#1 compiled — every JS artifact, and every non-`.scrml` file of the import closure (`auxSources`) — must
   * pass hostRebindSiteJs (no write rooted at a binding the program does not declare, no run-time key on one, no host
   * value entering the program's values, no code from text). Checked once per file (tapeProgramRefusal). Run whatever
   * `verify` says: it is the reading the rewrite rests on, not a verification of it (r5 — `verify: false` no longer opts
   * out; fail closed).
   */
  const tapeGrantsFor = (node, typeText, writeAttr, inChannel, unwritten = false) => {
    const g = tapeGrantsUnverified(node, typeText, writeAttr, inChannel, unwritten);
    if (g.refused) return g;
    const why = tapeProgramRefusal();
    if (why) return { refused: why };
    // s492-fix-s66-grants-r10 (#2447 r9 review HIGH-1 / MED-2, ⚠ INTERIM): every reading above rests on text scans (and
    // on impl#1's logic tokenizer) that read identifiers as ASCII. A project text holding an identifier spelled with a
    // non-ASCII character or a `\u` escape is refused whole, wherever the spelling stands (unreadIdSpelling). Checked
    // last, so it moves only a decision that would otherwise admit. PERMANENT: Unicode- and escape-aware reads
    // (g-fix-s66-grants-ascii-identifier-reads-s492).
    const sp = idSpellingSite();
    if (sp) return { refused: `the project text spells an identifier with a non-ASCII character or a \`\\u\` escape (${sp.where}: \`${sp.spelling}\`) — the text reads this rule rests on, and impl#1's own logic tokenizer, read identifiers as ASCII (INTERIM)` };
    return g;
  };
  // r10: the first such spelling in every text the tape decision reads — the final text (its reset-on-blanked reading
  // `rd` is a part of it), every file of the import closure (`.scrml` and host modules alike), every file scanned beside it
  let idSpellingMemo; // { where, spelling } | null
  const idSpellingSite = () => {
    if (idSpellingMemo !== undefined) return idSpellingMemo;
    idSpellingMemo = null;
    const here = (p) => relative(dirname(resolve(filePath)), absKey(filePath, p)) || basename(p);
    const texts = [["", src], ...project.map(([p, s]) => [here(p), s]), ...scanOnly.map(([p, s]) => [here(p), s])];
    for (const [label, text] of texts) {
      const t = String(text ?? "");
      const hit = unreadIdSpelling(t);
      if (hit) return (idSpellingMemo = { where: label ? `${label}:${lineOf(t, hit.at)}` : `line ${lineOf(t, hit.at)}`, spelling: hit.spelling.slice(0, 40) });
    }
    return idSpellingMemo;
  };
  let tapeProgramMemo; // null (admitted) | the refusal
  const tapeProgramRefusal = () => {
    if (tapeProgramMemo !== undefined) return tapeProgramMemo;
    // the text the rewrite is made in (after the chained rules) — a chained rule's own verify compile of some other text
    // decides nothing here
    const rd = compiledReadingOf(src);
    if (rd === null) return (tapeProgramMemo = "impl#1's compile of the file threw — the legacy program's meaning is unread");
    if (rd.errs.length > 0) return (tapeProgramMemo = `impl#1's compile of the file reports ${rd.errs.length === 1 ? "an error" : "errors"} (${rd.errs.join(", ")}) — the legacy program's meaning is unread`);
    // r8 NIT: an output the tool does not classify (OUTPUT_KEY_CLASSES) may hold program code it would not read — refused
    if (rd.unread.length > 0) return (tapeProgramMemo = `impl#1's compile emits an output the tool does not read (${rd.unread.join(", ")}) — the program it compiles is unread`);
    // the import closure's non-`.scrml` files (a `.js` / `.ts` host module) are not compiled: their own text is read with
    // the same rule (one acorn cannot parse — TypeScript, say — refuses); one absent from `auxSources` is unresolved
    // (`usesUnknown`, above)
    const hostFiles = Object.entries(opts.auxSources ?? {}).filter(([p]) => !/\.scrml$/i.test(p)).map(([p, s]) => ({ label: relative(dirname(resolve(filePath)), absKey(filePath, p)) || basename(p), code: String(s ?? "") }));
    for (const { label, code } of [...rd.js, ...hostFiles]) {
      const h = hostRebindSiteJs(code);
      if (!h) continue;
      const ls = code.lastIndexOf("\n", h.at - 1) + 1;
      const le = code.indexOf("\n", h.at);
      const snippet = code.slice(ls, le === -1 ? code.length : le).trim().slice(0, 100);
      return (tapeProgramMemo = `the program impl#1 compiles may rebind a host binding — ${h.why} (${label}, line ${lineOf(code, h.at)}: \`${snippet}\`); a tape's used-up reads and impl#1's runtime call host bindings with the value`);
    }
    return (tapeProgramMemo = null);
  };
  const tapeGrantsUnverified = (node, typeText, writeAttr, inChannel, unwritten = false) => {
    const name = node.name;
    const no = (why) => ({ refused: why });
    if (hasMeta) return no("a `^{}` meta block can write any cell at runtime");
    const pt = protoSite();
    if (pt) return no(`the project text may redefine a prototype (${tapeWhere(pt.fi, pt.at)}: \`prototype\` / \`__proto__\` / \`defineProperty\` / \`Reflect\`) — a tape's own methods and coercions (\`.join\`, \`.includes\`, \`\${@x}\`) would then run that code`);
    if (writeAttr) return no("a write-implying opener attribute (`server`, `persist=`, `reset-on=`, `debounced=`, `throttled=`, `pinned`) writes it outside this program's text");
    if (!unwritten && lifecycleCells.has(name)) return no("a `deps=` / `reset-on=` / `when … changes` names it");
    if (usesUnknown) return no(`a file impl#1 cannot read or resolve may use it${unextracted.length ? ` (${unextracted.join("; ")})` : ""}`);
    if (halfMigrated && !halfMigratedClear) return no(HALF_MIGRATED);
    if (tapeLoopHeads) return no("the project holds a §49 loop head (`for (cond)` / `for { … }`) impl#1 does not read as a loop");
    const r0 = resolver.resolveCell(0, name);
    if (!r0 || r0.file !== 0 || r0.decls.length !== 1 || r0.decls[0] !== node) return no("the name has more than one declaration");
    const t = String(typeText ?? "").trim();
    const isMap = /^\[[\s\S]*:[\s\S]*\]$/.test(t);
    const tm = isMap ? null : t.match(/^([\s\S]*?)\[\s*\]$/);
    const elem = tm ? tm[1].trim() : "";
    // (a cell with no grants to write carries its type as it is: an element type not read here is not scalar)
    if (!unwritten && !isMap && !(/^[A-Za-z_$][\w$]*(?:\([^()[\]]*\))?$/.test(elem) || /^\([^()[\]]*\)$/.test(elem))) {
      return no(`its type \`${t}\` is not one tape of a named / parenthesized element type (a tape of tapes takes grants at every level, §66.12.6 rule 1)`);
    }
    const grants = new Set();
    // a map's values (`[K:V]`, unwritten only): scalar when V is one scalar name
    const mapValue = isMap ? (t.match(/^\[[^:[\]()]*:\s*([A-Za-z_$][\w$]*)\s*\]$/)?.[1] ?? "") : "";
    const scalar = TAPE_SCALAR_ELEMS.has(isMap ? mapValue : elem.replace(/\(.*\)$/s, ""));
    let shareable = null; // a written value that may be held elsewhere (the first one, for the message)
    let escape = null; // an element leaves the tape (the first one)
    // s490-fix-s66-grants-r5 (r4 review rt4/sc1): impl#1 does not check a tape's ELEMENT type — `<xs>: string[]` takes
    // `@xs = [...@xs, o]` with `o` an object, and `o.n = 9` then mutates the tape's element. A scalar element type is
    // trusted only where every value written in is a primitive by construction (freshElement / freshLiteral); the first
    // write that is not one makes the tape's elements possibly shared objects (sharing, escape and compare read it so)
    let scalarLie = null;
    let compare = null; // `.includes` / `.indexOf` … on elements (the first one) — decided once the writes are read
    // the same for a never-written / DERIVED tape: its elements are what its initializer holds — a literal of primitives,
    // or a `.map(…)` whose callback returns a primitive by construction; anything else may hold an object
    // (`const <ys>: string[] = @xs.map((x) => ({ n: 1 }))`)
    if (unwritten && scalar && !isMap) {
      const ie = node.initExpr ?? null;
      const lam = ie && ie.kind === "call" && ie.callee && ie.callee.kind === "member" && ie.callee.property === "map" && Array.isArray(ie.args) && ie.args.length === 1 ? tapeLambda(ie.args[0])?.node : null;
      const lb = lam && lam.kind === "lambda" && lam.body && lam.body.kind === "expr" ? lam.body.value : null;
      const cellOfIe = (z) => (z && z.kind === "ident" && typeof z.name === "string" && z.name.startsWith("@") ? z.name.slice(1) : null);
      if (!(ie && (primitiveArray(ie, name, cellOfIe) || (lb && primitiveElement(lb, name))))) scalarLie = "its initializer (a derived value may hold an object)";
    }
    for (let fi = 0; fi < cellFiles.length; fi++) {
      const r = resolver.resolveCell(fi, name);
      if (r && !(r.file === 0 && r.decls.length === 1 && r.decls[0] === node)) {
        // another declaration's name there — but a component that file exports is EXPANDED into the importer and
        // its `@name` runs against the importer's cell (measured: impl#1 emits the expanded handler in the
        // importer's chunk scope, `_scrml_cs_reactive_get("xs")`), so a mention there may be a use of this cell
        // (s490-fix-s66-grants-r1 QUESTION aux_own_decl) — fail closed on any mention (a component body impl#1
        // holds as raw text is in no tree node this rule walks: the lexical mention, not an event, is the test).
        // Only a file of this file's import closure (`auxSources`) can be expanded into it; a file the CLI scans
        // beside it (`scanSources` — another route, its own chunk scope) declaring the name keeps its own cell.
        // ⚠ INTERIM: any mention refuses — PERMANENT reads which mentions impl#1 expands into the importer
        // (a component body) and which run in the declaring module's own scope (a function body), and refuses
        // only the first (g-fix-s66-grants-same-name-in-import-closure-s490).
        const other = cellFiles[fi].scanOnly ? undefined : mentionsOf(fi, name)[0];
        if (other !== undefined) return no(`\`@${name}\` is declared again in another project file, and its mention there (${tapeWhere(fi, other)}) may run against this cell (a component that file exports is expanded into the importer, in the importer's cell scope)`);
        continue;
      }
      const evs = tapeEventsOf(fi, name);
      for (const e of evs) {
        const at = e.span ? ` (${tapeWhere(fi, e.span.start)})` : "";
        if (e.cls === "safe") continue;
        if (e.cls === "unsafe") {
          if (unwritten && e.dep) continue; // a `when … changes` subscription (a derived cell's): no use of the value
          return no(`${e.why}${at}`);
        }
        if (unwritten && e.cls === "write") return no(`${e.why}${at} — a write this rule reads where the lock decision reads none`);
        if (e.cls === "index") {
          if (isMap && e.used) continue;
          if (unwritten && isMap) { escape ??= `a map read \`@${name}[k]\` whose value is held${at}`; continue; } // an element leaves it
          return no(isMap ? `a map read \`@${name}[k]\` whose value is held${at}` : `an index read \`@${name}[i]\`${at} (out of range JS reads \`undefined\`; §66.12.8 traps)`);
        }
        if (e.cls === "compare") {
          if (!isMap && TAPE_SCALAR_ELEMS.has(elem.replace(/\(.*\)$/s, ""))) { compare ??= `\`.${e.method}(…)\` compares elements${at} (JS by reference, §45 by value)`; continue; }
          return no(`\`.${e.method}(…)\` compares elements${at} (JS by reference, §45 by value)`);
        }
        if (unwritten && isMap && e.cls === "elem") { escape ??= `${e.why}${at}`; continue; }
        if (isMap) return no(`${e.cls === "write" ? `a write of the map (${e.why})` : `${e.why} of the map`}${at} — a map's §59 write contract is not this rule's`);
        if (e.cls === "elem") { escape ??= `${e.why}${at}`; continue; }
        if (e.cls === "write") {
          grants.add(e.grant);
          // a whole value that may be held elsewhere (`@x = v`), or an element written in that may be (`[...@x, t]`) —
          // on a scalar tape too: impl#1 does not check that `t` is a primitive (r5, scalarLie above)
          // s492-fix-s66-grants-r6: the result of a call impl#1 places on the server is fresh (decoded off the wire, no other
          // holder — ruling:user-voice-scrml.md-S492-server-call-result-fresh); any other call's result may be held elsewhere
          // r11: a server call's result is fresh only where the compiled program also shows no in-place site that may reach
          // a cell value (the compiled-JS reading admits; the names serverFresh reads are a text-checked precondition)
          const fresh = e.fresh || (Array.isArray(e.freshCalls) && e.freshCalls.every((c) => serverFresh().has(c)) && !cellReachSite());
          if (!fresh && (e.grant === "replace" || e.grant === "append" || e.grant === "prepend")) shareable ??= `${e.why}${at}${scalar && e.grant !== "replace" && !e.prim ? ` (a \`${elem}\` tape — but impl#1 does not check a tape's element type: the value written in may be an object)` : ""}`;
          // a write that puts a value in (not `pop` / `shift` / `filter` / `reverse`, which keep the tape's own elements) that
          // is not a primitive by construction (a FRESH `{ n: 1 }` is still an object)
          if (scalar && !e.prim && (e.grant === "replace" || e.grant === "append" || e.grant === "prepend" || (e.grant === "write" && !e.keeps && !e.selfEdit))) scalarLie ??= `${e.why}${at}`;
          continue;
        }
        return no(`an unclassified use${at}`);
      }
      // every mention accounted for (after the uses, so a refused use names itself rather than the mention
      // its refusal left unread)
      const miss = tapeCoverageMiss(cellFiles[fi].source ?? "", name, evs, mentionsOf(fi, name));
      if (miss >= 0) return no(`a mention of \`@${name}\` impl#1's tree does not account for (${tapeWhere(fi, miss)})`);
      // belt and braces — impl#1's write events (writeEvents: the reading the lock decision rests on), matched
      // WRITE BY WRITE to this rule's classified writes (s490-fix-s66-grants-r1 LOW-3; a per-file "some write"
      // check let a second write in the file hide behind the first): each must meet its own classified write
      const unmatched = unmatchedWriteEvent(writeSitesOf(fi, name), evs);
      if (unmatched) {
        return no(`impl#1's write events read a write of \`@${name}\` (${tapeWhere(fi, unmatched.span?.start ?? 0)}) that this rule's reading of the tree does not classify`);
      }
    }
    const scalarElems = scalar && !scalarLie;
    if (compare && !scalarElems) return no(`${compare} — and a value written in may not be a ${elem} (impl#1 does not check a tape's element type: ${scalarLie})`);
    if (shareable || (escape && !scalarElems)) {
      const ip = inPlaceSite();
      if (ip) {
        const lie = !shareable && scalar ? ` (a \`${elem}\` tape — but a value written in may not be one: impl#1 does not check a tape's element type, ${scalarLie})` : "";
        const what = shareable ? `a written value that may also be held elsewhere — ${shareable}` : `an element of the \`${isMap ? t : elem}\` ${isMap ? "map" : "tape"} leaves it — ${escape}${lie}`;
        return no(`${what}; and the project may mutate a value in place (${inPlaceWhere(ip)}), which under §66 value semantics would no longer reach the cell`);
      }
    }
    if (grants.size === 0) return { type: t };
    // a `<channel>` cell is synced: each local write is sent as the EDIT it makes and checked against the
    // grants at the receiving end (§38.4.2, S478) — a protocol impl#1 does not have (it sends the value)
    if (inChannel) return no("a `<channel>` cell is synced by the edit each write makes (§38.4.2) — impl#1 syncs the whole value");
    const resize = [...grants].some((g) => TAPE_RESIZING.has(g));
    const list = grants.has("replace")
      ? [...(resize ? ["free"] : []), "replace"]
      : [...(resize ? ["free"] : []), ...TAPE_EDIT_ORDER.filter((g) => grants.has(g))];
    return { type: `${elem}[${list.join(", ")}]` };
  };
  /** Does a legacy initializer provably read no cell and call nothing (a literal tree)? */
  const initReadsNoCell = (e) => {
    if (!e || typeof e !== "object") return false;
    switch (e.kind) {
      case "lit": return !(e.litType === "template" && e.hasInterpolation);
      case "unary": return (e.op === "-" || e.op === "+") && initReadsNoCell(e.argument);
      case "array": return Array.isArray(e.elements) && e.elements.every(initReadsNoCell);
      case "object": return Array.isArray(e.props) && e.props.every((p) => p && p.kind === "prop" && !p.computed && initReadsNoCell(p.value));
      case "map-lit": return Array.isArray(e.entries) && e.entries.every((x) => x && initReadsNoCell(x.key) && initReadsNoCell(x.value));
      case "ident": return typeof e.name === "string" && /^\.[A-Za-z_$][\w$]*$/.test(e.name);
      default: return false;
    }
  };
  /** Cells written with NO `:T` (a derived cycle, §66.3 rule 8): an inferred node of the int decision. */
  const untypedWritten = new Set(); // node
  for (const { node, stack } of decls) {
    const off = node.span?.start ?? 0;
    const rule = node.isConst ? "const-cell" : "rhs-decl";
    if (!enabled.has(rule)) continue;
    if (dupDecls.has(node) && fileScopeAt(stack)) continue; // reported once, by name (§7.6, above)
    const parentDecl = stack.some((a) => a.kind === "state-decl");
    if (parentDecl) { block(rule, off, "field of a compound cell (Tier 2 — `<x:struct>` rewrite owed)"); continue; }
    if (Array.isArray(node.children) && node.children.length > 0) {
      block(rule, off, "compound cell with child declarations (Tier 2 — `<x:struct>` rewrite owed)");
      continue;
    }
    if (stack.some((a) => a.kind === "function-decl" || a.kind === "engine-decl")) { block(rule, off, "declaration inside a function / engine body"); continue; }
    if (!atDepth0(stack)) { block(rule, off, "declaration in a free-text markup body (not a program / page / channel / db / theme item body — §66.2.5)"); continue; }
    if (inUnsplitLogic(stack)) { block(rule, off, `declaration in a \`\${}\` logic block ${unsplitLogicWhere(stack)} (unwrap-logic splits only the program's own top-level blocks — a §66 opener may not stand inside \`\${}\`)`); continue; }
    if (node.shape === "decl-with-spec" || node.renderSpec) { block(rule, off, "Shape 2 `<x …> = <input …/>` (→ `renders`, CTX — ⚑ O25)"); continue; }
    if (node.isConst && node.shape !== "derived") { block(rule, off, `const declaration of shape '${node.shape}'`); continue; }
    if (!node.isConst && node.shape !== "plain") { block(rule, off, `declaration of shape '${node.shape}'`); continue; }
    const site = parseDeclSite(src, node, filePath);
    if (site.blocked) { block(rule, off, site.blocked); continue; }
    if (!site.noInit && node.initExpr && (node.initExpr.kind === "markup" || /^</.test(src.slice(site.exprStart, site.exprStart + 1)))) {
      block(rule, off, "markup-valued initializer (⚑ O24)");
      continue;
    }
    // attributes
    const attrToks = splitAttrTokens(site.attrsText);
    const badAttr = attrToks.find((t) => {
      const nm = attrName(t);
      return !(CARRIED_ATTRS.has(nm) || isUniversalCorePredicate(nm));
    });
    if (badAttr) { block(rule, off, `opener attribute \`${badAttr}\` has no mechanical §66 spelling`); continue; }
    const writeAttr = attrToks.some((t) => WRITE_IMPLYING_ATTRS.has(attrName(t)));
    const outsideAttr = attrToks.some((t) => OUTSIDE_VALUE_ATTRS.has(attrName(t)));
    if (site.annotation && hasTopLevelSpace(site.annotation)) {
      const union = bareUnionSpelling(site.annotation);
      if (!union) {
        block(rule, off, `type \`${site.annotation}\` has a space at its top level that is not a union's \`|\` — how it stands in an opener is not ruled (§66.2.4 rules refinement / lifecycle / union types only)`);
        continue;
      }
      site.annotation = union; // §66.2.4 (S451): a union stands bare in the opener, written with `|`
    }
    // SPEC §7 "`T?` sugar. Postfix `?` is syntactic sugar for `T | not`": the opener spells the union
    // (the bootstrap's opener parser takes `T | not`, not the sugar — S239 r2 L-A).
    if (site.annotation) site.annotation = optionalAsUnion(site.annotation);
    if (site.annotation && /^\{/.test(site.annotation.trim())) {
      block(rule, off, "anonymous record type annotation (no §66 spelling — a named `:struct` is owed)");
      continue;
    }
    // Shape 4 (no `=`): the value is the canonical empty impl#1's AST synthesized (`node.init`).
    const exprText = site.noInit ? node.init : src.slice(site.exprStart, site.exprEnd);
    const cls = classifyInit(node.initExpr, exprText, site.annotation, enums);
    if (cls.kind === "blocked") { block(rule, off, cls.reason); continue; }
    const sequence = !!cls.sequence || isSequenceType(cls.type ?? site.annotation);
    let isLet = false;
    let tapeType = null; // a written sequence's type with its grants (tapeGrantsFor)
    if (!node.isConst) {
      const written = hasMeta || writeAttr || projectUnknown || writes.has(node.name)
        || lifecycleCells.has(node.name) || allSources.some((s) => lexicalWritten(s, node.name, sequence));
      const readsNoCell = cls.kind === "literal";
      isLet = written || !readsNoCell; // S449 dialect ruling 2 (amended §66.21 row 1)
      if (isLet && sequence && written) {
        // §66.21 row 1: "a written sequence → the least set of §66.12 axes its writes use" — a LOCKED
        // opener whose type carries the grants (`let` on a tape is E-GRANT-LET-ON-SEQUENCE). Its
        // initializer must read no cell: a locked declaration whose initializer reads one is DERIVED
        // (§66.9 rule 3), which a seeded legacy cell is not (S449 dialect ruling 2).
        const WS = "written sequence — its grants are the least §66.12 axes its writes use (CTX — grants)";
        if (!site.noInit && !(readsNoCell || initReadsNoCell(node.initExpr))) {
          block(rule, off, `${WS}, and its initializer may read a cell (a locked tape whose initializer reads a cell is derived, §66.9; \`let\` on a tape is E-GRANT-LET-ON-SEQUENCE)`);
          continue;
        }
        const g = tapeGrantsFor(node, cls.type ?? site.annotation, writeAttr, stack.some((a) => a.kind === "markup" && a.tag === "channel"));
        if (g.refused) { block(rule, off, `${WS} — not mechanical here: ${g.refused}`); continue; }
        tapeType = g.type;
        isLet = false;
      } else if (isLet && sequence) {
        block(rule, off, "sequence with a reactive / non-literal initializer (`let` on a sequence is E-GRANT-LET-ON-SEQUENCE)");
        continue;
      }
    } else if (cls.kind === "literal" && !cls.type && !site.annotation) {
      // a literal derived value: the inferred type is fine (string / bool)
    }
    // every OTHER sequence cell — locked with no write the lock decision reads, or derived — has its uses read as a
    // written one's (s490-fix-s66-grants-r3 2: the lock path ran no use walk, so `` t`${@xs}` `` whose tag pops reached a
    // locked tape); an inferred type is read once it is known (the deferred pass)
    if (sequence && !tapeType && !cls.infer) {
      const g = tapeGrantsFor(node, cls.type ?? site.annotation, writeAttr, false, true);
      if (g.refused) { block(rule, off, `${LOCKED_SEQ} — not mechanical here: ${g.refused}`); continue; }
    }
    if (cls.infer) {
      // rule 5 types a declaration from ITS OWN initializer — a second declaration of the name changes
      // nothing here; a READ of the name is what two declarations make ambiguous (ctx.cellType)
      deferred.set(node, { node, site, attrToks, isLet, rule, off, cls, writeAttr, outsideAttr });
      continue;
    }
    const type = cls.type ?? site.annotation ?? null;
    if (node.isConst && !type && cls.kind !== "literal") { block(rule, off, "derived value needs a type (CTX — O35)"); continue; }
    // Shape 4 whose synthesized value is not a plain default — a refinement (the §53 check on the
    // base empty: E-REFINEMENT-NO-DEFAULT) or a bare `T` with no canonical empty (`not` + the implicit
    // `(not to T)` lifecycle) — is written as O31's own no-`=` form `<x:T/>`, which SPEC §66.2.2 rules
    // to mean exactly that; an explicit `=0` / `=not` would change the program's diagnostics.
    const bareShape4 = !!site.noInit && !!(node.implicitNotLifecycle || node.refinementNoRhsBase);
    const ownValue = bareShape4 ? "" : `=${cls.valueText}`;
    const openerOf = (t) => `${isLet ? "let " : ""}<${node.name}${t ? `:${t}` : ""}${ownValue}${attrToks.length ? " " + attrToks.join(" ") : ""}/>`;
    // An untyped INTEGER literal (§66.3 rule 3: `int`) that impl#1 runs as a JS number: `:int` or
    // `:number` is decided from its uses, after the loop (S486 ruling — the use-analysis section).
    if (!site.annotation && type === "number" && cls.kind === "literal" && isIntLiteralExpr(node.initExpr)) {
      undecided.set(node, { node, rule, off, site, writeAttr, outsideAttr, opener: openerOf });
      continue;
    }
    pushCellEdit(node, rule, off, site.start, site.end, openerOf(tapeType ?? type));
    const litType = node.initExpr?.kind === "lit" ? inferOwnValueType(node.initExpr, null).type : undefined;
    if (tapeType || type || litType) twinTypes.set(node, tapeType ?? type ?? litType);
  }

  // ---- untyped non-literal own values: §66.3 rules 5–10 (O35(d), RULED S462) ----------------------
  // Rule 5: "An own value written without `:T` whose initializer is not a literal takes its type from
  // its INITIALIZER, and from nothing else". The type is computed from the inferable set and WRITTEN
  // (rule 9 requires `:T` at `persist=` / server / export, and a written base type means the same as
  // the inferred one — rule 6). An `int` result whose int-ness comes only from untyped integer
  // literals or `.length` (`jsNumber` — impl#1 reads those as JS numbers, it has no `int` inference),
  // or that reads an undecided cell (`vars`), is itself UNDECIDED: `:int` or `:number` from its uses,
  // together with the cells it reads (S486 ruling; S239 r4 HIGH-C refused it unconditionally). An
  // `int` that a DECLARED type gives (an `int` cell, a `-> int` return) stays `int`, as the existing
  // rules carry an `int` annotation verbatim. Anything outside the set stays reported, never guessed.
  {
    // A callee resolves only to a FILE-SCOPE function (S239 r1 L2): not one nested in a function /
    // engine / component / cell body or in a free-text markup body. A name with any other declaration
    // in the file (nested, or a second one) is ambiguous — the call is reported.
    const fnDecls = new Map();
    walkAst(ast, (n, stack) => {
      if (n.kind !== "function-decl" || typeof n.name !== "string") return;
      const nested = !atDepth0(stack) || stack.some((a) => a.kind === "function-decl" || a.kind === "engine-decl" || a.kind === "component-def" || a.kind === "state-decl");
      fnDecls.set(n.name, [...(fnDecls.get(n.name) ?? []), { n, nested }]);
    });
    const fnReturn = (name) => {
      const ds = fnDecls.get(name);
      if (!ds || ds.length !== 1 || ds[0].nested) return null;
      const f = ds[0].n;
      if (f.canFail || f.isServer || (f.fnKind !== "function" && f.fnKind !== "fn") || typeof f.returnTypeAnnotation !== "string") return null;
      const rt = f.returnTypeAnnotation.trim();
      return rt && !/!/.test(rt) ? rt : null;
    };
    const inferred = new Map(); // deferred node → its type (`fin`)
    const visiting = []; // deferred nodes
    const ctx = { enums, payloads: enumPayloads, fnReturn, cellType: null };
    /** A deferred declaration's type, from its own initializer (memoized; a cycle is not stored). */
    const finOf = (node) => {
      if (inferred.has(node)) return inferred.get(node);
      const at = visiting.indexOf(node);
      if (at >= 0) return { outside: `the cycle ${[...visiting.slice(at), node].map((m) => "@" + m.name).join(" → ")}`, cycle: visiting.slice(at) };
      visiting.push(node);
      const res = inferOwnValueType(node.initExpr, ctx);
      visiting.pop();
      const fin = res.outside ? res : { type: res.type, undecided: res.type === "int" && (!!res.jsNumber || hasVars(res)) };
      inferred.set(node, fin);
      return fin;
    };
    ctx.cellType = (name) => {
      const r = resolver.resolveCell(0, name);
      if (!r || r.file !== 0 || r.decls.length !== 1) return { outside: `\`@${name}\` (not one declaration in this file)` };
      const d = r.decls[0];
      if (undecided.has(d)) return { type: "int", vars: [name] };
      if (twinTypes.has(d)) return { type: baseType(twinTypes.get(d)) };
      if (!deferred.has(d)) return { outside: `\`@${name}\` (its declaration is not rewritten)` };
      return asRead(name, finOf(d));
    };
    // How a reader sees an inferred cell: an undecided one is an `int` whose spelling is still open —
    // a reader of it carries it in `vars` (is `int` only if it is).
    const asRead = (name, fin) => {
      if (fin.outside) return fin;
      return fin.undecided ? { type: "int", vars: [name] } : { type: fin.type };
    };
    // A locked sequence cell whose type is inferred here has its uses read as every other locked one's
    // (s490-fix-s66-grants-r3 2) — BEFORE any reader's type is taken from it: a refused one leaves `deferred`, so a
    // declaration reading it is outside the inferable set (`its declaration is not rewritten`), as for a cell the main
    // pass refused; the types read so far are recomputed without it.
    {
      const refusedLocked = [];
      for (const [node, d] of deferred) {
        if (d.isLet) continue;
        const res = finOf(node);
        const type = res.outside ? null : res.type;
        if (!(d.cls.sequence || isSequenceType(type))) continue;
        const g = tapeGrantsFor(node, type, d.writeAttr, false, true);
        if (g.refused) refusedLocked.push([node, d, g.refused]);
      }
      for (const [node, d, why] of refusedLocked) {
        deferred.delete(node);
        block(d.rule, d.off, `${LOCKED_SEQ} — not mechanical here: ${why}`);
      }
      if (refusedLocked.length > 0) inferred.clear();
    }
    for (const [node, d] of deferred) {
      const { site, attrToks, isLet, rule, off, cls, writeAttr, outsideAttr } = d;
      const name = node.name;
      const res = finOf(node); // its own initializer, whatever else declares the name (S239 #2254 LOW-R1)
      let type = null;
      if (res.outside) {
        // Rule 8: "A cycle outranks this rule" — on a cycle of derived values E-DERIVED-CIRCULAR-DEP
        // is reported and E-DECL-TYPE-NOT-INFERABLE is not, so a cycle of `const` cells is written untyped.
        const cyc = res.cycle;
        const derivedCycle = !!cyc && cyc.includes(node) && cyc.every((m) => deferred.has(m) && m.isConst);
        if (!derivedCycle) { block(rule, off, `non-literal initializer outside §66.3 rule 5's inferable set: ${res.outside} (O35(d) — needs a \`:T\`)`); continue; }
        untypedWritten.add(node); // written with no `:T`: the bootstrap infers it from its initializer
      } else {
        if (isLet && isSequenceType(res.type)) { block(rule, off, "sequence with a reactive / non-literal initializer (`let` on a sequence is E-GRANT-LET-ON-SEQUENCE)"); continue; }
        type = res.type;
      }
      const openerOf = (t) => `${isLet ? "let " : ""}<${name}${t ? `:${t}` : ""}=${cls.valueText}${attrToks.length ? " " + attrToks.join(" ") : ""}/>`;
      // A §66.3-`int` value impl#1 runs as a JS number (S239 r4 HIGH-C refused it outright): `:int` or
      // `:number` from its uses, together with the undecided cells it reads (S486 ruling).
      if (!res.outside && res.undecided) { undecided.set(node, { node, rule, off, site, writeAttr, outsideAttr, opener: openerOf }); continue; }
      pushCellEdit(node, rule, off, site.start, site.end, openerOf(type));
    }

    // ---- `:int` or `:number` for the undecided cells, from their uses (S486 ruling) ------------------
    // ruling:user-voice-scrml.md-S486-fix-literal-int-from-uses — see the use-analysis section.
    if (undecided.size > 0) decideUndecided(fnDecls, inferred);
  }

  /**
   * Classify every use of every undecided cell across the project (useEvents + coverage + writes),
   * decide them (decideIntCells), write each decided cell's opener, report each refused one — and
   * refuse with it every rewritten declaration whose initializer reads it where its `int` / `number`
   * type matters (S239 r5 MED-R5: never typed on an assumption the tool refused to make).
   */
  function decideUndecided(fnDecls, inferred) {
    /** The ONE file-0 declaration `@name` in cellFiles[fi] resolves to (null: none, or two). */
    const oneDecl = (fi, name) => {
      const r = resolver.resolveCell(fi, name);
      return r && r.file === 0 && r.decls.length === 1 ? r.decls[0] : null;
    };
    /** The undecided declaration `@name` in cellFiles[fi] reads (null when it reads none). */
    const ownNode = (fi, name) => {
      const d = oneDecl(fi, name);
      return d && undecided.has(d) ? d : null;
    };
    /** Is `@name` in cellFiles[fi] this file's undecided cell `name`? */
    const own = (fi, name) => !!ownNode(fi, name);
    /** The cell this run writes with no `:T` (an inferred node) `@name` in cellFiles[fi] reads (or null). */
    const untypedNode = (fi, name) => {
      const d = oneDecl(fi, name);
      return d && untypedWritten.has(d) && cellEdits.has(d) ? d : null;
    };
    const untypedCell = (fi, name) => !!untypedNode(fi, name);
    /** The type this run writes for a decided file-0 declaration (literal-inferred, annotated or O35(d)). */
    const writtenType = (d) => {
      if (twinTypes.has(d)) return twinTypes.get(d);
      const f = inferred.get(d);
      return f && !f.outside && !f.undecided ? f.type : null;
    };
    const declaredType = (fi, name) => {
      const r = resolver.resolveCell(fi, name);
      if (!r || r.decls.length !== 1) return null;
      const d = r.decls[0];
      if (typeof d.typeAnnotation === "string" && d.typeAnnotation.trim()) return d.typeAnnotation.trim();
      return r.file === 0 && cellEdits.has(d) ? writtenType(d) : null;
    };
    // struct field types (a `type-decl` declared once across the project) and type aliases
    const typeRaw = new Map();
    for (const f of cellFiles) {
      walkAst(f.ast, (n) => {
        if (n.kind === "type-decl" && typeof n.name === "string") typeRaw.set(n.name, typeRaw.has(n.name) ? null : n);
      });
    }
    const fields = (t) => {
      const d = typeRaw.get(String(t).trim());
      return d && d.typeKind === "struct" ? structFieldTypes(d.raw) : null;
    };
    /** A position type, an alias expanded (`type Pos = int(>0)` → `int(>0)`): does it admit `int` but not `number`? */
    const intOnly = (t, depth = 0) => {
      if (admitsIntNotNumber(t)) return true;
      const d = typeRaw.get(String(t).trim());
      return !!d && depth < 8 && d.typeKind !== "struct" && d.typeKind !== "enum" && typeof d.raw === "string" && intOnly(d.raw.replace(/^\s*=\s*/, ""), depth + 1);
    };
    const where = (fi, off) => (fi === 0 ? ` (line ${lineOf(src, off)})` : ` (${relative(dirname(resolve(filePath)), cellFiles[fi].path) || basename(cellFiles[fi].path)}:${lineOf(cellFiles[fi].source ?? "", off)})`);
    /** A pseudo node's key (a local / an untyped function's return in cellFiles[fi]). */
    const pkey = (fi, id) => `${fi}|${id}`;
    /** One use, classified: { cls: int | number | neutral | unclear | edge, why, to }. */
    const classify = (ev, fi) => {
      const s = ev.sink;
      switch (s.k) {
        case "neutral": return { cls: "neutral" };
        case "div": return { cls: "number", why: "an operand of `/`" };
        case "unclear": return { cls: "unclear", why: s.why };
        case "type": return intOnly(s.type) ? { cls: "int", why: `a position typed \`${s.type}\`` } : { cls: "neutral" };
        case "node": return { cls: "edge", to: pkey(fi, s.id), why: "flows into a local / a function's inferred return" };
        case "cell": {
          const to = ownNode(fi, s.name) ?? untypedNode(fi, s.name);
          if (to) return { cls: "edge", to, why: `flows into \`@${s.name}\`` };
          const t = declaredType(fi, s.name);
          if (!t) return { cls: "unclear", why: `flows into \`@${s.name}\`, a cell whose type this run does not write` };
          return intOnly(t) ? { cls: "int", why: `flows into the \`${t}\` cell \`@${s.name}\`` } : { cls: "neutral" };
        }
        default: return { cls: "unclear", why: "an unclassified position" };
      }
    };
    /** Is `@name` (as cellFiles[fi] resolves it) certainly not an integer — a number / string / bool cell? */
    const nonIntCell = (fi, name) => {
      if (own(fi, name)) return false;
      const t = declaredType(fi, name);
      if (!t) return false;
      return topLevelUnionParts(t.replace(/\?\s*$/, "")).every((p) => /^(number|string|bool|boolean|not)(\s*\(.*\))?$/s.test(p.trim()));
    };
    /** File-scope functions of a project file (file 0: the O35(d) table) → the one named: `{ params, node, untypedReturn }`. */
    const sigOf = (fi) => {
      const fns = fi === 0 ? fnDecls : fileFunctions(cellFiles[fi].ast);
      return (name) => {
        const ds = fns.get(name);
        if (!ds || ds.length !== 1 || ds[0].nested) return null;
        const n = ds[0].n;
        return { params: Array.isArray(n.params) ? n.params : [], node: n, untypedReturn: !(typeof n.returnTypeAnnotation === "string" && n.returnTypeAnnotation.trim()) };
      };
    };
    const walks = cellFiles.map((f, fi) => useEvents(f.ast, { sig: sigOf(fi), fields, nonIntCell: (x) => nonIntCell(fi, x), filePath: f.path, source: f.source ?? "",
      // only an ANNOTATED declaration — an undecided / untyped cell stays a `cell` sink
      declType: (x) => { const r = resolver.resolveCell(fi, x); const d = r && r.decls.length === 1 ? r.decls[0] : null; return d && typeof d.typeAnnotation === "string" && d.typeAnnotation.trim() ? d.typeAnnotation.trim() : null; } }));
    // OPT-IN `--boot-reads`: in a half-migrated project whose §66 declarations the bootstrap read
    // (s66DeclReads), impl#1's events INSIDE a declaration's / instance's extent are its reading of §66 text
    // as markup — dropped; the bootstrap's (s66DeclUseEvents) take their place. Per extent, a cell with more
    // lexical `@name` mentions there than reads in the parse is unclear (s66Uncovered, below).
    const s66Uncovered = []; // [{ fi, name, at }] | [{ node, why }]
    const s66Unseen = []; // paths: a §66 declaration / instance in a file impl#1 does not read
    if (halfMigratedRead) {
      const seen = new Set();
      const names = new Set([...undecided.keys(), ...untypedWritten].map((n) => n.name));
      cellFiles.forEach((f, fi) => {
        const items = s66Reads.files.get(f.path);
        if (!items) return;
        seen.add(f.path);
        const inside = (ev) => ev.span && items.some((it) => ev.span.start >= it.start && ev.span.start < it.end);
        const kept = walks[fi].events.filter((ev) => !inside(ev));
        const raw = s66Entries.find((e) => e.path === f.path)?.source ?? f.source ?? "";
        for (const it of items) {
          const { events, reads } = s66DeclUseEvents(it, raw, (x) => nonIntCell(fi, x));
          kept.push(...events);
          for (const name of names) {
            const ats = lexicalMentions(raw, name).filter((at) => at >= it.start && at < it.end);
            if (ats.length > (reads.get(name) ?? 0)) s66Uncovered.push({ fi, name, at: ats[0] });
          }
        }
        walks[fi] = { ...walks[fi], events: kept };
      });
      // a §66 declaration / instance in a file impl#1's front end did not read: no tree to merge into —
      // every undecided cell is unclear (pushed in the loop below, ahead of the generic "a file impl#1
      // cannot read" use, so the refusal names the file and the reason; S239 r1 MED-1)
      for (const path of s66Reads.files.keys()) if (!seen.has(path)) s66Unseen.push(path);
    }

    // The decision graph: every undecided cell, and every local / untyped function return of every
    // project file (inferred nodes — the bootstrap types them from what flows into them).
    const loopHeads = allSources.some((t) => typeof t === "string" && S49_LOOP_TEXT.test(t));
    // An undecided / untyped cell's key is its declaration NODE (two same-named ones are two nodes).
    const cellLabel = (n) => `\`@${n.name}\``;
    const cells = new Map([...undecided.keys()].map((n) => [n, { uses: [], label: cellLabel(n) }]));
    for (const n of untypedWritten) if (untypedNode(0, n.name) === n) cells.set(n, { uses: [], label: cellLabel(n), inferred: true });
    walks.forEach((w, fi) => {
      for (const l of w.locals) cells.set(pkey(fi, l.id), { uses: [], label: `the local \`${l.name}\``, inferred: true });
      for (const name of w.fns.keys()) cells.set(pkey(fi, `fn:${name}`), { uses: [], label: `the inferred return of \`${name}()\``, inferred: true });
    });
    for (const [node] of undecided) {
      const u = cells.get(node).uses;
      if (resolver.resolveCell(0, node.name)?.decls.length !== 1) u.push({ cls: "unclear", why: "the name has two declarations" });
      if (halfMigrated && !halfMigratedClear && !halfMigratedRead) u.push({ cls: "unclear", why: s66Reads && s66Reads.why ? `${HALF_MIGRATED} (${s66Reads.why})` : HALF_MIGRATED });
      if (halfMigratedRead && s66Reads.names.get(resolve(filePath))?.has(node.name)) u.push({ cls: "unclear", why: `a §66 declaration also declares \`${node.name}\` (which declaration \`@${node.name}\` names is not resolved here)` });
      if (usesMeta) u.push({ cls: "unclear", why: "a `^{}` meta block can read any cell at runtime" });
      if (loopHeads) u.push({ cls: "unclear", why: "the file / project holds a §49 loop head (`for (cond)` / `for { … }`) impl#1 does not read as a loop" });
      for (const path of s66Unseen) u.push({ cls: "unclear", why: `a §66 declaration in a file impl#1 does not read (${path})` });
      if (usesUnknown) u.push({ cls: "unclear", why: `a file impl#1 cannot read or resolve may use it${unextracted.length ? ` (${unextracted.join("; ")})` : ""}` });
    }
    for (const x of s66Uncovered) {
      const key = x.node ?? ownNode(x.fi, x.name) ?? untypedNode(x.fi, x.name);
      if (key && cells.has(key)) cells.get(key).uses.push({ cls: "unclear", why: x.why ?? `a mention inside a §66 declaration the bootstrap's parse does not account for${where(x.fi, x.at)}` });
    }
    cellFiles.forEach((f, fi) => {
      const { events, locals, fns } = walks[fi];
      const nodeOf = (ev) => (ev.pseudo ? pkey(fi, ev.name) : ownNode(fi, ev.name) ?? untypedNode(fi, ev.name));
      for (const ev of events) {
        const key = nodeOf(ev);
        if (!key || !cells.has(key)) continue;
        const c = classify(ev, fi);
        if (c.cls !== "neutral") cells.get(key).uses.push({ ...c, why: ev.span ? `${c.why}${where(fi, ev.span.start)}` : c.why });
      }
      // Coverage: every mention of a node in the file must sit in a tree node that yielded a use of it —
      // `@name` for a cell; the bare name, inside its scope, for a local; the bare name for a function
      // (its own declaration head aside), whose return is a node only when every mention is a call.
      const covered = (key, at) => events.some((e) => nodeOf(e) === key && e.span && at >= e.span.start && at < e.span.end);
      const uncover = (key, at) => cells.get(key).uses.push({ cls: "unclear", why: `a mention impl#1's tree does not account for${where(fi, at)}` });
      for (const n of [...undecided.keys(), ...untypedWritten]) {
        if (ownNode(fi, n.name) !== n && untypedNode(fi, n.name) !== n) continue;
        const miss = lexicalMentions(f.source, n.name).find((at) => !covered(n, at));
        if (miss !== undefined) uncover(n, miss);
      }
      for (const l of locals) {
        const key = pkey(fi, l.id);
        const inScope = (at) => !l.scope || (at >= l.scope.start && at < l.scope.end);
        const miss = lexicalNameMentions(f.source, l.name).filter(inScope).find((at) => !covered(key, at));
        if (miss !== undefined) uncover(key, miss);
      }
      for (const [name, { node }] of fns) {
        const key = pkey(fi, `fn:${name}`);
        const head = node.span ? [node.span.start, (f.source ?? "").indexOf("(", node.span.start)] : null;
        if (new RegExp(`\\bexport\\s+(?:async\\s+)?(?:function|fn)\\s+${name.replace(/\$/g, "\\$")}\\b`).test(f.source ?? "")) {
          cells.get(key).uses.push({ cls: "unclear", why: `\`${name}()\` is exported (its calls elsewhere are not resolved here)` });
        }
        const miss = lexicalNameMentions(f.source, name).find((at) => !(head && at >= head[0] && at < head[1]) && !covered(key, at));
        if (miss !== undefined) uncover(key, miss);
      }
    });
    // Writes: `:int` needs every write provably integer (an undecided cell's value counts as integer
    // here — the use walk records it as flowing into this one). A write whose value is not provably
    // integer is a number-only use (the ruling's "float write"); a write the tree cannot judge — or a
    // `server` / `persist` cell, whose value comes from outside the program's own text — is UNCLEAR:
    // the ruling's number-only bucket is "`/`, float write", and "unclear → refuse" (S239 #2233 HIGH-1).
    // (`debounced=` / `throttled=` time the program's own writes; `reset-on=` writes the initializer;
    // `pinned` writes nothing — their writes are judged like any other.)
    for (const [node, u] of undecided) {
      const v = u.outsideAttr ? "unknown" : intWriteVerdict(node.name, cellFiles, resolver, own);
      if (v === "not-int") cells.get(node).uses.push({ cls: "number", why: "a write whose value is not provably an integer" });
      else if (v !== "int") cells.get(node).uses.push({ cls: "unclear", why: u.outsideAttr ? "a `server` / `persist` cell (its value comes from outside this program's writes)" : "a write impl#1's tree cannot judge" });
    }

    const decided = decideIntCells(cells);
    const refused = new Set(); // declaration nodes
    for (const [node, u] of undecided) {
      const d = decided.get(node);
      if (d.refused) {
        block(u.rule, u.off, `untyped \`int\`-valued cell (§66.3) that impl#1 runs as a JS number — \`:int\` or \`:number\` is decided from its uses (S486 ruling), and here \`int\` vs \`number\` is not mechanical: ${d.refused} — reported, untouched (write \`:int\` or \`:number\`)`);
        refused.add(node);
        continue;
      }
      pushCellEdit(u.node, u.rule, u.off, u.site.start, u.site.end, u.opener(d.type));
    }
    // A rewritten declaration whose initializer reads a refused cell where its `int` / `number` type
    // matters (anything but a neutral use) is refused with it — transitively (S239 r5 MED-R5). The
    // chain stops at a withdrawn declaration whose type is DECLARED (`<c>: int = @a`): its readers
    // read that declared type, not the refused decision (S239 #2233 LOW-3).
    // The edit is looked up by declaration NODE (S239 #2254 MED-1: a name key missed the first of two
    // same-named rewritten declarations); a withdrawn declaration has no edit left, so it is withdrawn once.
    // `refused` holds declaration NODES (S239 #2254 r1 MED-R1: a name set skipped a same-named reader in
    // another scope, which kept a typed rewrite of a refused cell). A read `@x` depends on a refused
    // declaration when ANY declaration `@x` resolves to is refused — with two, the read is not pinned to
    // one, so it is refused with either (over-refusal is safe; a typed guess is not).
    for (let grew = refused.size > 0; grew;) {
      grew = false;
      for (const ev of walks[0].events) {
        if (ev.pseudo || !ev.decl) continue;
        const r = resolver.resolveCell(0, ev.name);
        if (!r || r.file !== 0 || !r.decls.some((d) => refused.has(d))) continue;
        const ce = cellEdits.get(ev.decl);
        if (!ce || classify(ev, 0).cls === "neutral") continue;
        edits.splice(edits.indexOf(ce.ed), 1);
        cellEdits.delete(ev.decl);
        block(ce.rule, ce.off, `reads \`@${ev.name}\`, whose \`int\` / \`number\` type was refused, where that type matters — decided together with it (S239 r5 MED-R5): reported, untouched`);
        const declared = typeof ev.decl.typeAnnotation === "string" && ev.decl.typeAnnotation.trim() !== "";
        if (!declared) { refused.add(ev.decl); grew = true; }
      }
    }
  }

  // ---- engines -----------------------------------------------------------------------------------
  // A §51.3 named machine (`< engine name=N for=T>` + an arrow body): engine-machine (S487, §66.21
  // `<engine>` row steps (1)–(6)). The machine's graph moves onto the ONE cell bound to it
  // (`<x>: N = seed` → `<x:T=seed single>` + state-children, step (6)), and the engine is removed.
  // Refused (both left untouched, named) for every shape the steps do not map one-to-one.
  const typeDeclsOf = (name) => {
    const out = [];
    for (const a of [ast, ...auxAsts]) walkAst(a, (n) => { if (n.kind === "type-decl" && n.name === name) out.push(n); });
    return out;
  };
  const machineCells = (name) => {
    const here = [];
    walkAst(ast, (n) => { if (n.kind === "state-decl" && typeof n.typeAnnotation === "string" && n.typeAnnotation.trim() === name) here.push(n); });
    let elsewhere = 0;
    for (const a of auxAsts) walkAst(a, (n) => { if (n.kind === "state-decl" && typeof n.typeAnnotation === "string" && n.typeAnnotation.trim() === name) elsewhere++; });
    return { here, elsewhere };
  };
  // an arrow body, or a §51.9 derived machine (`derived=@src`, whose projection body may be empty)
  const isArrowBody = (node) => !(node.bodyChildren ?? []).some((c) => c && c.kind === "markup")
    && ((typeof node.rulesRaw === "string" && /=>/.test(node.rulesRaw)) || (typeof node.sourceVar === "string" && node.sourceVar !== ""));
  const machineEngine = (node, stack) => {
    const start = node.span?.start ?? -1;
    const N = typeof node.engineName === "string" ? node.engineName : "";
    const bound = N ? machineCells(N) : { here: [], elsewhere: 0 };
    const refuse = (reason) => {
      block("engine-machine", start, `${reason} — the machine \`${N || "?"}\` and its bound cell are left untouched`);
      // The bound cell's opener would be typed by the machine's NAME, which is no §66 type: withdrawn too.
      for (const d of bound.here) {
        const ce = cellEdits.get(d);
        if (!ce) continue;
        const at = edits.indexOf(ce.ed);
        if (at >= 0) edits.splice(at, 1);
        cellEdits.delete(d);
        block(ce.rule, ce.off, `bound to the machine \`${N}\` (\`: ${N}\`), which engine-machine leaves untouched — reported, untouched`);
      }
    };
    if (start < 0 || !src.startsWith("<engine", start)) return refuse("engine declaration text not found at the AST site");
    if (!atDepth0(stack) || inUnsplitLogic(stack) || stack.some((a) => a.kind === "function-decl" || a.kind === "state-decl" || a.kind === "engine-decl")) {
      return refuse("machine in a nested position or a free-text markup body (§66.2.5)");
    }
    if (node.isExported) return refuse("exported machine — the cells bound to it in other files are not read (§66.14)");
    const op = scanOpener(src, start);
    if (!op || op.selfClosing) return refuse("machine opener not closed, or self-closing");
    const toks = splitAttrTokens(src.slice(op.nameEnd, op.end - 1));
    if (toks.some((t) => attrName(t) === "derived")) {
      return refuse("a §51.9 derived machine (`derived=`): its §66 spelling is the typed locked `match` (§51.0.J; ruling:user-voice-scrml.md-S487-q1-named-machine-cases (b)), not this rule's state-children");
    }
    const extra = toks.filter((t) => attrName(t) !== "name" && attrName(t) !== "for");
    if (extra.length) return refuse(`opener attributes beyond \`name=\` / \`for=\`: ${extra.map(attrName).join(", ")} (not one of the §66.21 arrow-body mapping steps)`);
    const get = (nm) => { const t = toks.find((x) => attrName(x) === nm); return t ? t.slice(nm.length + 1) : null; };
    const T = get("for");
    if (!N || get("name") !== N || !T || !/^[A-Za-z_$][\w$]*$/.test(T)) return refuse("machine without a plain `name=` / `for=Type`");
    const tds = typeDeclsOf(T);
    if (tds.length !== 1) return refuse(`\`${T}\` has ${tds.length} declarations in the project — its variants are not read`);
    if (tds[0].typeKind === "struct") return refuse(`a struct-governed machine (\`for=${T}\`): §66.21 step (7) maps its \`* => * given (self.…)\` guard to the §66.13.5 invariant — not built in this rule`);
    if (tds[0].typeKind !== "enum") return refuse(`\`${T}\` is not an enum`);
    const variants = enumVariantFields(tds[0].raw);
    if (!variants || variants.length === 0) return refuse(`\`${T}\`'s variants are not plain \`Name\` / \`Name(field: T, …)\``);
    if (bound.elsewhere > 0) return refuse(`(c) a cell in another project file is bound to \`${N}\` — §66.21 non-mapping shape (c) (a §66 graph belongs to one declaration)`);
    if (bound.here.length === 0) return refuse(`a machine bound by no cell — a §66 graph belongs to a declaration (§66.13.2), and whether an unbound machine becomes a declaration type (§66.8) is not ruled`);
    // One machine bound by 2+ cells (§66.21 shape (c)): the translated graph is COPIED onto each bound
    // cell (ruling:user-voice-scrml.md-S487-shared-machine-copy-per-cell) — all or nothing: any one
    // cell refused leaves the machine and every cell untouched.
    const cells = bound.here;
    const plans = [];
    for (const cell of cells) {
      if (cell.name === node.varName) return refuse(`the bound cell \`@${cell.name}\` shares the machine's derived variable name — impl#1 raises E-ENGINE-VAR-DUPLICATE (the §66 declaration would compile)`);
      const ce = cellEdits.get(cell);
      if (!ce || edits.indexOf(ce.ed) < 0) return refuse(`the bound cell \`@${cell.name}\` is not rewritten (its own report says why)`);
      const cm = ce.ed.text.match(new RegExp(`^(let )?<${cell.name}:${N}=([\\s\\S]+)/>$`));
      if (!cm || splitAttrTokens(cm[2]).length !== 1) return refuse(`the bound cell \`@${cell.name}\` carries more than a seed (\`${ce.ed.text}\`) — not carried onto a \`single\` declaration by this rule`);
      plans.push({ cell, ce, cm });
    }
    // The machine's NAME must vanish with it: every other mention is a use this rule does not rewrite.
    const cellSpans = cells.map((c) => (c.span ? [c.span.start, c.span.end] : [-1, -1]));
    for (const m of src.matchAll(new RegExp(`(?<![\\w$])${N}(?![\\w$])`, "g"))) {
      if (m.index >= start && m.index < op.end) continue;
      if (cellSpans.some(([a, b]) => m.index >= a && m.index < b)) continue;
      return refuse(`the machine name \`${N}\` is used elsewhere (line ${lineOf(src, m.index)}) — that use is not rewritten`);
    }
    const own = new Set(plans.map((p) => p.ce.ed));
    if (edits.some((ed) => !own.has(ed) && new RegExp(`(?<![\\w$])${N}(?![\\w$])`).test(ed.text ?? ""))) {
      return refuse(`another rewritten declaration takes its type from a cell bound to \`${N}\` — that type would name a removed machine`);
    }
    const tr = translateMachineBody(node.rulesRaw, variants);
    if (tr.refuse) return refuse(tr.refuse);
    // the file's own line ending (S239 #2280 NIT-1: a CRLF file gets no mixed endings)
    const eol = /\r\n/.test(src) ? "\r\n" : "\n";
    // the engine: removed with its own line(s)
    const engEnd = start + src.slice(start, node.span.end).replace(/\s+$/, "").length;
    const els = src.lastIndexOf("\n", start - 1) + 1;
    const ownLine = /^[ \t]*$/.test(src.slice(els, start));
    let rs = ownLine ? els : start;
    let re = engEnd;
    const tail = src.slice(re).match(/^[ \t]*\r?\n/);
    if (ownLine && tail) re += tail[0].length;
    const engineEd = { start: rs, end: re, text: "", rule: "engine-machine", machineName: N, detail: `<engine name=${N} for=${T}> removed — its graph is on ${cells.map((c) => `@${c.name}`).join(", ")}`, engineStart: start };
    // the engine edit and every cell edit are one group: withdrawn together, never half-migrated
    const group = [engineEd];
    for (const { cell, ce, cm } of plans) {
      const ls = src.lastIndexOf("\n", ce.ed.start - 1) + 1;
      const lead = src.slice(ls, ce.ed.start);
      const indent = /^[ \t]*$/.test(lead) ? lead : "";
      const body = tr.children.map((lines) => lines.map((x) => `${indent}    ${x}`).join(eol)).join(eol);
      ce.ed.text = `${cm[1] ?? ""}<${cell.name}:${T}=${cm[2]} single>${eol}${body}${eol}${indent}</>`;
      ce.ed.rule = "engine-machine";
      ce.ed.detail = `<${cell.name}>: ${N} → <${cell.name}:${T}=${cm[2]} single> + ${variants.length} state-children (§66.21 arrow-body mapping${cells.length > 1 ? `; the graph copied onto each of ${cells.length} cells` : ""})`;
      ce.ed.machineGroup = group;
      group.push(ce.ed);
    }
    engineEd.machineGroup = group;
    edits.push(engineEd);
  };
  for (const { node, stack } of engines) {
    if (node.hadNameAttr === true && enabled.has("engine-machine") && isArrowBody(node)) { machineEngine(node, stack); continue; }
    if (!enabled.has("engine-simple")) continue;
    const start = node.span?.start ?? -1;
    const end = node.span?.end ?? -1;
    if (start < 0 || !src.startsWith("<engine", start)) { block("engine-simple", start, "engine declaration text not found at the AST site"); continue; }
    if (!atDepth0(stack) || inUnsplitLogic(stack) || stack.some((a) => a.kind === "function-decl" || a.kind === "state-decl" || a.kind === "engine-decl")) {
      block("engine-simple", start, "engine in a nested position or a free-text markup body (§66.2.5 / nested engine)");
      continue;
    }
    const op = scanOpener(src, start);
    if (!op) { block("engine-simple", start, "engine opener not closed"); continue; }
    const toks = splitAttrTokens(src.slice(op.nameEnd, op.end - (op.selfClosing ? 2 : 1)));
    const extra = toks.filter((t) => !ENGINE_SIMPLE_ATTRS.has(attrName(t)));
    if (extra.some((t) => attrName(t) === "name")) { block("engine-simple", start, "`name=` names the engine itself (§51.0.D — the declaration IS the mount; cross-file via `<EngineName/>`); O5 (RULED S435, §66.13.4) retires `name=` — the declaration's name is the variable, and a cross-file `<EngineName/>` becomes `<*name/>` of an exported `single` — but no `scrml fix` rule writes that yet (§66.21 row 4 rewrites only `for=` / `initial=`; a §51.3 arrow body is engine-machine's) — left untouched"); continue; }
    if (extra.length) { block("engine-simple", start, `engine surface beyond the simple rule: ${extra.map(attrName).filter(Boolean).join(", ")} (O5-ruled surface, RULED S435 — no \`scrml fix\` rule yet, §66.21)`); continue; }
    const get = (nm) => { const t = toks.find((x) => attrName(x) === nm); return t ? t.slice(nm.length + 1) : null; };
    const forT = get("for");
    const initial = get("initial");
    if (!forT || !/^[A-Za-z_$][\w$]*$/.test(forT)) { block("engine-simple", start, "engine without a plain `for=Type`"); continue; }
    if (!initial || !/^\.[A-Za-z_$][\w$]*$/.test(initial)) { block("engine-simple", start, "engine without a bare-variant `initial=.X`"); continue; }
    const v = node.varName;
    if (!v || !/^[A-Za-z_$][\w$]*$/.test(v)) { block("engine-simple", start, "engine variable name not derivable"); continue; }
    if (typeof node.rulesRaw === "string" && /<\s*engine\b/.test(node.rulesRaw)) { block("engine-simple", start, "nested engine (→ enum-valued child field, structural)"); continue; }
    const declOpen = `<${v}:${forT}=${initial} single`;
    let text;
    if (op.selfClosing) {
      text = `${declOpen}/>`;
    } else {
      const whole = src.slice(start, end);
      const closeM = whole.match(/<\/(engine)?>\s*$/);
      if (!closeM) { block("engine-simple", start, "engine closer not found at the AST span end"); continue; }
      const closeStart = start + whole.length - closeM[0].length;
      const body = src.slice(op.end, closeStart);
      const renders = (node.bodyChildren ?? []).some((c) =>
        c && c.kind === "markup" && ((Array.isArray(c.children) && c.children.some((g) => g && (g.kind !== "text" || /\S/.test(g.value ?? ""))))
          || (typeof c.shorthandBodyRaw === "string" && /\S/.test(c.shorthandBodyRaw.replace(/^\s*:/, "").replace(/^\s*""\s*$/, "")))));
      text = `${declOpen}>${body}</>${renders ? `\n<*${v}/>` : ""}`;
    }
    edits.push({ start, end: start + src.slice(start, end).replace(/\s+$/, "").length, text, rule: "engine-simple", detail: `<engine for=${forT} …> → <${v}:${forT}=${initial} single>` });
  }
  // A cell typed by a named machine (`<x>: N = …`) whose machine is NOT translated — engine-machine not
  // enabled, the machine refused or not an arrow body, or declared in another project file — keeps
  // its legacy form: its §66 opener would be typed by the machine's NAME, which is no §66 type, beside
  // an untouched `<engine>` (S239 #2280 LOW-1; engine-machine's own refusal withdraws the same way).
  {
    const machineNames = new Set();
    for (const a of [ast, ...auxAsts]) walkAst(a, (n) => { if (n.kind === "engine-decl" && n.hadNameAttr === true && typeof n.engineName === "string" && n.engineName) machineNames.add(n.engineName); });
    // ... and one the front end does not surface (an `<engine>` inside a `${}`, an unparsed file): read
    // from the text — an over-approximation, which only keeps more cells legacy
    for (const t of [src, ...Object.values(opts.auxSources ?? {})]) {
      for (const m of String(t).matchAll(/<\s*(?:engine|machine)\b[^>]*?\bname\s*=\s*["']?([A-Za-z_$][\w$]*)/g)) machineNames.add(m[1]);
    }
    for (const [d, ce] of [...cellEdits]) {
      const N = typeof d.typeAnnotation === "string" ? d.typeAnnotation.trim() : "";
      if (!machineNames.has(N) || ce.ed.rule === "engine-machine") continue;
      const at = edits.indexOf(ce.ed);
      if (at < 0) continue;
      edits.splice(at, 1);
      cellEdits.delete(d);
      block(ce.rule, ce.off, `bound to the machine \`${N}\` (\`: ${N}\`), which is not translated (engine-machine is not enabled, or the machine is not one it rewrites) — reported, untouched`);
    }
    // ... and a rewrite whose OUTPUT names an untranslated machine: a reader cell's type is inferred
    // from the cell it reads (`<r> = @ph` → `let <r:Flow=@ph/>`), so no annotation names it (S239 #2280 LOW-R1)
    const translated = new Set(edits.filter((ed) => ed.rule === "engine-machine" && typeof ed.machineName === "string").map((ed) => ed.machineName));
    const untranslated = [...machineNames].filter((n) => !translated.has(n));
    for (const [d, ce] of [...cellEdits]) {
      if (ce.ed.rule === "engine-machine") continue;
      const N = untranslated.find((n) => new RegExp(`(?<![\\w$])${n.replace(/\$/g, "\\$")}(?![\\w$])`).test(ce.ed.text ?? ""));
      if (N === undefined) continue;
      const at = edits.indexOf(ce.ed);
      if (at < 0) continue;
      edits.splice(at, 1);
      cellEdits.delete(d);
      block(ce.rule, ce.off, `its rewrite (\`${ce.ed.text}\`) would name the machine \`${N}\`, which is not translated (engine-machine is not enabled, or the machine is not one it rewrites) — reported, untouched`);
    }
  }

  // ---- program root -----------------------------------------------------------------------------
  let structural = null; // { kind: "wrap" } | { kind: "move", ps, openEnd, closeStart, closeEnd }
  if (entry) {
    if (programs.length > 1) {
      // Two top-level programs is not a legacy form (E-PROGRAM-002 is a live rule): nothing to restructure.
    } else if (programs.length === 0) {
      if (enabled.has("program-wrap")) {
        const prose = topNodes.find((n) => n.kind === "text" && /\S/.test(n.value ?? ""));
        const page = topNodes.find((n) => n.kind === "markup" && n.tag === "page");
        // A `<page>` root is a route file's shape: in a project it belongs to its shell, so the CLI
        // does not wrap it. A conformance twin is a whole program on its own, so the twin
        // generator passes `wrapPageRoot` and the file is wrapped like any other entry (S475
        // ruling: "A twin case whose root is `<page>` is program-wrapped").
        if (page && !opts.wrapPageRoot) block("program-wrap", page.span?.start ?? 0, "`<page>` root with no `<program>` (route-file shape — not wrapped)");
        else if (prose) block("program-wrap", prose.span?.start ?? 0, "top-level prose (a `<program>` body reads it as code — §4.18.1 / S441)");
        else if (/<program\b/.test(src)) block("program-wrap", 0, "a `<program>` the front end does not recognize as the root (malformed source)");
        else if (!topNodes.some((n) => n.kind === "markup")) {
          // No top-level markup element: impl#1 emits no page for such a file (a module / library, or a
          // file of only `<match>` / `^{}` / logic) — wrapping would turn it into an application. Not wrapped.
        } else structural = { kind: "wrap" };
      }
    } else if (enabled.has("program-move")) {
      const ps = program.span.start;
      const pe = program.span.end;
      const op = scanOpener(src, ps);
      const whole = src.slice(ps, pe);
      const closeM = whole.match(/<\/(program)?>\s*$/);
      if (op && closeM) {
        const closeStart = ps + whole.length - closeM[0].length;
        const outside = topNodes.filter((n) => n !== program);
        const movable = (n) => n.kind === "logic" || n.kind === "engine-decl" || n.kind === "comment" || (n.kind === "text" && !/\S/.test(n.value ?? ""));
        const strayMarkup = outside.find((n) => !movable(n));
        const substantive = outside.some((n) => n.kind === "logic" || n.kind === "engine-decl");
        if (strayMarkup && substantive) {
          block("program-move", strayMarkup.span?.start ?? 0, `\`${strayMarkup.kind}${strayMarkup.tag ? ` <${strayMarkup.tag}>` : ""}\` outside \`<program>\` (where it renders is not mechanical)`);
        } else if (substantive) {
          structural = { kind: "move", openEnd: op.end, closeStart, closeEnd: ps + whole.replace(/\s+$/, "").length, ps };
        }
      }
    }
  }

  // ---- depth-0 `${}` unwrap ------------------------------------------------------------------------
  // Only where the result is a program body: inside the single <program>, the items moved into
  // it, or a file being wrapped. Elsewhere (a module file, an outside block that stays outside)
  // an unwrapped run would land in a free-text body and become prose.
  /**
   * The unwrap-logic edits that split the depth-0 `${ … }` block [s, e) around its rewritten §66
   * declarations (S480): each maximal run of statements whose whole text a rhs-decl / const-cell edit
   * replaces leaves the block, in place. Statement extents are the `;`-rule scanner's (impl#1's
   * newline boundaries). Returns `{ edits }` or `{ reason }`.
   */
  // S480 r4 (PR #2025 r3 re-review F-A) — THE SEED-ORDER INVARIANT. Moving a §66 declaration out of
  // `${ … }` hands its initializer to the construction seed. That changes the relative order of the moved
  // seed(s) S and a set R of other code: everything that runs on one side of S in impl#1 and on the
  // other side on the bootstrap. The move is safe only if S and R COMMUTE. A reader cannot prove
  // commutation, so the guard requires the closed form:
  //
  //   EITHER every moved initializer is provably free (`seedStmtFree` / `seedExprFree`: no calls, no
  //          writes — it reads names and writes only its own cell) AND every unit of R is provably free
  //          of writes and calls (and no unit of R that runs BEFORE the seed on the bootstrap reads a
  //          moved cell),
  //   OR     R is empty.
  //
  // R, derived from the bootstrap client artifact's run order (print.scrml `printProgram` 5363–5418):
  // the runtime + host imports (5371, 5404 — no user code, and before both positions on both sides);
  // `constStmts(ctx, constsReadIn(p, clientRoots))` (5376; constStmts 267–279) — EVERY file-scope
  // `let` / `const` initializer, in order, at module initialization (only the ones the client reads are
  // printed; this guard stays conservative and treats every binding as printed); request slots (5377,
  // `rt.requestSlot()` — no user code); declarations / routes / function definitions (5379–5406 — define,
  // run nothing); then the boot (5408–5418): `shared_program()` → `rt.construct` seeds the cells in
  // declaration order, the CSS bridges (`cssVarStmts` — pure field reads of a cell, lower.scrml
  // coreCss), and only then `render_program` — the body's statements, interpolations, attribute values,
  // component instances. impl#1 runs all of it in source order. So, for moved seeds at positions
  // p_first … p_last:
  //   R1 (impl#1 before the seed, bootstrap after it) — every unit before p_last that runs in
  //      `render_program`: the code of earlier blocks and of the block's own statements before p_last
  //      that are not file-scope bindings, not inert (function / type / import / use) and not moved;
  //      interpolations, attribute values, component instances, opaque / unread code before it. A
  //      binding before p_first in a depth-0 block runs before the seed on BOTH sides (module init vs
  //      source order): not in R. A `let` / `const` in a NESTED block before it is kept in R
  //      (conservative: where it runs is the enclosing construct's business).
  //   R2 (impl#1 after the seed, bootstrap before it) — every file-scope binding after p_first: the
  //      block's own `let` / `const` after its first moved declaration, every later statement headed
  //      `let` / `const` at any depth, a later interpolation holding one, and any later unit that cannot
  //      be read or is opaque (it may hold one).
  // r1–r3 each patched one direction (r1 a read/write reader, r2 fail-closed R1 ignoring the initializer,
  // r3 R2 for free initializers); the F-A miscompile was the initializer that WRITES (through a call)
  // what an R2 binding reads. Null when the move is safe; else the reason.
  let seedUnits;
  const seedHazard = (s, stmts, moves) => {
    const last = moves.lastIndexOf(true);
    if (last < 0) return null;
    const first = moves.indexOf(true);
    if (seedUnits === undefined) seedUnits = seedPrefixUnits(filePath, rd);
    if (seedUnits === null) return "the file's code units cannot be read, so what runs on either side of its declarations' seeds cannot be placed";
    // depth-0 `${ … }` blocks: their `let` / `const` statements are file-scope bindings (module init)
    const fileScope = new Set(unwrapCandidates.filter((x) => x && x.kind === "logic").map((x) => x.span?.start));
    const bound = new Set();
    const movedCells = new Set();
    // R2 members run at module initialization — before any cell exists — so a moved cell is not bound there
    const r2bound = { has: (nm) => bound.has(nm) && !movedCells.has(nm), add: (nm) => bound.add(nm) };
    const R = []; // { at, what, free }
    const inR = (at, what, free) => R.push({ at, what, free });
    // units before the block (R1, or bindings / inert declarations that only extend `bound`)
    for (const u of seedUnits) {
      if (u.start >= s) break;
      if (u.end > s) { inR(u.start, "code enclosing the block", false); continue; }
      if (u.kind === "opaque") { inR(u.start, u.what ?? "code", false); continue; }
      if (u.kind === "expr") { inR(u.start, "expression", !!u.toks && seedExprFree(u.toks, 0, u.toks.length, bound, src)); continue; }
      if (!u.stmts) { inR(u.start, "code block (its statements cannot be placed)", false); continue; }
      for (const st of u.stmts) {
        if ((fileScope.has(u.start) && seedBindingStmt(st)) || seedInertStmt(st)) { seedStmtFree(st, bound, src); continue; }
        inR(st.start, "statement", seedStmtFree(st, bound, src));
      }
    }
    // the block's own statements
    let initFree = true;
    for (let k = 0; k < stmts.length; k++) {
      const st = stmts[k];
      if (moves[k]) {
        if (!seedStmtFree(st, bound, src)) initFree = false;
        const ct = st.toks ?? [];
        const cj = ct[0] && ct[0].kind === "KEYWORD" && ct[0].text === "const" ? 1 : 0;
        if (ct[cj] && ct[cj].text === "<" && ct[cj + 1] && ct[cj + 1].kind === "IDENT") movedCells.add("@" + ct[cj + 1].text);
        continue;
      }
      if (seedBindingStmt(st)) {
        if (k > first) inR(st.start, "file-scope binding", seedStmtFree(st, r2bound, src));
        else seedStmtFree(st, bound, src);
        continue;
      }
      if (seedInertStmt(st)) { seedStmtFree(st, bound, src); continue; }
      if (k < last) inR(st.start, "statement", seedStmtFree(st, bound, src));
    }
    // units after the block (R2: the file-scope bindings module initialization runs before the seed)
    for (const u of seedUnits) {
      if (u.start <= s) continue;
      if (u.kind === "opaque") { if (u.binds !== false) inR(u.start, u.what ?? "code", false); continue; }
      if (u.kind === "expr") {
        if (!u.toks || u.toks.some((t) => t.kind === "KEYWORD" && (t.text === "let" || t.text === "const"))) inR(u.start, "expression", false);
        continue;
      }
      if (!u.stmts) { inR(u.start, "code block (its statements cannot be placed)", false); continue; }
      for (const st of u.stmts) if (seedBindingStmt(st)) inR(st.start, "file-scope binding", seedStmtFree(st, r2bound, src));
    }
    if (R.length === 0) return null;
    const decl = `the declaration on line ${lineOf(src, stmts[last].start)} would be seeded when the program is constructed — after every file-scope \`let\` / \`const\` initializer (the bootstrap evaluates them all at module initialization) and before the body's statements, interpolations and component instances (impl#1 runs all of it in source order)`;
    if (!initFree) {
      const r = R[0];
      return `${decl}; a moved initializer is not provably free of writes and calls, so no code may change sides of its seed — and the ${r.what} on line ${lineOf(src, r.at)} would (moving it could change the value either one reads)`;
    }
    const bad = R.find((r) => !r.free);
    if (!bad) return null;
    return `${decl}, and the ${bad.what} on line ${lineOf(src, bad.at)} is not provably free of writes and calls — moving it could change the value it reads`;
  };

  const splitAroundDecls = (n, s, e) => {
    const stmts = logicBlockStatements(filePath, rd, s);
    if (!stmts || stmts.length === 0) return { reason: "its statements cannot be placed" };
    const declEdits = edits.filter((ed) => (ed.rule === "rhs-decl" || ed.rule === "const-cell") && ed.start >= s && ed.end <= e);
    if (declEdits.length === 0) return { reason: "no declaration in it is rewritten" };
    const moves = stmts.map((st) => declEdits.some((ed) => ed.start >= st.start && ed.start < st.end));
    const hazard = seedHazard(s, stmts, moves);
    if (hazard) return { reason: hazard };
    for (let k = 0; k < stmts.length; k++) {
      if (!moves[k]) continue;
      const ed = declEdits.find((x) => x.start >= stmts[k].start && x.start < stmts[k].end);
      if (ed.start !== stmts[k].start || ed.end < stmts[k].end) return { reason: "a declaration's rewrite does not cover its whole statement" };
    }
    // S487 item 1 (a): a statement that is an ITEM (impl#1 reads it as one of UNWRAP_ITEM_KINDS — a
    // `type`, a `function`, an import, …) goes out with the declarations too. Left in a `${}` of its own,
    // the next run unwraps it as an item-only block, so the first run's output was not its own fixpoint.
    // The seed-order check above is unchanged: it judged every statement in the block, moved or not.
    const body = Array.isArray(n.body) ? n.body : [];
    const isItem = stmts.map((st) => {
      const own = body.filter((x) => x && typeof x.span?.start === "number" && x.span.start >= st.start && x.span.start < st.end
        && !(x.kind === "text" && !/\S/.test(x.value ?? "")));
      return own.length > 0 && own.every((x) => UNWRAP_ITEM_KINDS.has(x.kind));
    });
    const withItems = layout(stmts.map((_, k) => moves[k] || isItem[k]), n, s, e, stmts);
    return withItems.reason ? layout(moves, n, s, e, stmts) : withItems;
  };

  /** The split's edits: each run of statements `outside[k]` leaves the block, in place (S480). */
  const layout = (moves, n, s, e, stmts) => {
    const lineStartOf = (off) => src.lastIndexOf("\n", off - 1) + 1;
    const blockLineStart = lineStartOf(s);
    const ind = /^[ \t]*$/.test(src.slice(blockLineStart, s)) ? src.slice(blockLineStart, s) : "";
    const out = [];
    let k = 0;
    while (k < stmts.length) {
      if (!moves[k]) { k++; continue; }
      let b = k;
      while (b + 1 < stmts.length && moves[b + 1]) b++;
      const before = moves.slice(0, k).some((m) => !m);
      const after = moves.slice(b + 1).some((m) => !m);
      const ls0 = lineStartOf(stmts[k].start);
      if (!/^[ \t]*$/.test(src.slice(ls0, stmts[k].start))) return { reason: "a declaration shares its line with a statement before it" };
      const nl = src.indexOf("\n", stmts[b].end);
      if (nl < 0 || nl >= e - 1 && after) return { reason: "a declaration shares its line with the block's end" };
      if (!/^[ \t]*(\/\/[^\n]*)?$/.test(src.slice(stmts[b].end, nl))) return { reason: "a declaration shares its line with a statement after it" };
      if (before) out.push({ start: ls0, end: ls0, text: `${ind}}\n`, rule: "unwrap-logic", block: s, detail: "split" });
      else {
        // nothing before the run: the block's opener goes (as a plain unwrap deletes it)
        let os = s, oe = s + 2;
        const afterOpen = src.slice(oe).match(/^[ \t]*\n/);
        if (afterOpen) { oe += afterOpen[0].length; if (/^[ \t]*$/.test(src.slice(blockLineStart, s))) os = blockLineStart; }
        if (oe > ls0) return { reason: "the block's opener shares a line with a declaration" };
        out.push({ start: os, end: oe, text: "", rule: "unwrap-logic", block: s, detail: "${" });
      }
      if (after) out.push({ start: nl + 1, end: nl + 1, text: `${ind}\${\n`, rule: "unwrap-logic", block: s, detail: "split" });
      else {
        let cs = e - 1, ce = e;
        const closeLineStart = lineStartOf(cs);
        const afterClose = src.slice(ce).match(/^[ \t]*(\n|$)/);
        if (afterClose && /^[ \t]*$/.test(src.slice(closeLineStart, cs)) && closeLineStart > nl) { cs = closeLineStart; ce += afterClose[0].length; }
        if (cs <= nl) return { reason: "the block's closer shares a line with a declaration" };
        out.push({ start: cs, end: ce, text: "", rule: "unwrap-logic", block: s, detail: "}" });
      }
      k = b + 1;
    }
    return { edits: out };
  };

  const unwrapCandidates = structural?.kind === "wrap" ? topNodes
    : program ? [...(program.children ?? []), ...(structural?.kind === "move" ? topNodes.filter((n) => n !== program) : [])]
    : [];
  for (const n of unwrapCandidates) {
    if (!enabled.has("unwrap-logic")) break;
    if (n.kind !== "logic" || n._synthetic) continue;
    const s = n.span?.start ?? -1;
    const e = n.span?.end ?? -1;
    if (s < 0 || !src.startsWith("${", s) || src[e - 1] !== "}") continue;
    const stmts = Array.isArray(n.body) ? n.body : [];
    const bad = stmts.find((x) => x && !UNWRAP_ITEM_KINDS.has(x.kind) && !(x.kind === "text" && !/\S/.test(x.value ?? "")));
    if (bad) {
      // A block that holds no legacy construct can stay: `${}` at a body top is legal §66 (S441).
      const holdsLegacy = decls.some((d) => d.stack.includes(n)) || engines.some((d) => d.stack.includes(n));
      if (!(holdsLegacy && declMode)) continue;
      // S480 (Track M step 1): a §66 cell declaration may not stand inside a `${}` logic block
      // (§66: a cell is declared in the `<program>`). The block is SPLIT around its rewritten
      // declarations instead of left whole: each run of them moves out to the program body top, in
      // place, and the statements before / after it keep their own `${ … }`. Order is kept, so a
      // file-scope name a declaration reads (§7.6) is still declared above it.
      const split = splitAroundDecls(n, s, e);
      if (split.reason) {
        block("unwrap-logic", s, `top-level \`\${}\` holding a legacy declaration also holds a \`${bad.kind}\` statement, which impl#1 reads differently outside \`\${}\` (S441), and the block cannot be split around the declarations (${split.reason}) — not unwrapped`);
        continue;
      }
      edits.push(...split.edits);
      continue;
    }
    // S480 r1 (F1): unwrapping hands the block's rewritten declarations to the construction seed, ahead
    // of the block's other items (a legacy `@a = @a + 1` is an item impl#1 runs in order) and of every
    // statement before the block — refused when one of them writes what an initializer reads.
    const ownDecls = edits.filter((ed) => (ed.rule === "rhs-decl" || ed.rule === "const-cell") && ed.start >= s && ed.end <= e);
    if (ownDecls.length > 0) {
      const stmts = logicBlockStatements(filePath, rd, s);
      const hazard = !stmts ? "its statements cannot be placed, so the order its declarations' initializers read in cannot be checked"
        : seedHazard(s, stmts, stmts.map((st) => ownDecls.some((ed) => ed.start >= st.start && ed.start < st.end)));
      if (hazard) {
        block("unwrap-logic", s, `top-level \`\${}\` holding a legacy declaration not unwrapped: ${hazard}`);
        continue;
      }
    }
    // Delete the delimiters; a delimiter alone on its line takes the line with it (readability).
    let os = s, oe = s + 2;
    const lineStart = src.lastIndexOf("\n", s - 1) + 1;
    const afterOpen = src.slice(oe).match(/^[ \t]*\n/);
    if (afterOpen) { oe += afterOpen[0].length; if (/^[ \t]*$/.test(src.slice(lineStart, s))) os = lineStart; }
    let cs = e - 1, ce = e;
    const closeLineStart = src.lastIndexOf("\n", cs - 1) + 1;
    const afterClose = src.slice(ce).match(/^[ \t]*(\n|$)/);
    if (afterClose && /^[ \t]*$/.test(src.slice(closeLineStart, cs)) && closeLineStart >= oe) { cs = closeLineStart; ce += afterClose[0].length; }
    edits.push({ start: os, end: oe, text: "", rule: "unwrap-logic", block: s, detail: "${" });
    edits.push({ start: cs, end: ce, text: "", rule: "unwrap-logic", block: s, detail: "}" });
  }

  // ---- safety net: a legacy form impl#1's AST did not surface is reported, never left silently ----
  const covered = (off) => edits.some((ed) => off >= ed.start && off < ed.end) || blockers.some((b) => b.line === lineOf(src, off))
    || dupLines.has(lineOf(src, off)); // a duplicated name's declarations: reported once, by name (§7.6)
  for (const m of declMode ? src.matchAll(LEGACY_DECL_LINE) : []) {
    const tag = m[2];
    const lt = m.index + m[0].indexOf("<");
    if (markupStarts.has(lt)) continue; // an element the front end parsed as markup (`<span>=</span>`)
    const off = m.index + m[0].indexOf(m[1] ? "const" : "<");
    if (covered(off) || covered(m.index + m[0].indexOf("<"))) continue;
    const split = /\n|\/\*|\/\//.test(m[3] ?? "") ? " — a line break or a comment stands between its `>` and its `:` / `=`" : "";
    // named (S487 translator5 item 3): the reason says which cell, not only the snippet's line
    block(m[1] ? "const-cell" : "rhs-decl", off, `legacy declaration of \`${tag}\` impl#1's front end did not surface as a declaration${split} (left untouched)`);
  }
  for (const m of declMode ? src.matchAll(/<engine\b/g) : []) {
    if (!covered(m.index)) block("engine-simple", m.index, "`<engine>` impl#1's front end did not surface as an engine declaration (left untouched)");
  }

  // ---- a declaration left at the root of a file that has no <program> after the fix ----------------
  // A bare legacy declaration at a no-program file root sits in impl#1's synthetic logic; its §66
  // opener there would be free-text prose. Such a site is reported, and its rewrite withdrawn.
  if (!program && structural?.kind !== "wrap") {
    for (let i = edits.length - 1; i >= 0; i--) {
      const ed = edits[i];
      if (ed.rule !== "rhs-decl" && ed.rule !== "const-cell" && ed.rule !== "engine-simple" && ed.rule !== "engine-machine") continue;
      const at = ed.engineStart ?? ed.start;
      const d = (ed.engineStart === undefined ? decls.find((x) => x.node.span && lineOf(src, x.node.span.start) === lineOf(src, ed.start)) : null)
        ?? engines.find((x) => x.node.span && x.node.span.start === at);
      const inSynthetic = d && d.stack.some((a) => a.kind === "logic" && a._synthetic);
      const atRoot = d && d.stack.filter((a) => a.kind === "logic" && !a._synthetic).length === 0;
      if (inSynthetic || atRoot) {
        block(ed.rule, at, "declaration at the root of a file with no `<program>` (its §66 opener would be free-text there)");
        edits.splice(i, 1);
        // an engine-machine group goes together: never a removed engine with a legacy cell, or the reverse
        for (const partner of ed.machineGroup ?? []) {
          const pi = edits.indexOf(partner);
          if (pi >= 0) { edits.splice(pi, 1); if (pi < i) i--; }
        }
      }
    }
  }

  // ---- apply ------------------------------------------------------------------------------------
  edits.sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 1; i < edits.length; i++) {
    if (edits[i].start < edits[i - 1].end) {
      block("internal", edits[i].start, `overlapping rewrites (${edits[i - 1].rule} / ${edits[i].rule}) — file left untouched`);
      return { output: source, changed: false, applied: [], blockers, infos };
    }
  }
  /** Assemble the output from the edits `keep` admits, restructured when `st` is given. */
  const assemble = (keep, st) => {
    const Ek = (a, b) => {
      let out = "";
      let cur = a;
      for (const ed of edits) {
        if (!keep(ed) || ed.start < a || ed.end > b) continue;
        out += src.slice(cur, ed.start) + ed.text;
        cur = ed.end;
      }
      return out + src.slice(cur, b);
    };
    if (st?.kind === "wrap") {
      const body = Ek(0, src.length).replace(/^\s*\n/, "").replace(/\s+$/, "");
      return `${WRAP_OPENER}\n${body}\n</program>\n`;
    }
    if (st?.kind === "move") {
      const pre = Ek(0, st.ps).replace(/^\s+/, "").replace(/\s+$/, "");
      const body = Ek(st.openEnd, st.closeStart).replace(/\s+$/, "");
      const post = Ek(st.closeEnd, src.length).replace(/^\s+/, "").replace(/\s+$/, "");
      const opener = src.slice(st.ps, st.openEnd);
      const closer = src.slice(st.closeStart, st.closeEnd);
      return `${opener}\n${pre}${body.startsWith("\n") ? "" : "\n"}${body}${post ? "\n" + post : ""}\n${closer}\n`;
    }
    return Ek(0, src.length);
  };
  // Self-check, on the rules impl#1 itself compiles: the structural-only rewrite (program-wrap /
  // program-move / unwrap-logic, no declaration rewrite) must mean the same TO IMPL#1 — one top-level
  // <program> when restructured, and (opts.verify, default on) the SAME multiset of diagnostic codes
  // from a full impl#1 compile (shape lints aside); without verify, no new front-end code. Otherwise
  // every structural edit is withdrawn and the reason reported (the declaration edits stand).
  const isStructEdit = (ed) => ed.rule === "unwrap-logic";
  if (structural || edits.some(isStructEdit)) {
    const structSrc = assemble(isStructEdit, structural);
    const before = frontEndReading(filePath, src);
    const after = frontEndReading(filePath, structSrc);
    const badCount = structural && (!after || after.programs !== 1);
    let changedCodes = null;
    let notVerifiable = null;
    // S487 item 1 (c): every legacy declaration impl#1 read before, it reads the same after (with or
    // without `verify` — a lost initializer need not change a code)
    const declsChanged = !!(before && after && !badCount && before.decls !== after.decls);
    if (before && after && !badCount && !declsChanged) {
      if (opts.verify !== false) {
        const ra = compiledReadingOf(src);
        const a = ra?.codes ?? null;
        // S464 ruling: a file that does not compile cannot be verified — "same codes before and
        // after" is vacuous on it (measured S464: unwrap-logic deleted the `${` / `}` lines of a
        // file whose other function emits invalid JS).
        if (!opts.allowNonCompiling && ra && ra.errs.length > 0) notVerifiable = scratchRefusalReason(ra.errs, filePath, src, opts.inPlaceClean);
        const b = notVerifiable ? a : compiledCodes(filePath, structSrc, opts.auxSources);
        if (notVerifiable) { /* reported below */ }
        else if (!a || !b) changedCodes = ["impl#1 compile threw"];
        else if (a.join() !== b.join()) {
          const lost = a.filter((c, i) => a.indexOf(c) === i && a.filter((x) => x === c).length > b.filter((x) => x === c).length);
          const gained = b.filter((c, i) => b.indexOf(c) === i && b.filter((x) => x === c).length > a.filter((x) => x === c).length);
          changedCodes = [...lost.map((c) => `-${c}`), ...gained.map((c) => `+${c}`)];
        }
      } else {
        const fresh = [...after.codes].filter((c) => !before.codes.has(c)).sort();
        if (fresh.length) changedCodes = fresh.map((c) => `+${c}`);
      }
    }
    if (!before || !after || badCount || declsChanged || changedCodes || notVerifiable) {
      const what = structural ? (structural.kind === "wrap" ? "program-wrap" : "program-move") : "unwrap-logic";
      const why = badCount
        ? "the restructured file does not parse to one top-level `<program>` (malformed source)"
        : declsChanged ? "impl#1 reads a legacy declaration differently in the restructured file (its initializer, shape or annotation)"
        : notVerifiable ?? `impl#1 reads the restructured file differently (${changedCodes ? changedCodes.join(", ") : "front-end failure"})`;
      block(what, 0, `${why} — not restructured, no \`\${}\` unwrapped`);
      structural = null;
      for (let i = edits.length - 1; i >= 0; i--) if (isStructEdit(edits[i])) edits.splice(i, 1);
    }
  }
  // ---- S480 / S487 item 1 (b): no §66 declaration is left standing inside a `${}` -----------------
  // S480: "a §66 cell declaration may not stand inside a `${}` logic block". A declaration rewritten in
  // a top-level `${}` leaves it only through that block's unwrap / split edits; when they were refused
  // (seed order, a shared line), withdrawn (impl#1 reads the restructured file differently) or never
  // planned (a no-`<program>` file that is not wrapped — e.g. one with no top-level markup but a
  // `<match>`), the rewrite is withdrawn too and reported. Left in place, the next run — which cannot read a §66 opener
  // as a declaration — unwrapped the block, so a second run changed the first run's output.
  const logicOf = (stack) => {
    for (let i = stack.length - 1; i >= 0; i--) if (stack[i].kind === "logic" && !stack[i]._synthetic) return stack[i];
    return null;
  };
  const leavesItsBlock = (L) => edits.some((ed) => ed.rule === "unwrap-logic" && ed.block === L.span?.start);
  const IN_LOGIC = "a §66 declaration may not stand inside a `${}` logic block (S480), and this block stays — its unwrap was refused or withdrawn, or the file gets no `<program>` to unwrap it into — reported, untouched";
  // By declaration node (S239 #2254 MED-1): every rewritten declaration is checked, including the
  // first of two that share a name.
  for (const [node, ce] of [...cellEdits]) {
    const at = edits.indexOf(ce.ed);
    if (at < 0) continue;
    const L = logicOf(decls.find((d) => d.node === node)?.stack ?? []);
    if (!L || leavesItsBlock(L)) continue;
    edits.splice(at, 1);
    cellEdits.delete(node);
    block(ce.rule, ce.off, IN_LOGIC);
    // engine-machine: the machine's removal, and every other cell it is copied onto, go with its cell (S487)
    for (const partner of ce.ed.machineGroup ?? []) {
      const pi = edits.indexOf(partner);
      if (pi < 0) continue;
      edits.splice(pi, 1);
      if (partner.engineStart !== undefined) block("engine-machine", partner.engineStart, `its bound cell \`@${node.name}\` stays legacy (${IN_LOGIC.split(" — ")[0]}) — the machine is left untouched`);
      else block("engine-machine", partner.start, `bound to the same machine as \`@${node.name}\`, which stays legacy — withdrawn with it (all or nothing)`);
    }
  }
  for (const { node, stack } of engines) {
    const at = edits.findIndex((ed) => (ed.rule === "engine-simple" && ed.start === node.span?.start) || (ed.rule === "engine-machine" && ed.engineStart === node.span?.start));
    if (at < 0) continue;
    const L = logicOf(stack);
    if (!L || leavesItsBlock(L)) continue;
    const ed = edits[at];
    edits.splice(at, 1);
    block(ed.rule, node.span.start, IN_LOGIC);
    for (const partner of ed.machineGroup ?? []) {
      const ci = edits.indexOf(partner);
      if (ci >= 0) edits.splice(ci, 1);
    }
  }
  const output = assemble(() => true, structural);
  if (structural?.kind === "wrap") applied.push({ rule: "program-wrap", line: 1, detail: `wrapped the file in ${WRAP_OPENER}` });
  if (structural?.kind === "move") applied.push({ rule: "program-move", line: 1, detail: "moved items outside <program> inside it" });
  for (const ed of edits) {
    if (ed.rule === "unwrap-logic" && ed.detail === "}") continue;
    if (LOOP_RULES.includes(ed.rule)) continue; // reported per loop by fixLoops
    applied.push({ rule: ed.rule, line: lineOf(src, ed.start), detail: ed.detail });
  }
  return { output, changed: output !== source, applied, blockers, infos };
}

/** Convenience: true when the file has nothing left for a human (every legacy site rewrote). */
export const isMechanical = (r) => r.blockers.length === 0;
