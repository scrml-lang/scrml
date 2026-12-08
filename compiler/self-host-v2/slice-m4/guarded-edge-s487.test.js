// guarded-edge-s487.test.js — lane s487-guarded-build: §51.0.F.2 guarded `rule=` targets.
//   Rule 1 — "Parentheses are required around a guarded target, even a single one … A bareword
//     `given` attribute on a state-child opener SHALL be E-ENGINE-RULE-GUARD-UNPARENTHESIZED … it
//     is never read as a payload binding."
//   Rule 2 — "Each target carries its own guard. In `rule=(.A given (p) | .B)` only `.A` is guarded."
//   Rule 3 — "A target appears at most once in one `rule=` value. `rule=(.A given (p) | .A given (q))`
//     is E-ENGINE-014 … write one guard, `given (p || q)`."
//   Rule 4 — the guarded wildcard `rule=(* given (e))`: refused by name here (INTERIM; the unguarded
//     `rule=*` is not read either, g-boot-rule-quoted-spelling-s478).
//   Rule 5 — "the guard is evaluated at the moment of the transition attempt … before the assignment
//     is applied and before any transition effect … Only the guard of the edge the write takes is
//     evaluated … A self-write that §51.0.F.1 makes a no-op is not a transition and evaluates no guard."
//   Rule 6 — "The guard is a boolean expression … in the scope of the state-child that owns the edge
//     … it MAY read reactive `@` cells … (a) the from-state's payload through the state-child's own
//     opener bindings … (b) the incoming payload through the target's target-binding."
//   Rule 7 — "A false guard refuses the write … E-ENGINE-001-RT … names the `[label]` when one is
//     written …, else the guard's source text. The cell keeps its prior value, and no effect …
//     happens … At compile time a guarded target IS an edge … A `reset-on=` target reached only
//     through guarded edges is not admitted for E-RESET-ON-ENGINE-REFUSED."
//   Rule 8 — "Positional and named binding, `_` discards and partial named binding follow §18.7 …
//     positional arity mismatch or mixed forms → E-TYPE-021, an unknown field name → E-TYPE-022, any
//     binding on a unit variant → E-ENGINE-PAYLOAD-ON-UNIT-VARIANT. A target-binding on an UNGUARDED
//     target is not in the grammar."

import { describe, test, expect, beforeAll, afterEach } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";
import { loadProgram, click, expectNoPageErrors, takePageErrors, warmLoadProgram } from "../slice-m1/load-program.js";
import { FakeClock } from "../../../conformance/fake-clock.ts";

let mods;
beforeAll(() => { ({ mods } = loadM2()); warmLoadProgram(); }, { timeout: 120000 });
afterEach(() => expectNoPageErrors());

const P = (body, main = `<p>x</p>`) => `<program>\n${body}\n<main>${main}</main>\n</program>\n`;
const run = (src) => frontEnd(mods, [{ path: "app.scrml", src }]);
const errs = (src) => run(src).diags.filter((d) => d.code.startsWith("E-"));
const codes = (src) => errs(src).map((d) => d.code);
const text = (sel) => document.querySelector(sel).textContent;
const clean = (src) => {
  const r = run(src);
  expect(r.diags.filter((d) => d.code.startsWith("E-"))).toEqual([]);
  return r;
};
const progField = (r, name) => {
  const prog = r.core.decls.find((d) => d.sym.id === r.core.program.id);
  return prog.fields.find((f) => f.sym.hint === name);
};
const thrown = (fn) => {
  try { fn(); } catch (e) { return String(e && e.message ? e.message : e); }
  return "";
};

// A column whose `.Done` reopens to `.Todo` only for an admin.
const COL = (done, extra = "", main = "") => P(
  `type Column:enum = { Todo, Doing, Done }\nlet <admin:bool=false/>\nlet <log:int=0/>\n<column:Column=.Done single>\n<Todo rule=.Doing/>\n<Doing rule=.Done/>\n${done}\n</>\n` +
  `function reopen() { @column = .Todo; }\nfunction resume() { @column = .Doing; }\nfunction grant() { @admin = true; }\n${extra}`,
  `<p id="s">\${@column}</p><p id="l">\${@log}</p><p>\${@admin}</p><button id="reopen" onclick=reopen()>r</button><button id="resume" onclick=resume()>m</button><button id="grant" onclick=grant()>g</button>${main}`);

const SHIP = (packed, shipped, extra = "") => P(
  `type Shipment:enum = { Packed, Shipped(carrier: string), Delivered(signedBy: string, at: int) }\n<shipment:Shipment=.Packed single>\n${packed}\n${shipped}\n<Delivered/>\n</>\n` +
  `function ship(c: string) { @shipment = .Shipped(c); }\nfunction sign(w: string) { @shipment = .Delivered(w, 1); }\n${extra}`,
  `<p id="s">\${@shipment is .Packed ? "Packed" : (@shipment is .Shipped ? "Shipped" : "Delivered")}</p>`);

