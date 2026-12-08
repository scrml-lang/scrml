// analyze-next3-s487.test.js — lane s487-analyze-next3: the folded analyze-lane review items of #2277
// (folded-next.md "## analyze lane (from #2277 review …)") and of #2281 r2 (the guard follow-up).

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const run = (src) => frontEnd(mods, [{ path: "app.scrml", src }]);
const errs = (src) => run(src).diags.filter((d) => d.severity === "Error");
const codes = (src) => errs(src).map((d) => d.code);

// #2277 review LOW-1: #2277 made a binder list of the wrong arity type no binder by position (§18.7: "bind
// one name (or `_`) per payload field, in declaration order") at four sites; the `!{}` handler site and the
// markup `<match>` site were untested (mutants M09 / M10 survived). Reverted, a binder takes the field at its
// position and the arm body draws a second, false report beside E-TYPE-021.
describe("s487-analyze-next3 — the wrong-arity binder list at the handler and markup `<match>` sites", () => {
  const E = `type E:enum = { Bad(msg: string), Gone }\nlet <out:int=0/>\nfunction risky(n: int)! E { if (n > 3) { fail E.Bad("x"); } return n; }\n`;
  const fnProg = (fn) => `<program>\n${E}${fn}\n<p>\${@out}</p>\n<button onclick=\${go()}>go</button>\n</program>\n`;
  test("a `!{}` arm `.Bad(a, b)` (one field): E-TYPE-021 alone — no E-TYPE-031 from `a` typed `string`", () => {
    expect(codes(fnProg(`function go() { risky(1) !{ .Bad(a, b) :> { const s: int = a; @out = s; }, .Gone :> { @out = 0; } }; }`))).toEqual(["E-TYPE-021"]);
    expect(codes(fnProg(`function go() { const r = risky(1) !{ .Bad(a, b) :> a, .Gone :> 0 }; @out = r; }`))).toEqual(["E-TYPE-021"]);
    // the right arity still types the binder by its field
    expect(codes(fnProg(`function go() { risky(1) !{ .Bad(a) :> { const s: int = a; @out = s; }, .Gone :> { @out = 0; } }; }`))).toEqual(["E-TYPE-031"]);
  });
  const mProg = (arm) => `<program>\ntype Ph:enum = { A(v: int, w: string), B }\nlet <ph:Ph=.B/>\n<p><match on=@ph>\n  ${arm}\n  <B><span>b</span></>\n</match></p>\n</program>\n`;
  test("a markup `<match>` arm `<A(s, t, u)>` (two fields): E-TYPE-021 alone — no operand report from `s` typed `int`", () => {
    expect(codes(mProg(`<A(s, t, u)><i>\${s + "!"}</i></>`))).toEqual(["E-TYPE-021"]);
    expect(codes(mProg(`<A(s)><i>\${s + "!"}</i></>`))).toEqual(["E-TYPE-021"]);
    // the right arity still types each binder by its field
    expect(codes(mProg(`<A(v, w)><i>\${v + "!"}</i></>`))).toEqual(["E-OPERATOR-OPERAND-TYPE"]);
    expect(codes(mProg(`<A(v, w)><i>\${w + "!"}</i></>`))).toEqual([]);
  });
});

// #2277 review LOW-1 (M14, pre-existing line): allExprsIn walks a nested function's body too (localFnOf) —
// its trap-site and `broadcast()` callers rely on it ("every block is still reached").
describe("s487-analyze-next3 — a trap site inside a nested function is still seen", () => {
  const prog = (fn) => `<program>\n\${ const items: int[] = []; }\n\${ ${fn} }\n<p id="a" if=(items.length > 0)>\${ const first: int = firstIn(items); }in</p>\n<p id="z">end</p>\n</program>\n`;
  test("an index read only in a nested function the outer one calls: E-FILE-SCOPE-INIT-IN-CONSTRUCT", () => {
    expect(codes(prog(`function firstIn(xs: int[]) -> int { function at0(ys: int[]) -> int { return ys[0]; } return at0(xs); }`))).toEqual(["E-FILE-SCOPE-INIT-IN-CONSTRUCT"]);
  });
  // channelPass reads a nested function's `broadcast()` only through its outer function's allExprsIn
  // ("a nested function declaration is part of its outer function's body") — the M14 witness
  test("`broadcast()` only in a nested function, outside any `<channel>`: E-CHANNEL-004", () => {
    expect(codes(`<program>\nlet <n:int=0/>\nfunction outer() { function inner() { broadcast("x"); } inner(); @n = 1; }\n<button onclick=\${outer()}>\${@n}</button>\n</program>\n`)).toEqual(["E-CHANNEL-004"]);
  });
});

