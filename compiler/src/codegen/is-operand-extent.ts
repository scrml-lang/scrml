// is-operand-extent.ts
// ---------------------------------------------------------------------------
// ONE reading of where a §42 `is`-predicate's OPERAND begins, for the STRING
// rewrite path — and the lowering of every predicate whose operand the
// code-SEGMENT reader cannot see whole.
//
// Why this module exists (g-impl1-when-body-is-not-literal-key-null-only-s491):
// `rewrite.ts rewriteNotKeyword` lowers `is not` / `is given` one CODE SEGMENT at
// a time (`rewriteCodeSegments`), and a string, template, regex or comment ENDS a
// segment. So `@m["k"] is not` reached the patterns as three pieces —
// `@m[` · `"k"` · `] is not` — nothing matched the orphan, and the leftover `not`
// fell through to the bare-`not`-to-`null` rule: `] is null`, then `=== null`.
//
// SPEC §42.8: "The `is not` operator SHALL compile to
// `(x === null || x === undefined)`". The `undefined` arm is exactly what that
// degradation lost, and a MISSING key reads `undefined` — so
// `if (!(@bans["u"] is not)) { …allow… }` was TRUE for a user with no ban entry.
// A deny became an allow, at exit 0, with no diagnostic.
//
// ⚑ ONE ALTITUDE, NOT A PATTERN LIST. Quoted keys, single-quoted keys, template
// keys, concatenated keys, a key that CONTAINS the operator, nested brackets,
// computed brackets, call operands, regex operands, a comment or a line break
// before `is` — these are not twenty-six defects. They are one: a text rewrite
// deciding an operand's EXTENT with regexes that cannot see structure. So this
// module answers the extent question once, structurally:
//
//   1. `scanCodeAtoms` — ONE forward pass records every literal / comment as an
//      ATOM (first index → last index) and marks which characters are CODE. A
//      template is one atom even when its `${ … }` interpolations are code.
//   2. `findIsOperandExtent` — walks LEFT from `is` over that view: balanced
//      `(…)` / `[…]` groups (atoms skipped, so a bracket inside a key is text,
//      not structure), `.member` links, call and index tails, and a base that may
//      be a name, an `@cell`, a `<#id>` ref, a string / template / regex literal,
//      a parenthesised group or an object literal. It is the literal-aware twin
//      of `expression-parser.ts scanLhsLeft` (the AST path's scanner).
//   3. `lowerIsOpsByOperandExtent` — lowers only the sites the segment reader
//      MISSES; everything it reads is left to it, byte for byte.
//
// SPEC §42.2.4: "`expr is not` and `expr is given` … SHALL be valid for any
// expression `expr`" and the operand is read ONCE — so every site lowered here
// binds its operand with the shared single-eval IIFE.
//
// Leaf module: imports only the shared regex-vs-division decision and the shared
// §42.8 lowering, so `rewrite.ts` can use it without a cycle.
// ---------------------------------------------------------------------------

import { regexAllowedAfter } from "./code-segments.ts";
import { lowerAbsenceCheck, lowerPresenceCheck } from "./is-predicate-lowering.ts";

// ---------------------------------------------------------------------------
// 1. The code / atom view
// ---------------------------------------------------------------------------

/** What kind of non-code run an atom is. */
export const ATOM_NONE = 0;
export const ATOM_STRING = 1;
export const ATOM_TEMPLATE = 2;
export const ATOM_REGEX = 3;
export const ATOM_COMMENT = 4;

export interface CodeAtoms {
  /** 1 where the character is CODE: outside every literal body and comment. A
   *  template's `${ … }` interpolation interior is code; its delimiters are not. */
  readonly code: Uint8Array;
  /** At the LAST index of each atom, that atom's FIRST index; -1 everywhere else. */
  readonly atomStart: Int32Array;
  /** At the LAST index of each atom, its kind (`ATOM_*`); `ATOM_NONE` elsewhere. */
  readonly atomKind: Uint8Array;
}

