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