// #2277 review LOW-2: the `!{}` twin of #2249 NIT-1. A value arm whose last statement is a `match` none of
// whose arms yields a value is an arm that yields nothing — §18.4 rule 4: "If all arms produce `void`, the
// match expression has type `void` and is treated as a statement (§18.3)"; §18.5: "a block arm with no
// `lift` has result type `void`". The `match`-arm twin reports the arm (E-TYPE-001 "produces no value"); the
// `!{}` arm now gets its own no-value report (E-ERROR-012), as its `given` twin always did — not the inner
// `match` resolved as the arm's value (a misstated "leaving arm in a `match` whose value is used" refusal,
// or "a write as an arm" per inner arm).
describe("s487-analyze-next3 — a `!{}` value arm ending in a statement `match`: the arm's no-value report", () => {
  const prog = (fn) => `<program>\ntype K:enum = { A, B(n: int), C }\ntype E:enum = { Bad }\nlet <log:string=""/>\nlet <out:string=""/>\nfunction risky(n: int)! E { if (n > 3) { fail E.Bad; } return n; }\n${fn}\n<p id="o">\${@out}</p>\n</program>\n`;
  const h = (inner) => prog(`function f(k: K, n: int) -> int { const r = risky(n) !{ _ :> { @log = "x"; match k { ${inner} }; } }; return r; }`);
  const h1 = (inner) => prog(`function f(k: K, n: int) -> int { const r = risky(n) !{ _ :> { match k { ${inner} }; } }; return r; }`);
  // s487-analyze-next4 (g-boot-blockdiverges-exhaustive-match-return-s487): inner arms that ALL leave, in a
  // `match` that takes every value, leave the arm on every path (§18.4) — accepted and run in
  // match-leaving-tail-s487.test.js; inner arms that write, or mix, still fall through
  test("inner arms that write, or mix: E-ERROR-012 once, naming the handler's arm", () => {
    for (const inner of [`.A :> { @log = "a"; }, else :> { @log = "c"; }`, `.B(m) :> { return 1; }, .A :> { @log = "a"; }, else :> { @log = "c"; }`]) {
      const r = errs(h(inner));
      expect(r.map((d) => d.code)).toEqual(["E-ERROR-012"]);
      expect(r[0].message).toContain("Arm '_' of the handler on 'risky(…)' produces no value");
    }
  });
  test("the `given` twin gets the same report", () => {
    const r = errs(prog(`function f(k: K, n: int | not) -> int { const r = risky(1) !{ _ :> { @log = "x"; match k { given n :> { return 1; }, .A :> { @log = "a"; }, else :> { @log = "c"; } }; } }; return r; }`));
    expect(r.map((d) => d.code)).toEqual(["E-ERROR-012"]);
  });
  // s487-analyze-next4 (g-boot-arm-leaves-through-stmt-match-s487): the all-leaving inner `match` (`.B(m) :>
  // { return 1; }, else :> { return 2; }`) now leaves the arm — match-leaving-tail-s487.test.js
  test("the `match`-arm twin keeps E-TYPE-001", () => {
    expect(codes(prog(`function f(k: K, n: int) -> int { const y = match k { .A :> { @log = "x"; match k { .B(m) :> { return 1; }, else :> { @log = "c"; } }; }, else :> 0 }; return y; }`))).toEqual(["E-TYPE-001"]);
  });
  // #2277 review NIT-3: an EXPRESSION arm yields a value even when it is a write — a trailing `match` of
  // write-expression arms is a bare value, E-ARM-TAIL-VALUE (plus the write-as-arm refusals), in both twins
  test("a trailing `match` of values or of write-expression arms stays E-ARM-TAIL-VALUE in both twins", () => {
    expect(codes(h(`.B(m) :> 1, else :> 2`))).toEqual(["E-ARM-TAIL-VALUE"]);
    expect(codes(h(`.A :> @log = "a", else :> @log = "b"`))[0]).toBe("E-ARM-TAIL-VALUE");
    expect(codes(prog(`function f(k: K, n: int) -> int { const y = match k { .A :> { @log = "x"; match k { .B(m) :> @log = "a", else :> @log = "b" }; }, else :> 0 }; return y; }`))).toEqual(["E-ARM-TAIL-VALUE"]);
  });
  // #2289 review LOW-2 (r1, R6): the stmtTailMatch boundary — a ONE-statement arm `{ match k { … }; }` is the
  // §17.6.10 single-expression reading (bareTail's own boundary: "A single-expression `{ e }` is that
  // expression"), so the inner `match` IS the arm's value and is judged as one, never the arm's E-ERROR-012
  test("a one-statement arm `{ match k { … }; }` keeps the single-expression reading", () => {
    const r = errs(h1(`.A :> { return 1; }, else :> { return 2; }`));
    expect(r.map((d) => d.code)).not.toContain("E-ERROR-012");
    expect(r.length).toBeGreaterThan(0);
    expect(r.every((d) => d.code === "E-BOOTSTRAP-UNSUPPORTED" && d.message.includes("in a `match` whose value is used"))).toBe(true);
  });
  test("a statement-position handler with a statement `match` in its arm is legal", () => {
    expect(codes(prog(`function f(k: K, n: int) { risky(n) !{ _ :> { @log = "x"; match k { .A :> { return; }, else :> { @log = "c"; } }; } }; }\nfunction go() { f(.A, 5); @out = @log; }\n<button onclick=\${go()}>go</button>`))).toEqual([]);
  });
});