const IDENT_PART = /[A-Za-z0-9_$]/;

/** Index just past the string literal opened at `s[i]`; the line end when unterminated. */
function stringEnd(s: string, i: number): number {
  const quote = s[i];
  let j = i + 1;
  while (j < s.length) {
    if (s[j] === "\\") { j += 2; continue; }
    if (s[j] === quote) return j + 1;
    if (s[j] === "\n") return j;
    j++;
  }
  return s.length;
}

/** Index just past the regex literal opened at `s[i]`, or -1 when `/` is division. */
function regexEnd(s: string, i: number): number {
  let j = i + 1;
  while (j < s.length) {
    const c = s[j];
    if (c === "\n") return -1;
    if (c === "\\") { j += 2; continue; }
    if (c === "[") {
      j++;
      while (j < s.length && s[j] !== "]") {
        if (s[j] === "\n") return -1;
        j += s[j] === "\\" ? 2 : 1;
      }
      j++;
      continue;
    }
    if (c === "/") {
      j++;
      while (j < s.length && IDENT_PART.test(s[j])) j++;
      return j;
    }
    j++;
  }
  return -1;
}

/**
 * Record every literal and comment of `text` as an atom, and mark the code.
 *
 * ONE forward pass. A template literal is recorded as a SINGLE atom spanning its
 * opening and closing backticks — that is what the leftward operand walk needs,
 * since a template is one primary however many interpolations it holds — while
 * each `${ … }` interior is still marked CODE (and scanned, so a predicate
 * written inside an interpolation is found and lowered like any other).
 */