describe("parse — the guarded `rule=` value (§51.0.F.2 grammar)", () => {
  test("a guarded target compiles; the graph's edge set holds it, and graph.guards carries label + source text", () => {
    const r = clean(COL(`<Done rule=(.Todo given (@admin) [adminReopen] | .Doing)/>`));
    const g = progField(r, "column").graph;
    expect(g.edges.find((e) => e.origin === 2).targets.sort()).toEqual([0, 1]);
    expect(g.guards.length).toBe(1);
    expect(g.guards[0]).toMatchObject({ from: 2, to: 0, label: "adminReopen", text: "@admin", binds: [] });
  });
  test("rule 1: a single guarded target is written in parentheses; the bareword spelling is E-ENGINE-RULE-GUARD-UNPARENTHESIZED, alone", () => {
    const e = errs(COL(`<Done rule=.Todo given (@admin)/>`));
    expect(e.map((d) => d.code)).toEqual(["E-ENGINE-RULE-GUARD-UNPARENTHESIZED"]);
    expect(e[0].message).toContain("rule=(.Todo given (@admin))");
  });
  test("rule 1 migration: a bareword payload binding whose local is `given` is refused by the same code", () => {
    expect(codes(SHIP(`<Packed rule=.Shipped/>`, `<Shipped given rule=.Delivered/>`))).toContain("E-ENGINE-RULE-GUARD-UNPARENTHESIZED");
  });
  test("a target binding on an UNGUARDED target is not in the grammar (rule 8) — E-PARSE-EXPECTED, no cascade", () => {
    expect(codes(SHIP(`<Packed rule=(.Shipped(c) | .Delivered)/>`, `<Shipped rule=.Delivered/>`))).toEqual(["E-PARSE-EXPECTED"]);
  });
  test("`given` without its parenthesized expression is E-PARSE-EXPECTED", () => {
    expect(codes(COL(`<Done rule=(.Todo given @admin)/>`))).toEqual(["E-PARSE-EXPECTED"]);
  });
  test("rule 4: the guarded wildcard is refused by name (INTERIM)", () => {
    const e = errs(COL(`<Done rule=(* given (@admin))/>`));
    expect(e.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(e[0].message).toContain("wildcard");
  });
  test("an unguarded parenthesized list keeps its old reading (no guards)", () => {
    const r = clean(COL(`<Done rule=(.Todo | .Doing)/>`));
    expect(progField(r, "column").graph.guards).toEqual([]);
  });
});

describe("analyze — the static rules", () => {
  test("rule 3: a repeated target is E-ENGINE-014, naming the state-child and the merged guard", () => {
    const e = errs(COL(`<Done rule=(.Todo given (@admin) | .Todo given (@log > 1))/>`));
    expect(e.map((d) => d.code)).toEqual(["E-ENGINE-014"]);
    expect(e[0].message).toContain("`<Done>`");
    expect(e[0].message).toContain("given (@admin || @log > 1)");
  });
  test("rule 7: a guarded target IS an edge — a literal write to it inside the from-state's body is no E-ENGINE-INVALID-TRANSITION", () => {
    clean(COL(`<Done rule=(.Todo given (@admin))>\n<button onclick=\${@column = .Todo}>r</button>\n</>`, "", `<*column/>`));
  });
  test("a target not in the rule= is still E-ENGINE-INVALID-TRANSITION inside the body (the guard adds no edge)", () => {
    expect(codes(COL(`<Done rule=(.Todo given (@admin))>\n<button onclick=\${@column = .Doing}>r</button>\n</>`, "", `<*column/>`))).toEqual(["E-ENGINE-INVALID-TRANSITION"]);
  });
  test("rule 6: the guard is a boolean expression — a non-bool, and a bare `T | not` presence test, are E-COND-NOT-BOOLEAN", () => {
    expect(codes(COL(`<Done rule=(.Todo given (@log))/>`))).toEqual(["E-COND-NOT-BOOLEAN"]);
    const e = errs(COL(`<Done rule=(.Todo given (@who))/>`, `let <who:string | not=not/>`, `<p>\${@who ?? ""}</p>`));
    expect(e.map((d) => d.code)).toEqual(["E-COND-NOT-BOOLEAN"]);
    expect(e[0].message).toContain("is given");
    clean(COL(`<Done rule=(.Todo given (@who is given))/>`, `let <who:string | not=not/>`, `<p>\${@who ?? ""}</p>`));
  });
  test("rule 6: the guard is resolved in the state-child's scope — an undeclared name is reported, `event` is not in scope", () => {
    expect(codes(COL(`<Done rule=(.Todo given (@nope))/>`))).toEqual(["E-STATE-UNDECLARED"]);
    expect(codes(COL(`<Done rule=(.Todo given (nope == 1))/>`)).length).toBeGreaterThan(0);
  });
  test("rule 8: a target binding's locals are in scope in THAT target's guard only", () => {
    clean(SHIP(`<Packed rule=(.Shipped(c) given (c != ""))/>`, `<Shipped rule=.Delivered/>`));
    expect(codes(SHIP(`<Packed rule=(.Shipped(c) given (c != "") | .Delivered given (c == ""))/>`, `<Shipped rule=.Delivered/>`)).length).toBeGreaterThan(0);
  });
  test("rule 8: the target binding is typed by its payload field — a type error in the guard is reported", () => {
    expect(codes(SHIP(`<Packed rule=(.Shipped(c) given (c > 1))/>`, `<Shipped rule=.Delivered/>`)).length).toBeGreaterThan(0);
  });
  test("rule 8: positional arity mismatch and mixed forms → E-TYPE-021; an unknown field → E-TYPE-022; a unit variant → E-ENGINE-PAYLOAD-ON-UNIT-VARIANT", () => {
    expect(codes(SHIP(`<Packed rule=.Shipped/>`, `<Shipped rule=(.Delivered(w) given (w != ""))/>`))).toEqual(["E-TYPE-021"]);
    expect(codes(SHIP(`<Packed rule=.Shipped/>`, `<Shipped rule=(.Delivered(w, signedBy: x) given (w != ""))/>`))).toEqual(["E-TYPE-021"]);
    expect(codes(SHIP(`<Packed rule=.Shipped/>`, `<Shipped rule=(.Delivered(nope: w) given (w != ""))/>`))).toEqual(["E-TYPE-022"]);
    expect(codes(SHIP(`<Packed rule=.Shipped/>`, `<Shipped rule=(.Delivered(w, _) given (w != "") | .Packed(x) given (true))/>`))).toEqual(["E-ENGINE-PAYLOAD-ON-UNIT-VARIANT"]);
  });
  test("rule 8: named and partial named binding, and `_` discards, compile (§18.7)", () => {
    const r = clean(SHIP(`<Packed rule=.Shipped/>`, `<Shipped rule=(.Delivered(at: n) given (n > 0) | .Packed)/>`));
    expect(progField(r, "shipment").graph.guards[0].binds.map((b) => [b.from, b.idx])).toEqual([[false, 1]]);
    clean(SHIP(`<Packed rule=.Shipped/>`, `<Shipped rule=(.Delivered(_, n) given (n > 0))/>`));
  });
  test("rule 6 (a): the opener binding is in scope in the state-child's guards (§51.0.B.1), typed by the FROM payload", () => {
    const r = clean(SHIP(`<Packed rule=.Shipped/>`, `<Shipped(carrier) rule=(.Delivered(who, _) given (who != carrier))/>`));
    expect(progField(r, "shipment").graph.guards[0].binds.map((b) => [b.from, b.idx])).toEqual([[true, 0], [false, 0]]);
    expect(codes(SHIP(`<Packed(x) rule=(.Shipped(c) given (c != x))/>`, `<Shipped rule=.Delivered/>`))).toEqual(["E-ENGINE-PAYLOAD-ON-UNIT-VARIANT"]);
  });
  test("§51.0.B.1: the opener's positional arity is E-ENGINE-PAYLOAD-ARITY-MISMATCH; a local named for a reserved attribute is E-ENGINE-PAYLOAD-RESERVED-COLLISION", () => {
    expect(codes(SHIP(`<Packed rule=.Shipped/>`, `<Shipped(a, b) rule=(.Delivered(w, _) given (w != a))/>`))).toEqual(["E-ENGINE-PAYLOAD-ARITY-MISMATCH"]);
    expect(codes(SHIP(`<Packed rule=.Shipped/>`, `<Shipped(rule) rule=(.Delivered(w, _) given (w != rule))/>`))).toEqual(["E-ENGINE-PAYLOAD-RESERVED-COLLISION"]);
  });
  test("INTERIM: an opener binding on a state-child with a body is refused by name (the body does not see it yet)", () => {
    const e = errs(SHIP(`<Packed rule=.Shipped/>`, `<Shipped(carrier) rule=.Delivered>\n<p>x</p>\n</>`));
    expect(e.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(e[0].message).toContain("§51.0.B.1");
  });
  test("rule 7: a reset-on= target reached only through a guarded edge is E-RESET-ON-ENGINE-REFUSED; an unguarded edge admits it", () => {
    const RS = (done) => P(`type Column:enum = { Todo, Done }\nlet <admin:bool=false/>\nlet <q:int=0/>\n<column:Column=.Todo single reset-on=[@q]>\n<Todo rule=.Done/>\n${done}\n</>\nfunction bump() { @q = @q + 1; }\nfunction fin() { @column = .Done; }`,
      `<p>\${@column}</p><p>\${@q}</p><p>\${@admin}</p><button onclick=bump()>b</button><button onclick=fin()>f</button>`);
    const e = errs(RS(`<Done rule=(.Todo given (@admin))/>`));
    expect(e.map((d) => d.code)).toEqual(["E-RESET-ON-ENGINE-REFUSED"]);
    expect(e[0].message).toContain("GUARDED");
    clean(RS(`<Done rule=.Todo/>`));
  });
});

describe("runtime — the guard at the transition attempt", () => {
  test("rule 7: false refuses with E-ENGINE-001-RT naming the [label]; the cell keeps its value; true admits", async () => {
    const r = clean(COL(`<Done rule=(.Todo given (@admin) [adminReopen])/>`));
    const { program } = await loadProgram(r.core, "ge-label", ["reopen", "grant"]);
    const m = thrown(() => program.reopen());
    expect(m).toContain("E-ENGINE-001-RT");
    expect(m).toContain("adminReopen");
    expect(m).not.toContain("E-ENGINE-INVALID-TRANSITION");
    expect(text("#s")).toBe("Done");
    program.grant();
    expect(thrown(() => program.reopen())).toBe("");
    expect(text("#s")).toBe("Todo");
  }, { timeout: 60000 });
  test("rule 7: with no label the message names the guard's source text", async () => {
    const r = clean(COL(`<Done rule=(.Todo given (@admin && @log == 0))/>`));
    const { program } = await loadProgram(r.core, "ge-text", ["reopen"]);
    expect(thrown(() => program.reopen())).toContain("given (@admin && @log == 0)");
    expect(text("#s")).toBe("Done");
  }, { timeout: 60000 });
  test("rule 2: only the guarded target is guarded — the unguarded one is admitted with the guard false", async () => {
    const r = clean(COL(`<Done rule=(.Todo given (@admin) | .Doing)/>`));
    const { program } = await loadProgram(r.core, "ge-multi", ["reopen", "resume"]);
    expect(thrown(() => program.reopen())).toContain("E-ENGINE-001-RT");
    expect(thrown(() => program.resume())).toBe("");
    expect(text("#s")).toBe("Doing");
  }, { timeout: 60000 });
  test("a target that is not an edge stays E-ENGINE-INVALID-TRANSITION (not the guard's code)", async () => {
    const r = clean(COL(`<Done rule=(.Todo given (@admin))/>`));
    const { program } = await loadProgram(r.core, "ge-nonedge", ["resume"]);
    expect(thrown(() => program.resume())).toContain("E-ENGINE-INVALID-TRANSITION");
  }, { timeout: 60000 });
  test("rule 5 / 7: the guard runs before every hook — a refused move fires no <onTransition>; an admitted one fires it once", async () => {
    const r = clean(COL(`<Done rule=(.Todo given (@admin))>\n<onTransition to=.Todo>\${ @log = @log + 1 }</>\n</>`));
    const { program } = await loadProgram(r.core, "ge-hooks", ["reopen", "grant"]);
    expect(thrown(() => program.reopen())).toContain("E-ENGINE-001-RT");
    await Promise.resolve();
    await new Promise((res) => setTimeout(res, 0));
    expect(text("#l")).toBe("0");
    program.grant();
    program.reopen();
    await new Promise((res) => setTimeout(res, 0));
    expect(text("#s")).toBe("Todo");
    expect(text("#l")).toBe("1");
  }, { timeout: 60000 });
  test("rule 5: a §51.0.F.1 self-write is a no-op and evaluates no guard (a false guard on a self-edge does not refuse it)", async () => {
    const r = clean(COL(`<Done rule=(.Todo given (@admin) | .Done given (@admin))/>`, `function again() { @column = .Done; }`));
    const { program } = await loadProgram(r.core, "ge-self", ["again"]);
    expect(thrown(() => program.again())).toBe("");
    expect(text("#s")).toBe("Done");
  }, { timeout: 60000 });
  test("rule 8: the target binding reads the INCOMING payload", async () => {
    const r = clean(SHIP(`<Packed rule=(.Shipped(c) given (c != "") [needsCarrier])/>`, `<Shipped rule=.Delivered/>`));
    const { program } = await loadProgram(r.core, "ge-target", ["ship"]);
    expect(thrown(() => program.ship(""))).toContain("needsCarrier");
    expect(text("#s")).toBe("Packed");
    expect(thrown(() => program.ship("ups"))).toBe("");
    expect(text("#s")).toContain("Shipped");
  }, { timeout: 60000 });
  test("rule 6 (a): the opener binding reads the FROM payload — the value the cell holds at the attempt", async () => {
    const r = clean(SHIP(`<Packed rule=.Shipped/>`, `<Shipped(carrier) rule=(.Delivered(who, _) given (who != carrier) [notSelfSigned])/>`));
    const { program } = await loadProgram(r.core, "ge-from", ["ship", "sign"]);
    program.ship("ups");
    expect(thrown(() => program.sign("ups"))).toContain("notSelfSigned");
    expect(text("#s")).toContain("Shipped");
    expect(thrown(() => program.sign("ann"))).toBe("");
    expect(text("#s")).toContain("Delivered");
  }, { timeout: 60000 });
  test("rule 5: an <onTimeout> fire takes the guarded edge too — refused (reported, never thrown into the timer) and the state stays", async () => {
    const r = clean(COL(`<Done rule=(.Todo given (@admin) [adminReopen])>\n<onTimeout after=1s to=.Todo/>\n</>`));
    // a refused fire is reported (runtime reportLater → `reportError`, which happy-dom lacks): record it
    const reported = [];
    const hadReport = Object.prototype.hasOwnProperty.call(globalThis, "reportError");
    const prevReport = globalThis.reportError;
    globalThis.reportError = (e) => { reported.push(e); };
    const clock = new FakeClock();
    clock.install();
    try {
      await loadProgram(r.core, "ge-timer", []);
      await clock.advance(1000);
      const pe = takePageErrors().concat(reported).map((e) => String(e && e.message ? e.message : e));
      expect(pe.join(" ")).toContain("E-ENGINE-001-RT");
      expect(pe.join(" ")).toContain("adminReopen");
      expect(text("#s")).toBe("Done");
    } finally {
      clock.restore();
      if (hadReport) globalThis.reportError = prevReport;
      else delete globalThis.reportError;
    }
  }, { timeout: 60000 });
  test("rule 5: a debounced engine judges the guard at the commit, against the state then", async () => {
    const src = P(`type Column:enum = { Todo, Done }\nlet <admin:bool=false/>\n<column:Column=.Done single debounced=1s>\n<Todo rule=.Done/>\n<Done rule=(.Todo given (@admin))/>\n</>\nfunction reopen() { @column = .Todo; }\nfunction close() { @column = .Done; }\nfunction grant() { @admin = true; }\nfunction revoke() { @admin = false; }`,
      `<p id="s">\${@column}</p><p>\${@admin}</p><button id="reopen" onclick=reopen()>r</button><button id="close" onclick=close()>c</button><button id="grant" onclick=grant()>g</button><button id="revoke" onclick=revoke()>v</button>`);
    const r = clean(src);
    const reported = [];
    const hadReport = Object.prototype.hasOwnProperty.call(globalThis, "reportError");
    const prevReport = globalThis.reportError;
    globalThis.reportError = (e) => { reported.push(e); };
    const clock = new FakeClock();
    clock.install();
    try {
      await loadProgram(r.core, "ge-timed", []);
      click(document.querySelector("#reopen"));   // held; the guard is false NOW but is judged at the commit
      click(document.querySelector("#grant"));
      await clock.advance(1000);
      expect(reported.map((e) => String(e && e.message ? e.message : e))).toEqual([]);
      expect(text("#s")).toBe("Todo");
      // and a commit whose guard is false then is refused (reported from the timer), the cell kept
      click(document.querySelector("#close"));
      await clock.advance(1000);
      expect(text("#s")).toBe("Done");
      click(document.querySelector("#revoke"));
      click(document.querySelector("#reopen"));
      await clock.advance(1000);
      expect(reported.map((e) => String(e && e.message ? e.message : e)).join(" ")).toContain("E-ENGINE-001-RT");
      expect(text("#s")).toBe("Done");
    } finally {
      clock.restore();
      if (hadReport) globalThis.reportError = prevReport;
      else delete globalThis.reportError;
    }
  }, { timeout: 60000 });
  test("a component's child-field graph: each instance's guard reads its own field", async () => {
    const src = P(`type Phase:enum = { Open, Closed }\n<card title:string>\nlet <locked:bool=false/>\nlet <st:Phase=.Open>\n<Open rule=.Closed/>\n<Closed rule=(.Open given (!locked))/>\n</>\n</>\nrenders <article><p class="st">\${st}</p><button class="close" onclick=\${@card.st = .Closed}>c</button><button class="lock" onclick=\${@card.locked = true}>l</button><button class="open" onclick=\${@card.st = .Open}>o</button></article>`,
      `<card title="One"/><card title="Two"/>`);
    const r = clean(src);
    await loadProgram(r.core, "ge-comp", []);
    const st = () => [...document.querySelectorAll(".st")].map((x) => x.textContent);
    const all = (c) => [...document.querySelectorAll(c)];
    click(all(".close")[0]);
    click(all(".close")[1]);
    click(all(".lock")[0]);
    expect(st()).toEqual(["Closed", "Closed"]);
    let caught = "";
    try { all(".open")[0].dispatchEvent(new window.MouseEvent("click", { bubbles: true })); } catch (x) { caught = String(x && x.message ? x.message : x); }
    const pe = takePageErrors().map((x) => String(x && x.message ? x.message : x));
    expect(pe.concat([caught]).join(" ")).toContain("E-ENGINE-001-RT");
    click(all(".open")[1]);
    expect(st()).toEqual(["Closed", "Open"]);
  }, { timeout: 60000 });
});

// s487 r1 (#2281 review) — the fix round: the fences (pa-ruled:S487-guarded-edge-r1) and the tests the
// reviewer's surviving mutants showed missing (R1, R2, A4, A5, A6).
// r2 (#2281 r1 review MED-1 + LOW-1): the guard is a §6.15 value position judged by the shared machinery
// (guardPositions → effectPass / valueLetDiags / hostJudged): an unprovable call is E-VALUE-WRITE-UNPROVEN.
describe("r1/r2 — a guard may read anything and write nothing (HIGH-1): a found write is E-VALUE-WRITES-STATE, an unprovable one E-VALUE-WRITE-UNPROVEN (§6.15)", () => {
  const unproven = (src) => errs(src).filter((d) => d.code === "E-VALUE-WRITE-UNPROVEN");
  const writes = (src) => errs(src).filter((d) => d.code === "E-VALUE-WRITES-STATE");
  test("a guard that calls a function writing ANOTHER cell is E-VALUE-WRITES-STATE, naming the guard, the edge and the write", () => {
    const e = errs(COL(`<Done rule=(.Todo given (bump()))/>`, `function bump() -> bool { @log = @log + 1; return true; }`));
    expect(e.map((d) => d.code)).toEqual(["E-VALUE-WRITES-STATE"]);
    expect(e[0].message).toContain("given (bump())");
    expect(e[0].message).toContain(".Done → .Todo");
    expect(e[0].message).toContain("@log");
    expect(e[0].message).toContain("write none");
  });
  test("a guard that writes the engine it guards (the rule= bypass / recursion shapes) is refused at compile time", () => {
    // the reviewer's I3: the guard moves the engine to .Doing, from which .Todo is not an edge
    const i3 = P(`type C:enum = { Todo, Doing, Done }\n<column:C=.Done single>\n<Todo rule=.Doing/>\n<Doing rule=.Done/>\n<Done rule=(.Todo given (sneak()) | .Doing)/>\n</>\nfunction sneak() -> bool { @column = .Doing; return true; }\nfunction reopen() { @column = .Todo; }`, `<p id="s">\${@column}</p>`);
    const e = errs(i3);
    expect(e.map((d) => d.code)).toEqual(["E-VALUE-WRITES-STATE"]);
    expect(e[0].message).toContain("@column");
    // the reviewer's I2: a guard re-entering its own edge (a stack overflow at run time)
    const i2 = writes(COL(`<Done rule=(.Todo given (loop()))/>`, `function loop() -> bool { @column = .Todo; return true; }`));
    expect(i2.length).toBe(1);
    expect(i2[0].message).toContain("loop()");
  });
  test("a write inside the guard expression itself is refused (beside the assignment-position report)", () => {
    const e = writes(COL(`<Done rule=(.Todo given ((@log = 1) == 1))/>`));
    expect(e.length).toBe(1);
    expect(e[0].message).toContain("writes `@log`");
  });
  test("a call through a name that is not a declared function cannot be proven write-free — E-VALUE-WRITE-UNPROVEN", () => {
    const src = SHIP(`<Packed rule=.Shipped/>`, `<Shipped(carrier) rule=(.Delivered(who, _) given (carrier(who)))/>`);
    const e = unproven(src);
    expect(e.length).toBe(1);
    expect(e[0].message).toContain("given (carrier(who))");
    expect(e[0].message).toContain(".Shipped → .Delivered");
    expect(writes(src)).toEqual([]);
    expect(errs(src).some((d) => d.message.includes("INTERIM — the proof is not built"))).toBe(false);
  });
  test("a call of a function whose own summary reaches an unresolvable call (no nameable write) is E-VALUE-WRITE-UNPROVEN, as an interpolation's is (r1 review LOW-1, probe V5/V6)", () => {
    const fns = `function isPos(x: int) -> bool { return x > 0; }\nfunction apply(n: int) -> bool { const f = isPos; return f(n); }`;
    const e = errs(COL(`<Done rule=(.Todo given (apply(1)))/>`, fns));
    expect(e.map((d) => d.code)).toEqual(["E-VALUE-WRITE-UNPROVEN"]);
    expect(e[0].message).toContain("given (apply(1))");
    expect(e[0].message).toContain("`apply()`");
    expect(e[0].message).toContain("cannot prove it writes no reactive cell");
    // the control: the same call in an interpolation draws the same code
    expect(codes(COL(`<Done rule=.Todo/>`, fns, `<p>\${apply(@log)}</p>`))).toEqual(["E-VALUE-WRITE-UNPROVEN"]);
  });
  test("a guard calling a function that writes a file-scope `let` is E-VALUE-WRITES-STATE (§6.15 A1: a reactive cell or a file-scope `let`)", () => {
    const e = errs(COL(`<Done rule=(.Todo given (bump()))/>`, `let hits = 0;\nfunction bump() -> bool { hits = hits + 1; return true; }`));
    expect(e.map((d) => d.code)).toEqual(["E-VALUE-WRITES-STATE"]);
    expect(e[0].message).toContain("given (bump())");
    expect(e[0].message).toContain("writes `hits`, a file-scope `let`");
    clean(COL(`<Done rule=(.Todo given (peek()))/>`, `let hits = 0;\nfunction peek() -> bool { return hits > 0; }`));
  });
  test("reads stay free: a guard reading cells, a derived cell and calling a pure function compiles", () => {
    clean(COL(`<Done rule=(.Todo given (ok(@log) && @admin && @big))/>`, `function ok(n: int) -> bool { return n < 3; }\n<big:bool=(@log > 2)/>`, `<p>\${@big}</p>`));
  });
});

describe("r1 — a guarded edge on a channel-synced cell (MED-1, INTERIM refusal)", () => {
  const CH = (idle) => `<program>\ntype Phase:enum = { Idle, Loading, Done }\nlet <ok:bool=false/>\n<channel name="c">\n<phase:Phase=.Idle single>\n${idle}\n<Loading rule=.Done></>\n<Done></>\n</>\n</channel>\n<p>\${@ok}</p>\n<button onclick={ @phase = .Loading; }>go</button>\n</program>\n`;
  test("refused by name at the guarded edge — receivers and the relay would judge the synced move without the guard", () => {
    const e = errs(CH(`<Idle rule=(.Loading given (@ok) [needOk])></>`));
    expect(e.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(e[0].message).toContain("<channel>");
    expect(e[0].message).toContain(".Idle → .Loading");
  });
  test("the same channel engine without a guard compiles", () => {
    clean(CH(`<Idle rule=.Loading></>`));
  });
});

describe("r1 — the reviewer's surviving mutants (LOW-1)", () => {
  test("R1: a guard is keyed by (from, to) — the A→B guard does not guard C→B", async () => {
    // .Done → .Todo is guarded; .Doing → .Todo is not (the reviewer's probe H)
    const src = P(`type Column:enum = { Todo, Doing, Done }\nlet <admin:bool=false/>\n<column:Column=.Done single>\n<Todo rule=.Doing/>\n<Doing rule=(.Done | .Todo)/>\n<Done rule=(.Todo given (@admin) | .Doing)/>\n</>\nfunction reopen() { @column = .Todo; }\nfunction resume() { @column = .Doing; }`,
      `<p id="s">\${@column}</p><p>\${@admin}</p>`);
    const r = clean(src);
    const { program } = await loadProgram(r.core, "ge-r1", ["reopen", "resume"]);
    expect(thrown(() => program.reopen())).toContain("E-ENGINE-001-RT");
    expect(text("#s")).toBe("Done");
    expect(thrown(() => program.resume())).toBe("");
    expect(thrown(() => program.reopen())).toBe("");     // from .Doing, unguarded, with the guard false
    expect(text("#s")).toBe("Todo");
  }, { timeout: 60000 });
  test("R2: a payload-changing self-write takes the guarded self-edge — its guard runs (the reviewer's probe T)", async () => {
    const src = P(`type S:enum = { Idle, Busy(n: int) }\n<s:S=.Idle single>\n<Idle rule=.Busy/>\n<Busy rule=(.Busy(n) given (n < 5) | .Idle)/>\n</>\nfunction go(k: int) { @s = .Busy(k); }`,
      `<p id="s">\${@s is .Busy ? "Busy" : "Idle"}</p>`);
    const r = clean(src);
    const { program } = await loadProgram(r.core, "ge-r2", ["go"]);
    expect(thrown(() => program.go(1))).toBe("");
    expect(thrown(() => program.go(9))).toContain("E-ENGINE-001-RT");
    expect(thrown(() => program.go(3))).toBe("");
    expect(thrown(() => program.go(3))).toBe("");          // unchanged payload: a no-op, no guard
  }, { timeout: 60000 });
  // s487-analyze-next3: a guard is a §6.15 value position, so a guard that waits is §13.7's
  // E-VALUE-SERVER-CALL (the INTERIM guardWaitPass refusal is retired) — slice-m4/analyze-next3-s487.test.js
  test("A4: a guard that waits through a client function (it calls the server) is E-VALUE-SERVER-CALL, once", () => {
    const e = errs(COL(`<Done rule=(.Todo given (check(1)))/>`, `server function isOk(n: int) -> bool { return n > 100; }\nfunction check(n: int) -> bool { const ok: bool = isOk(n) !{ _ :> false }; return ok; }`));
    expect(e.map((d) => d.code)).toEqual(["E-VALUE-SERVER-CALL"]);
  });
  test("A5: every reserved state-child attribute name is a reserved opener-binding local (E-ENGINE-PAYLOAD-RESERVED-COLLISION)", () => {
    for (const nm of ["rule", "effect", "history", "internal"]) {
      expect(codes(SHIP(`<Packed rule=.Shipped/>`, `<Shipped(${nm}) rule=(.Delivered(w, _) given (w != ${nm}))/>`))).toEqual(["E-ENGINE-PAYLOAD-RESERVED-COLLISION"]);
    }
  });
  test("A6: an opener binding on a state-child with a transition hook and NO body is refused by name too", () => {
    const e = errs(P(`type S:enum = { A, B(n: int) }\nlet <log:int=0/>\n<s:S=.A single>\n<A rule=.B/>\n<B(n) rule=(.A given (n > 0)) effect=\${ @log = 1 }/>\n</>`, `<p>\${@s is .A}</p><p>\${@log}</p>`));
    expect(e.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(e[0].message).toContain("§51.0.B.1");
  });
});

describe("r1 — one report per fault (LOW-2, LOW-3, LOW-4)", () => {
  test("LOW-2: a bareword / named opener binding is refused by name (INTERIM), with no E-SCOPE-001 from the guard that reads it", () => {
    for (const shipped of [`<Shipped carrier rule=(.Delivered(w, _) given (w != carrier))/>`, `<Shipped carrier=c rule=(.Delivered(w, _) given (w != c))/>`]) {
      const e = errs(SHIP(`<Packed rule=.Shipped/>`, shipped));
      expect(e.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
      expect(e[0].message).toContain("parenthesized form `<Shipped(local)>`");
    }
  });
  test("LOW-3: an unparenthesized guard with a [label], or with a `>` inside, is E-ENGINE-RULE-GUARD-UNPARENTHESIZED alone", () => {
    expect(codes(COL(`<Done rule=.Todo given (@admin) [x]/>`))).toEqual(["E-ENGINE-RULE-GUARD-UNPARENTHESIZED"]);
    const e = errs(COL(`<Done rule=.Todo given (@log > 2)/>`));
    expect(e.map((d) => d.code)).toEqual(["E-ENGINE-RULE-GUARD-UNPARENTHESIZED"]);
    expect(e[0].message).toContain("rule=(.Todo given (@log > 2))");
    expect(codes(COL(`<Done rule=.Todo given (@log > 2) [big]/>`))).toEqual(["E-ENGINE-RULE-GUARD-UNPARENTHESIZED"]);
  });
  test("LOW-3: on an opener that is not a state-child, the stray guard is still refused (fail closed), once", () => {
    const e = errs(P(`let <n:int=0/>`, `<p title="t" given (@n > 2)>\${@n}</p>`));
    expect(e.filter((d) => d.code === "E-PARSE-TAG").length).toBe(1);
  });
  test("LOW-4: the same local bound by the opener and by the target binding is refused by name (INTERIM) — rename one", () => {
    const e = errs(SHIP(`<Packed rule=.Shipped/>`, `<Shipped(c) rule=(.Delivered(c, _) given (c != "ups"))/>`));
    expect(e.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
    expect(e[0].message).toContain("Rename one");
    clean(SHIP(`<Packed rule=.Shipped/>`, `<Shipped(c) rule=(.Delivered(w, _) given (w != c))/>`));
  });
});

// s487 r2 (#2281 r1 review MED-1, LOW-2, NIT) — the host shape, the parser's unclosed-guard stops, and
// the cascade after a refused opener binding.
describe("r2 — a guard reaching <host> code is judged as a render expression is (MED-1, §6.15 S483 host judgement)", () => {
  const HOST = (kw) => `<host src="./glue.js">\n  ${kw}clickB() -> bool\n</host>\n`;
  // the reviewer's probe H: the glue clicks #b, whose handler moves the engine inside the guard
  const H = (guard, kw) => `${HOST(kw)}<program>\ntype C:enum = { Todo, Doing, Done }\n<column:C=.Done single>\n<Todo rule=.Doing/>\n<Doing rule=.Done/>\n<Done rule=(.Todo given (${guard}) | .Doing)/>\n</>\nfunction ck() -> bool { return clickB(); }\nfunction reopen() { @column = .Todo; }\n<p id="s">\${@column}</p>\n<button id="b" onclick=\${() => { @column = .Doing; }}>b</button>\n</program>\n`;
  test("H1: through a scrml wrapper — E-VALUE-WRITE-UNPROVEN naming the guard, the edge and the chain", () => {
    const e = errs(H(`ck()`, ``));
    expect(e.map((d) => d.code)).toEqual(["E-VALUE-WRITE-UNPROVEN"]);
    expect(e[0].message).toContain("given (ck())");
    expect(e[0].message).toContain(".Done → .Todo");
    expect(e[0].message).toContain("ck() → clickB()");
    expect(e[0].message).toContain("moves the engine while the guard judges the transition");
  });
  test("H2: a direct host call — E-VALUE-WRITE-UNPROVEN", () => {
    const e = errs(H(`clickB()`, ``));
    expect(e.map((d) => d.code)).toEqual(["E-VALUE-WRITE-UNPROVEN"]);
    expect(e[0].message).toContain("`clickB()`");
  });
  test("H3: a `<host>` binding declared `fn` is admitted on the author's claim (§21.3.3 rule 11), directly and through the wrapper", () => {
    clean(H(`clickB()`, `fn `));
    clean(H(`ck()`, `fn `));
  });
});

describe("r2 — the stray-guard reader stops at markup (r1 review LOW-2: M13, M14, M15)", () => {
  const tagMsgs = (src) => errs(src).map((d) => d.code + " " + d.message.slice(0, 41));
  const plain = ["E-PARSE-TAG unexpected `(` in the tag `<div`", "E-PARSE-TAG unexpected `@` in the tag `<div`"];
  test("an unclosed `given (` stops at a `/>` — a later `)` in text is not its close (M13)", () => {
    expect(tagMsgs(P(`let <n:int=0/>`, `<div given (@n /><p>y)</p>`))).toEqual(plain);
  });
  test("an unclosed `given (` stops at a `</` — a later `)` in text is not its close (M14)", () => {
    expect(tagMsgs(P(`let <n:int=0/>`, `<div given (@n >x</div><p>y)</p>`))).toEqual(plain);
  });
  test("a `(` in a tag is read as a stray guard only right after a bareword `given` (M15)", () => {
    for (const main of [`<div title="t" (@n > 2)>x</div>`, `<div given title="t" (@n > 2)>x</div>`]) {
      const e = errs(P(`let <n:int=0/>`, main));
      expect(e.map((d) => d.code + " " + d.message.slice(0, 41))).toEqual(plain);
      expect(e.some((d) => d.message.includes("guard belongs inside"))).toBe(false);
    }
    // the stray guard right after `given` is one report, naming the fix
    const g = errs(P(`let <n:int=0/>`, `<div title="t" given (@n > 2)>x</div>`));
    expect(g.map((d) => d.code)).toEqual(["E-PARSE-TAG"]);
    expect(g[0].message).toContain("guard belongs inside");
  });
});

describe("r2 — no cascade after a refused opener binding (r1 review NIT L1)", () => {
  test("a guard whose type is unresolved only because it reads the refused binding draws no E-COND-NOT-BOOLEAN", () => {
    const e = errs(SHIP(`<Packed rule=.Shipped/>`, `<Shipped carrier rule=(.Delivered(w, _) given (carrier + 1))/>`));
    expect(e.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED"]);
  });
  test("a guard that resolves to a non-bool beside a refused binding is still E-COND-NOT-BOOLEAN", () => {
    const e = errs(SHIP(`<Packed rule=.Shipped/>`, `<Shipped carrier rule=(.Delivered(w, _) given (w + "x"))/>`));
    expect(e.map((d) => d.code)).toEqual(["E-BOOTSTRAP-UNSUPPORTED", "E-COND-NOT-BOOLEAN"]);
  });
});