// #2277 review NIT-1 / NIT-2: a `?{}` chained through `.acrossTenants()` IS the query (§19.8.3: "A `?{}`
// query is a **failable expression everywhere**"), so `?` on it is not E-ERROR-004 ("not a call of a
// failable function") — the chain is refused by name where it stands, one report. A chain WITHOUT
// `.acrossTenants()` (`(?{…}).get()`) keeps the generic method refusal, never the tenant opt-out message.
describe("s487-analyze-next3 — `?` on a `?{}` chain through `.acrossTenants()`", () => {
  const prog = (fn, h = `!{ _ :> return }`) => `<program db="./app.db">\n    <schema>\n        ?{\`CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)\`}\n    </>\n    \${\ntype E:enum = { Bad }\n${fn}\n    }\n    <button onclick=\${ f() ${h} }>go</button>\n</program>\n`;
  test("`?{…}.acrossTenants().get()?`: the opt-out refused by name, no E-ERROR-004", () => {
    for (const chain of [".acrossTenants().get()", ".acrossTenants().run()", ".acrossTenants()"]) {
      const r = errs(prog(`function f()! E { const u = ?{\`SELECT id FROM notes\`}${chain}?; return 1; }`));
      expect(r.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
      expect(r[0].message).toContain("`.acrossTenants()` is the §14.8.10 tenant opt-out");
    }
  });
  test("`?` on a method of the query's VALUE is still E-ERROR-004", () => {
    expect(codes(prog(`function f()! E { const u = ?{\`SELECT id FROM notes\`}.acrossTenants().all().filter(x => true)?; return 1; }`)).sort()).toEqual(["E-BOOTSTRAP-UNSUPPORTED", "E-ERROR-004"]);
  });
  test("`(?{…}).get() !{…}`: the generic `.get(…)` refusal alone — not the tenant opt-out message", () => {
    const r = errs(prog(`function f() -> int { const u = (?{\`SELECT id FROM notes\`}).get() !{ _ :> { return 0; } }; return 1; }`, `!{ .Transport(_) :> return }`));
    expect(r.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(r[0].message).toContain("`.get(…)` is not in the bootstrap");
    expect(r[0].message).not.toContain("acrossTenants");
  });
});

// #2281 r2 follow-up (PA-ruled; owner "go" S487 on guards-as-value-positions): a §51.0.F.2 guard is a §6.15
// value position (SPEC §51.0.F.2 amendment: "a guard is a **value position** (§6.15)"), and §13.7: "A
// **value position** (§6.15 …) SHALL NOT contain an expression whose value arrives only after the program
// waits … a compile error, **E-VALUE-SERVER-CALL**" — a server call, a client function that reaches one, a
// `?{}` written in the position. The INTERIM guardWaitPass refusal is retired; a server call is not
// reported a second time as the handler-site E-ERROR-002 (§19.9.10's exemption — other faults keep their
// reports, r1 below), and no U1d `ontransition=` split refusal; a guard is a client referrer for
// placement (§12.2 Trigger 5).
describe("s487-analyze-next3 — a guard that waits is §13.7 E-VALUE-SERVER-CALL", () => {
  const P = (body, main = `<p>x</p>`) => `<program>\n${body}\n<main>${main}</main>\n</program>\n`;
  const COL = (done, extra = "") => P(
    `type Column:enum = { Todo, Doing, Done }\nlet <admin:bool=false/>\nlet <log:int=0/>\n<column:Column=.Done single>\n<Todo rule=.Doing/>\n<Doing rule=.Done/>\n${done}\n</>\n` +
    `function reopen() { @column = .Todo; }\nfunction resume() { @column = .Doing; }\n${extra}`,
    `<p id="s">\${@column}</p><p>\${@log}</p><p>\${@admin}</p><button onclick=reopen()>r</button><button onclick=resume()>m</button>`);
  const SRV = `server function isOk(n: int) -> bool { return n > 100; }\n`;
  const CK = `function check(n: int) -> bool { const ok: bool = isOk(n) !{ _ :> false }; return ok; }\n`;
  const one = (src, inMsg) => {
    const e = errs(src);
    expect(e.map((d) => d.code)).toEqual(["E-VALUE-SERVER-CALL"]);
    expect(e[0].message).toContain("guard of the edge `.Done → .Todo` of `column`");
    expect(e[0].message).toContain(inMsg);
    return e;
  };
  test("a server call — handled, unhandled, or inside a larger guard: E-VALUE-SERVER-CALL alone", () => {
    one(COL(`<Done rule=(.Todo given (isOk(1) !{ _ :> false }))/>`, SRV), "calls the server function `isOk()`");
    one(COL(`<Done rule=(.Todo given (isOk(1)))/>`, SRV), "calls the server function `isOk()`");   // no handler-site E-ERROR-002
    one(COL(`<Done rule=(.Todo given (isOk(1) !{ _ :> false } && @admin))/>`, SRV), "a value position cannot wait for the server (§13.7)");
  });
  test("a client function that reaches a server call, at any depth: the chain named", () => {
    one(COL(`<Done rule=(.Todo given (check(1)))/>`, SRV + CK), "(`check() → isOk()`)");
    one(COL(`<Done rule=(.Todo given (c2(1)))/>`, SRV + CK + `function c2(n: int) -> bool { return check(n); }`), "(`c2() → check() → isOk()`)");
  });
  test("one report per waiting guard", () => {
    const e = errs(COL(`<Done rule=(.Todo given (check(1)) | .Doing given (check(2)))/>`, SRV + CK));
    expect(e.map((d) => d.code)).toEqual(["E-VALUE-SERVER-CALL", "E-VALUE-SERVER-CALL"]);
  });
  test("a `?{}` in a guard: the value-position report, not the handler `?{}` split refusal", () => {
    const e = errs(COL(`<Done rule=(.Todo given (?{\`SELECT 1 AS n\`}.get() !{ _ :> not } is given))/>`));
    expect(e.some((d) => d.code === "E-VALUE-SERVER-CALL" && d.message.includes("runs a `?{}` query"))).toBe(true);
    expect(e.some((d) => d.message.includes("`ontransition=` handler"))).toBe(false);
  });
  test("a guard calling a helper a server function also calls: the helper stays client-placed, the guard compiles", () => {
    const r = run(COL(`<Done rule=(.Todo given (pure(1)))/>`, `function pure(n: int) -> bool { return n > 0; }\nserver function sv(n: int) -> bool { return pure(n); }\nfunction use() { const b: bool = sv(2) !{ _ :> false }; @log = b ? 1 : 2; }`));
    expect(r.diags.filter((d) => d.severity === "Error")).toEqual([]);
    const pure = r.typed.tables.fns.find((f) => f.name === "pure");
    expect(r.typed.tables.server.inherited.includes(pure.sym.id)).toBe(false);
  });
  test("a guard that only reads still compiles clean", () => {
    expect(codes(COL(`<Done rule=(.Todo given (@admin && pure(1)))/>`, `function pure(n: int) -> bool { return n > 0; }`))).toEqual([]);
  });
});

// #2289 review MED-1 (r1): every §6.15 value position is a body of no function, so a `transaction { }`
// inside it (in a block-bodied callback) is E-ERROR-001 — §19.10.4: "`transaction { }` SHALL be valid only
// inside `!` functions". A guard left the action positions (whose walk refused it) when it joined the
// value positions; txRulesPass now walks every value position — the guard, and the interpolation and
// `if=` twins that were accepted before #2289.
describe("s487-analyze-next3 r1 — a `transaction` block in a value position is E-ERROR-001", () => {
  const LAM = `[1, 2].some(x => { transaction { const q = 1; } return true; })`;
  const COL = (done) => `<program>\ntype Column:enum = { Todo, Doing, Done }\nlet <log:int=0/>\n<column:Column=.Done single>\n<Todo rule=.Doing/>\n<Doing rule=.Done/>\n${done}\n</>\nfunction reopen() { @column = .Todo; }\n<main><p id="s">\${@column}</p><button onclick=reopen()>r</button></main>\n</program>\n`;
  const P = (main) => `<program>\nlet <n:int=0/>\n<main>${main}</main>\n</program>\n`;
  const tx1 = (src, where) => {
    const e = errs(src);
    expect(e.map((d) => d.code)).toEqual(["E-ERROR-001"]);
    expect(e[0].message).toContain(where);
    expect(e[0].message).toContain("a value position (§6.15)");
  };
  test("in a guard (a no-op block, and one holding a `return`)", () => {
    tx1(COL(`<Done rule=(.Todo given (${LAM}))/>`), "guard of the edge `.Done → .Todo` of `column`");
    tx1(COL(`<Done rule=(.Todo given ([1, 2].some(x => { transaction { return true; } return false; })))/>`), "guard of the edge");
  });
  test("in an interpolation and an `if=` condition", () => {
    tx1(P(`<p>\${${LAM}}</p>`), "the interpolation");
    tx1(P(`<p if=(${LAM})>a</p>`), "the `if=` condition on `<p>`");
  });
  test("an event handler keeps its own report; a guard that only reads still compiles", () => {
    const e = errs(P(`<button onclick=\${ @n = ${LAM} ? 1 : 2; }>b</button>`));
    expect(e.map((d) => d.code)).toEqual(["E-ERROR-001"]);
    expect(e[0].message).toContain("in an event handler or `<effect>` body");
    expect(codes(COL(`<Done rule=(.Todo given ([1, 2].some(x => { const q = x; return q > 1; })))/>`))).toEqual([]);
  });
});

// #2289 review LOW-1 (r1): §19.9.10's exemption is exactly "A server call in a value position … not reported
// a second time as E-ERROR-002". In a guard only the handler-site E-ERROR-002 of an unhandled call of a
// server function not declared `!` is dropped; every other fault keeps its report, as in every other value
// position — a `!` callee's own unhandled E-ERROR-002, an unhandled `?{}`'s E-ERROR-002, and E-ERROR-016.
describe("s487-analyze-next3 r1 — a waiting guard drops only the server call's second report", () => {
  const COL = (done, extra) => `<program db="./app.db">\n<schema>\n?{\`CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)\`}\n</>\ntype Column:enum = { Todo, Doing, Done }\nlet <log:int=0/>\n<column:Column=.Done single>\n<Todo rule=.Doing/>\n<Doing rule=.Done/>\n${done}\n</>\nfunction reopen() { @column = .Todo; }\n${extra}\n<main><p id="s">\${@column}</p><button onclick=reopen()>r</button></main>\n</program>\n`;
  const SRV = `server function isOk(n: int) -> bool { return n > 100; }\n`;
  const sorted = (src) => codes(src).sort();
  test("a server function not declared `!`, unhandled: E-VALUE-SERVER-CALL alone (the dropped second report)", () => {
    expect(sorted(COL(`<Done rule=(.Todo given (isOk(1)))/>`, SRV))).toEqual(["E-VALUE-SERVER-CALL"]);
    expect(sorted(COL(`<Done rule=(.Todo given (isOk(1) && isOk(2)))/>`, SRV))).toEqual(["E-VALUE-SERVER-CALL", "E-VALUE-SERVER-CALL"]);
  });
  test("another report at the same call's start stays (only E-ERROR-002 is ever dropped)", () => {
    const NUM = `server function num(n: int) -> int { return n; }\n`;
    expect(sorted(COL(`<Done rule=(.Todo given (num(1)))/>`, NUM))).toEqual(["E-COND-NOT-BOOLEAN", "E-VALUE-SERVER-CALL"]);
    expect(sorted(COL(`<Done rule=(.Todo given (isOk(1) == 3))/>`, SRV))).toEqual(["E-EQ-001", "E-VALUE-SERVER-CALL"]);
  });
  test("a CLIENT `!` function reaching a server call, unhandled: its own E-ERROR-002 stays (d01)", () => {
    const CK = `type E:enum = { Bad }\nfunction check2(n: int)! E { const ok: bool = isOk(n) !{ _ :> false }; if (n > 5) { fail E.Bad; } return ok; }\n`;
    expect(sorted(COL(`<Done rule=(.Todo given (check2(1)))/>`, SRV + CK))).toEqual(["E-ERROR-002", "E-VALUE-SERVER-CALL"]);
    // beside a dropped server call in the same guard, it still stands (the drop is by call, not by guard)
    const e = errs(COL(`<Done rule=(.Todo given (isOk(1) && check2(2)))/>`, SRV + CK));
    expect(e.map((d) => d.code).sort()).toEqual(["E-ERROR-002", "E-VALUE-SERVER-CALL", "E-VALUE-SERVER-CALL"]);
    expect(e.find((d) => d.code === "E-ERROR-002").message).toContain("'check2'");
  });
  test("a `!` SERVER function, unhandled: its own E-ERROR-002 stays, as in an interpolation", () => {
    const SV = `type E2:enum = { Other }\nserver function sv(n: int)! E2 { if (n > 3) { fail E2.Other; } return true; }\n`;
    expect(sorted(COL(`<Done rule=(.Todo given (sv(1)))/>`, SV))).toEqual(["E-ERROR-002", "E-VALUE-SERVER-CALL"]);
  });
  test("an error enum declaring its own `Transport`: E-ERROR-016 stays, handled or not (d02, d03)", () => {
    const SV = `type E2:enum = { Transport(x: string), Other }\nserver function sv(n: int)! E2 { if (n > 3) { fail E2.Other; } return true; }\n`;
    expect(sorted(COL(`<Done rule=(.Todo given (sv(1)))/>`, SV))).toEqual(["E-ERROR-002", "E-ERROR-016", "E-VALUE-SERVER-CALL"]);
    expect(sorted(COL(`<Done rule=(.Todo given (sv(1) !{ _ :> false }))/>`, SV))).toEqual(["E-ERROR-016", "E-VALUE-SERVER-CALL"]);
  });
  test("an unhandled `?{}`: E-ERROR-002 stays, as in an interpolation (g12 vs v01)", () => {
    expect(sorted(COL(`<Done rule=(.Todo given (?{\`SELECT 1 AS n\`}.get() is given))/>`, ""))).toEqual(["E-ERROR-002", "E-VALUE-SERVER-CALL"]);
    expect(sorted(COL(`<Done rule=.Todo/>`, `<p>\${?{\`SELECT 1 AS n\`}.get() is given}</p>`))).toEqual(["E-ERROR-002", "E-VALUE-SERVER-CALL"]);
  });
  test("the same server call in an event handler keeps its E-ERROR-002 (the drop is guard-only)", () => {
    expect(sorted(COL(`<Done rule=.Todo/>`, SRV + `<button onclick=\${ @log = isOk(1) ? 1 : 2; }>b</button>`))).toEqual(["E-ERROR-002"]);
  });
});

// #2289 review LOW-2 (r1): the `!failable &&` conjunct of the propagate skip (NIT-1) — the skip is only for
// a `?` on a `?{}` chain where the subject is not failable; a real `?{…}.get()?` keeps its propagation
// rules (E-ERROR-003 outside a `!` function, E-ERROR-010 against an incompatible error type).
describe("s487-analyze-next3 r1 — `?{…}.get()?` keeps its propagation rules", () => {
  const prog = (fn, h) => `<program db="./app.db">\n<schema>\n?{\`CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)\`}\n</>\n\${\ntype E:enum = { Bad }\n${fn}\n}\n<button onclick=\${ ${h} }>go</button>\n</program>\n`;
  test("in a function not declared `!`: E-ERROR-003", () => {
    expect(codes(prog(`function f() -> int { const u = ?{\`SELECT id FROM notes\`}.get()?; return 1; }`, `f()`))).toContain("E-ERROR-003");
  });
  test("in `f()! E`: E-ERROR-010", () => {
    expect(codes(prog(`function f()! E { const u = ?{\`SELECT id FROM notes\`}.get()?; return 1; }`, `f() !{ _ :> return }`))).toContain("E-ERROR-010");
  });
});