export function scanCodeAtoms(text: string): CodeAtoms {
  const n = text.length;
  const code = new Uint8Array(n);
  const atomStart = new Int32Array(n).fill(-1);
  const atomKind = new Uint8Array(n);
  const mayHoldLiteral = /["'`/]/.test(text);
  if (!mayHoldLiteral) {
    code.fill(1);
    return { code, atomStart, atomKind };
  }

  /** Mark [from, to) non-code and record it as one atom of `kind`. */
  const atom = (from: number, to: number, kind: number): void => {
    if (to <= from) return;
    atomStart[to - 1] = from;
    atomKind[to - 1] = kind;
  };

  /** Scan the CODE run [from, to), recording the atoms nested in it. */
  const scanCode = (from: number, to: number): void => {
    let i = from;
    while (i < to) {
      const c = text[i];
      if (c === '"' || c === "'") {
        const e = Math.min(stringEnd(text, i), to);
        atom(i, e, ATOM_STRING);
        i = e;
        continue;
      }
      if (c === "`") {
        const e = scanTemplate(i, to);
        atom(i, e, ATOM_TEMPLATE);
        i = e;
        continue;
      }
      if (c === "/" && text[i + 1] === "/") {
        let e = text.indexOf("\n", i);
        if (e === -1 || e > to) e = to;
        atom(i, e, ATOM_COMMENT);
        i = e;
        continue;
      }
      if (c === "/" && text[i + 1] === "*") {
        const close = text.indexOf("*/", i + 2);
        const e = close === -1 ? to : Math.min(close + 2, to);
        atom(i, e, ATOM_COMMENT);
        i = e;
        continue;
      }
      if (c === "/" && regexAllowedAfter(text.slice(0, i))) {
        const e = regexEnd(text, i);
        if (e !== -1 && e <= to) {
          atom(i, e, ATOM_REGEX);
          i = e;
          continue;
        }
      }
      code[i] = 1;
      i++;
    }
  };

  /**
   * Index just past the template opened at `text[open]` (bounded by `to`). The
   * interpolations inside are scanned as code; the backticks and `${` / `}` are
   * delimiters and stay non-code.
   */
  function scanTemplate(open: number, to: number): number {
    let j = open + 1;
    while (j < to) {
      const c = text[j];
      if (c === "\\") { j += 2; continue; }
      if (c === "`") return j + 1;
      if (c === "$" && text[j + 1] === "{") {
        const close = braceCloseRight(j + 1, to);
        if (close === -1) return to;
        scanCode(j + 2, close);
        j = close + 1;
        continue;
      }
      j++;
    }
    return to;
  }

  /**
   * The `}` closing the `{` at `open`, bounded by `to`; -1 when unbalanced. The
   * walk steps over nested literals, so a `}` inside a string is not the close.
   */
  function braceCloseRight(open: number, to: number): number {
    let depth = 0;
    let i = open;
    while (i < to) {
      const c = text[i];
      if (c === '"' || c === "'") { i = stringEnd(text, i); continue; }
      if (c === "`") { i = skipTemplateOnly(i, to); continue; }
      if (c === "/" && text[i + 1] === "/") {
        const e = text.indexOf("\n", i);
        i = e === -1 ? to : e;
        continue;
      }
      if (c === "/" && text[i + 1] === "*") {
        const e = text.indexOf("*/", i + 2);
        i = e === -1 ? to : e + 2;
        continue;
      }
      if (c === "{") depth++;
      else if (c === "}") { depth--; if (depth === 0) return i; }
      i++;
    }
    return -1;
  }

  /** Index just past the template at `open`, WITHOUT recording anything. */
  function skipTemplateOnly(open: number, to: number): number {
    let j = open + 1;
    while (j < to) {
      const c = text[j];
      if (c === "\\") { j += 2; continue; }
      if (c === "`") return j + 1;
      if (c === "$" && text[j + 1] === "{") {
        const close = braceCloseRight(j + 1, to);
        if (close === -1) return to;
        j = close + 1;
        continue;
      }
      j++;
    }
    return to;
  }

  scanCode(0, n);
  return { code, atomStart, atomKind };
}

// ---------------------------------------------------------------------------
// 2. The operand extent
// ---------------------------------------------------------------------------

/**
 * Words that END the leftward operand walk: a `(…)` group directly right of one
 * is a GROUPING paren, never a call. The same set `expression-parser.ts` uses for
 * the AST path's `scanLhsLeft` (`IS_LHS_STOP_KEYWORDS`) — every word here is
 * reserved in every mode AND can never be a callee, so reading it as a stop
 * cannot change the meaning of a program that compiled before.
 */
const STOP_KEYWORDS: ReadonlySet<string> = new Set([
  "return", "throw", "case", "else", "do", "in", "instanceof", "yield",
]);

/**
 * Unary WORDS whose precedence against `is` SPEC does not rule (§42 says nothing
 * about `typeof x is not`). Where one sits immediately left of the operand's
 * base, the extent is not decidable and this path declines — the text is left
 * exactly as the segment reader leaves it, never guessed at.
 */
const UNRULED_PREFIX_WORDS: ReadonlySet<string> = new Set([
  "typeof", "void", "delete", "new", "await",
]);

/** Arithmetic left of the base: `n + o["k"] is not` has no ruled extent either. */
const UNRULED_PREFIX_CHARS = /[-+*/%~]/;

/** Characters after which an object literal `{ … }` is a VALUE, not a block. */
const OBJECT_LITERAL_PREDECESSORS = /[(,=?&|!:[]/;

export interface IsOperandExtent {
  /** First index of the operand (inclusive). */
  readonly start: number;
  /** One past the operand's last index. */
  readonly end: number;
  /** The `[` / `]` index pairs that are INDEX LINKS of the operand's own chain. */
  readonly indexLinks: ReadonlyArray<{ open: number; close: number }>;
}

/** The index of the `(` / `[` matching the close at `from`, skipping atoms; -1 when unbalanced. */
function matchOpenLeft(text: string, a: CodeAtoms, from: number, open: string, close: string): number {
  let depth = 0;
  let k = from;
  while (k >= 0) {
    if (a.atomStart[k] >= 0) { k = a.atomStart[k] - 1; continue; }
    if (a.code[k] !== 1) { k--; continue; }
    const c = text[k];
    if (c === close) depth++;
    else if (c === open) { depth--; if (depth === 0) return k; }
    k--;
  }
  return -1;
}

/** Walk left from `from` over whitespace and comments; the first index that is neither, or -1. */
function skipTriviaLeft(text: string, a: CodeAtoms, from: number): number {
  let k = from;
  for (;;) {
    while (k >= 0 && /\s/.test(text[k])) k--;
    if (k < 0) return -1;
    if (a.atomStart[k] >= 0 && a.atomKind[k] === ATOM_COMMENT) { k = a.atomStart[k] - 1; continue; }
    return k;
  }
}

/**
 * If `text[end]` is the `>` closing a TIGHT `<#ident>` request / input-state ref,
 * the index of its `<`; otherwise -1. Mirrors `expression-parser.ts
 * matchInputStateSigilLeft`, whose reading of the sigil this path must match.
 */
function requestSigilLeft(text: string, end: number): number {
  if (text[end] !== ">") return -1;
  let j = end - 1;
  const identEnd = j;
  while (j >= 0 && IDENT_PART.test(text[j])) j--;
  if (j === identEnd) return -1;
  if (!/[A-Za-z_$]/.test(text[j + 1])) return -1;
  if (text[j] !== "#" || text[j - 1] !== "<") return -1;
  return j - 1;
}

/** The identifier word ending at `text[i]`, or "" when `i` is not an identifier end. */
function wordEndingAt(text: string, i: number): string {
  if (i < 0 || !IDENT_PART.test(text[i])) return "";
  let j = i;
  while (j >= 0 && IDENT_PART.test(text[j])) j--;
  if (j >= 0 && (text[j] === "." || text[j] === "@")) return "";
  return text.slice(j + 1, i + 1);
}

/**
 * The extent of the operand that ends just left of `isStart` (the `i` of `is`),
 * or null when this path cannot rule it.
 *
 * The walk is right-to-left over the atom view, so a bracket, quote or comment
 * inside a string or a key is TEXT and never structure:
 *
 *   Operand := Base Tail*
 *   Base    := `@`? Ident | `<#` Ident `>` | `(` Expr `)` | `{` … `}` | String
 *            | Template | Regex
 *   Tail    := `.` Ident | `(` Args `)` | `[` Index `]`
 *
 * null is returned — and the text then keeps whatever the segment reader makes of
 * it — when the operand holds an optional link (`o?.["k"]`, whose short-circuit a
 * rewrite would lose), when its base sits right of an operator or unary word
 * whose precedence against `is` is unruled, or when no base is found at all.
 */
export function findIsOperandExtent(text: string, a: CodeAtoms, isStart: number): IsOperandExtent | null {
  const end = skipTriviaLeft(text, a, isStart - 1);
  if (end < 0) return null;

  const indexLinks: Array<{ open: number; close: number }> = [];
  let pos = end;
  let start = -1;
  let baseFound = false;

  while (pos >= 0) {
    pos = skipTriviaLeft(text, a, pos);
    if (pos < 0) break;

    // A literal that ENDS here is the chain's base: `/zz/.exec(s)`, `` `a${b}`[k] ``,
    // `"ab"[i]`. (A comment was already stepped over by skipTriviaLeft.)
    if (a.atomStart[pos] >= 0) {
      start = a.atomStart[pos];
      baseFound = true;
      break;
    }

    const c = text[pos];

    if (c === ")") {
      const open = matchOpenLeft(text, a, pos, "(", ")");
      if (open === -1) return null;
      start = open;
      pos = open - 1;
      continue; // a call tail chains left; a grouping paren stops at the next step
    }

    if (c === "]") {
      const open = matchOpenLeft(text, a, pos, "[", "]");
      if (open === -1) return null;
      if (text[skipTriviaLeft(text, a, open - 1)] === "." ) {
        // `o?.["k"]` — an OPTIONAL computed link. Its short-circuit cannot survive
        // being rewritten into a call, so the operand is left unruled.
        return null;
      }
      indexLinks.push({ open, close: pos });
      start = open;
      pos = open - 1;
      continue; // an index tail always has a receiver left of it
    }

    if (c === "}") {
      // An object literal is a base only where an expression MUST start; elsewhere
      // a `}` ends a block and there is no operand here.
      const open = matchOpenLeft(text, a, pos, "{", "}");
      if (open <= 0) return null;
      const before = skipTriviaLeft(text, a, open - 1);
      if (before < 0 || !OBJECT_LITERAL_PREDECESSORS.test(text[before])) return null;
      start = open;
      baseFound = true;
      break;
    }

    if (c === ">") {
      const sigil = requestSigilLeft(text, pos);
      if (sigil === -1) break;
      start = sigil;
      baseFound = true;
      break;
    }

    if (IDENT_PART.test(c)) {
      const identEnd = pos;
      while (pos >= 0 && IDENT_PART.test(text[pos])) pos--;
      const identStart = pos + 1;
      const link = skipTriviaLeft(text, a, pos);
      const isMember = link >= 0 && text[link] === ".";
      if (!isMember && STOP_KEYWORDS.has(text.slice(identStart, identEnd + 1))) break;
      start = identStart;
      if (isMember) {
        if (link > 0 && text[link - 1] === "?") return null; // `o?.k` — optional link
        if (link > 0 && text[link - 1] === ".") return null; // `..` / a number tail
        pos = link - 1;
        start = link;
        continue;
      }
      if (link >= 0 && text[link] === "@") start = link;
      baseFound = true;
      break;
    }

    break;
  }

  if (!baseFound) {
    // The walk ended on a bracket group. `(…)` at the head is a GROUPING paren and
    // is itself the base; a bare `[…]` is an index tail with no receiver (or an
    // array literal) and is not an operand this path rules.
    if (start < 0 || text[start] !== "(") return null;
  }
  if (start < 0 || start > end) return null;

  // An operator or an unruled unary word immediately left of the base leaves the
  // operand's extent undecided (`n + o["k"] is not`, `typeof o["k"] is not`).
  const before = skipTriviaLeft(text, a, start - 1);
  if (before >= 0) {
    if (a.atomStart[before] >= 0) return null;
    if (UNRULED_PREFIX_CHARS.test(text[before])) return null;
    if (UNRULED_PREFIX_WORDS.has(wordEndingAt(text, before))) return null;
  }

  return { start, end: end + 1, indexLinks };
}

// ---------------------------------------------------------------------------
// 3. The lowering driver
// ---------------------------------------------------------------------------

/**
 * A bracket READ that asks, at run time, whether its receiver is a value-native
 * MAP (§59.6 — "Map reads ARE bracket-native (`@m[k]` → `V | not`)").
 *
 * A map keeps its entries behind `_scrml_map_get`, so a RAW `map["k"]` is always
 * `undefined` — a present key reads as absent. The string path has no types, so
 * the receiver is asked at run time instead; every other receiver keeps the exact
 * JS property read it had. `_scrml_map_get` is named only inside the map branch,
 * so a target whose runtime has no map support never evaluates it.
 *
 * Emitted ONLY for the index links of an operand this path lowers. Every OTHER
 * map-cell bracket read in the same text is already lowered by
 * `map-bracket-read-lowering.ts` (client pass 20, §59.6) from the file's map-cell
 * registry; this covers the receivers that registry cannot name — a map in a
 * struct field, a returned map, a local alias, a request payload.
 */
// (`&&`, never `!= null`: the client pipeline's later `rewriteEqualityOps` pass
// turns every `==` / `!=` into the structural-equality call, which is not defined
// in a library or tool target — and a falsy non-map receiver reads exactly as it
// did before, while a nullish one still throws on the property read, as JS does.)
const MAP_AWARE_INDEX_READ =
  "((__scrml_recv, __scrml_key) => __scrml_recv && __scrml_recv.__scrml_map === true"
  + " ? _scrml_map_get(__scrml_recv, __scrml_key) : __scrml_recv[__scrml_key])";

/**
 * A map / set READ this text path does NOT lower: a method call or `.size` on a
 * receiver that may be a value-native map, or an optional computed index.
 *
 * ⚑ Why a predicate's lowering is DECLINED for the whole text when one is present.
 * Correcting an absence test changes which code RUNS beside it. In
 * `@m["k"] is not && !@bans.has("u1")` the right-hand read never ran only because
 * the test was wrongly false; with the test right it runs — and on this path
 * `@bans.has(…)` is still a RAW `.has` on the runtime map's representation, which
 * is not a function (measured on main: a `when` body's `if (!@bans.has("u1"))`
 * emits `_scrml_cs_reactive_get("bans").has("u1")` and throws). Waking that is a
 * page that used to answer wrongly and now dies.
 *
 * So where the text holds a read this path cannot make right, it is left EXACTLY
 * as the base has it — wrong answer and all — and the wider raw-read root is a
 * gap of its own (`g-impl1-map-method-read-raw-in-text-path-s494`), not something
 * to half-fix here. The list is the §59.6 / §59.12 observation surface; a mutator
 * is included because its result feeds a read.
 */
const UNLOWERED_MAP_READ_RE =
  /\?\.\s*\[|\.\s*size(?![A-Za-z0-9_$])|\.\s*(?:get|getOr|has|insert|remove|update|insertAll|keys|values|entries|sorted|sortedBy|add|elements|union|intersect|difference)\s*\(/;

/** The operator forms this path lowers, longest first so `not not` wins over `not`. */
const IS_SUFFIXES: ReadonlyArray<{ words: string[]; absence: boolean }> = [
  { words: ["not", "not"], absence: false },
  { words: ["not"], absence: true },
  { words: ["some"], absence: false },
  { words: ["given"], absence: false },
];

interface Edit {
  /** Where the text is replaced. */
  readonly at: number;
  readonly end: number;
  readonly text: string;
  /** One past the end of the construct this edit belongs to — two edits at one
   *  point are ordered OUTER first, so nested rewrites compose. */
  readonly extent: number;
}

/** The word starting at `from` (trivia already skipped), or "". */
function wordAt(text: string, from: number): string {
  if (from >= text.length || !/[A-Za-z_$]/.test(text[from])) return "";
  let j = from;
  while (j < text.length && IDENT_PART.test(text[j])) j++;
  return text.slice(from, j);
}

/** Walk right from `from` over whitespace and comments; -1 past the end. */
function skipTriviaRight(text: string, a: CodeAtoms, from: number): number {
  let k = from;
  for (;;) {
    while (k < text.length && /\s/.test(text[k])) k++;
    if (k >= text.length) return -1;
    if (a.code[k] !== 1) {
      // A comment is trivia; any other atom ends the scan.
      let last = k;
      while (last < text.length && a.atomStart[last] < 0) last++;
      if (last < text.length && a.atomStart[last] === k && a.atomKind[last] === ATOM_COMMENT) { k = last + 1; continue; }
      return k;
    }
    return k;
  }
}

/** `text` with every non-code character blanked, so a pattern cannot match inside a literal. */
function codeOnly(text: string, a: CodeAtoms): string {
  let out = "";
  for (let i = 0; i < text.length; i++) out += a.code[i] === 1 ? text[i] : " ";
  return out;
}

/**
 * Lower every `<operand> is not` / `is not not` / `is some` / `is given` whose
 * operand the code-SEGMENT reader cannot see whole; leave every other site to it,
 * byte for byte.
 *
 * A site is this path's exactly when the segment reader is BLIND to it — when a
 * literal or comment falls inside the operand or between the operand and the
 * operator, or when the operator is not spelled with single spaces (the patterns
 * there are literal `" is not"`). That is the whole discriminator: no shape list,
 * and no output change anywhere the existing patterns already match.
 *
 * A PRESENCE test (`is given` / `is some` / `is not not`) whose operand ends in a
 * bracket INDEX is deliberately NOT lowered. That read's meaning depends on the
 * receiver's type (§59.6), and on the base it is REFUSED, loudly, with a
 * diagnostic. Only the absence direction — the one that silently answered WRONG —
 * is corrected here; turning the refusal into an answer is its own change, filed
 * as its own gap.
 */
export function lowerIsOpsByOperandExtent(text: string): string {
  if (!text || typeof text !== "string") return text;
  if (!/\bis\b/.test(text)) return text;

  const atoms = scanCodeAtoms(text);
  if (UNLOWERED_MAP_READ_RE.test(text) && UNLOWERED_MAP_READ_RE.test(codeOnly(text, atoms))) return text;
  const edits: Edit[] = [];

  for (let i = 0; i + 1 < text.length; i++) {
    if (atoms.code[i] !== 1) continue;
    if (text[i] !== "i" || text[i + 1] !== "s") continue;
    if (i > 0 && /[A-Za-z0-9_$.@]/.test(text[i - 1])) continue;
    if (i + 2 < text.length && IDENT_PART.test(text[i + 2])) continue;

    // The suffix: `not not` / `not` / `some` / `given`, each trivia-tolerant.
    let suffix: { absence: boolean; end: number } | null = null;
    for (const cand of IS_SUFFIXES) {
      let cursor = i + 2;
      let ok = true;
      for (const word of cand.words) {
        const at = skipTriviaRight(text, atoms, cursor);
        if (at < 0 || at === cursor || atoms.code[at] !== 1 || wordAt(text, at) !== word) { ok = false; break; }
        cursor = at + word.length;
      }
      if (ok) { suffix = { absence: cand.absence, end: cursor }; break; }
    }
    if (suffix === null) continue;

    const extent = findIsOperandExtent(text, atoms, i);
    if (extent === null) continue;

    // Everything the segment reader sees whole stays its business.
    const operand = text.slice(extent.start, extent.end);
    const operatorText = text.slice(extent.end, suffix.end);
    const canonicalOperator = /^ is (?:not not|not|some|given)$/.test(operatorText);
    let segmentBlind = !canonicalOperator;
    for (let k = extent.start; !segmentBlind && k < suffix.end; k++) {
      if (atoms.code[k] !== 1 || atoms.atomStart[k] >= 0) segmentBlind = true;
    }
    if (!segmentBlind) continue;

    // A presence test on a bracket index keeps the base's refusal (see above).
    if (!suffix.absence && extent.indexLinks.length > 0
        && extent.indexLinks.some((l) => l.close === extent.end - 1)) continue;

    // `("L") is some` — `rewrite.ts lowerParenthesizedStringIsOps` runs first and
    // already lowered the grouped-string form; nothing is left for this path.
    if (/^\(\s*(["'])(?:[^"'\\\n]|\\.)*\1\s*\)$/.test(operand)) continue;

    const slot = "\u0000";
    const [open, close] = (suffix.absence ? lowerAbsenceCheck(slot, false) : lowerPresenceCheck(slot, false)).split(slot);
    edits.push({ at: extent.start, end: extent.start, text: open, extent: suffix.end });
    edits.push({ at: extent.end, end: suffix.end, text: close, extent: suffix.end });
    for (const link of extent.indexLinks) {
      edits.push({ at: extent.start, end: extent.start, text: MAP_AWARE_INDEX_READ + "(", extent: link.close + 1 });
      edits.push({ at: link.open, end: link.open + 1, text: ", (", extent: link.close + 1 });
      edits.push({ at: link.close, end: link.close + 1, text: "))", extent: link.close + 1 });
    }
  }

  if (edits.length === 0) return text;
  // Of two edits at one point the OUTER construct's goes first, so a predicate
  // nested inside another's operand — and an index read inside a lowered
  // operand — each keep their own brackets.
  edits.sort((x, y) => x.at - y.at || y.extent - x.extent);
  let out = "";
  let pos = 0;
  for (const e of edits) {
    if (e.at < pos) return text; // overlapping extents: leave the text alone
    out += text.slice(pos, e.at) + e.text;
    pos = e.end;
  }
  return out + text.slice(pos);
}
