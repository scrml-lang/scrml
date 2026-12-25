/**
 * g-impl1-equality-drops-operand-parens-s491 (SPEC §45.4: "`a == b` (primitives) →
 * `a === b` in JavaScript"). `n + 1 == (n > 9 ? 1 : 2)` was emitted as
 * `(n + 1 === n > 9 ? 1 : 2)`, which JavaScript reads as another expression:
 * a silent wrong value. Everything here compiles real programs, runs the emitted
 * code, and compares the values with the same expressions run as plain JavaScript
 * (scrml's `==` on primitives is JavaScript's `===`).
 */
import { describe, test, expect, afterAll } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

import { emitExpr } from "../../src/codegen/emit-expr.ts";
import { run, runServer } from "../../../conformance/adapters/impl1-ts.ts";

afterAll(async () => {
  if (GlobalRegistrator.isRegistered) await GlobalRegistrator.unregister();
});

const toJs = (src) => src.replace(/[=!]=/g, "$&=");

/** Argument lists for (a, b, s, t): two numbers, a string, a boolean. */
const ARGS = [
  [0, 1, "", false],
  [1, 2, "x", true],
  [2, 2, "y", false],
  [10, 3, "x", true],
];
const argText = (args) => args.map((v) => JSON.stringify(v)).join(", ");

const inJs = (exprs) =>
  exprs.map((e) => {
    const f = Function("a", "b", "s", "t", `return ${toJs(e)};`);
    return ARGS.map((args) => f(...args));
  });

const calls = (exprs) => exprs.map((_, i) => `[${ARGS.map((args) => `f${i}(${argText(args)})`).join(", ")}]`);

async function inClient(exprs) {
  const r = await run(
    `<program>
  <out> = []
${exprs.map((e, i) => `  function f${i}(a, b, s, t) { return ${e} }`).join("\n")}
  function go() { @out = [${calls(exprs).join(", ")}] }
<div><button onclick=go()>go</button><p>\${@out.length}</p></div>
</program>
`,
    [{ click: "button" }],
  );
  return r.state.cells.out;
}

async function inServer(exprs) {
  const r = await runServer(
    `<program>
  <out> = []
  server function all(a, b, s, t) {
    return [${exprs.map((e) => `(${e})`).join(", ")}]
  }
  function go() {
${ARGS.map((args, i) => `    let r${i} = all(${argText(args)})`).join("\n")}
    @out = [${ARGS.map((_, i) => `r${i}`).join(", ")}]
  }
<div><button onclick=go()>go</button><p>\${@out.length}</p></div>
</program>
`,
    { serverDb: {}, input: [{ click: "button" }] },
  );
  const rows = r.state.cells.out;
  return exprs.map((_, i) => rows.map((row) => row[i]));
}

/** `[expression, actual, expected]` for each expression whose values differ. */
const wrong = (exprs, actual) => {
  const expected = inJs(exprs);
  expect(actual?.length).toBe(exprs.length);
  return exprs.map((e, i) => [e, actual[i], expected[i]]).filter(([, x, y]) => JSON.stringify(x) !== JSON.stringify(y));
};

// Each loose operand is statically primitive, so the `===` form is what is emitted.
const LOOSE = [
  "(a > 1 ? 1 : 2)",
  '(t ? "x" : "y")',
  "(a - 1 || 2)",
  "(a > 0 && b > 2)",
  "(a + 1 ?? 2)",
  "(a & 1)",
  "(a | 1)",
  "(a ^ 1)",
  "(a > 0 ? 1 : 2 | 4)",
];
const OTHER = [
  "(a = 5)", // not statically primitive: a helper argument
  "(a > 1)",
  "(a == 1)",
  "(a + 1 != 2)",
  "!t",
];
const PARTNERS = ["a + 1", "2", '"x"', "(b > 1)", "typeof s"];
const MATRIX = [];
for (const o of [...LOOSE, ...OTHER]) {
  for (const p of PARTNERS) for (const op of ["==", "!="]) MATRIX.push(`${o} ${op} ${p}`, `${p} ${op} ${o}`);
}
for (const l of LOOSE) for (const r of LOOSE) MATRIX.push(`${l} == ${r}`);

describe("a loose operand of == / != keeps its parentheses", () => {
  test("client functions", async () => {
    expect(wrong(MATRIX, await inClient(MATRIX))).toEqual([]);
  });

  test("server functions", async () => {
    // One function holds every expression, so nothing here may assign its parameter.
    const exprs = MATRIX.filter((e) => !e.includes("a = 5"));
    expect(wrong(exprs, await inServer(exprs))).toEqual([]);
  });

  test("cells, locals and literals in a handler and in markup", async () => {
    const r = await run(
      `<program>
  <n> = 1
  <on> = true
  <out> = ""
  function go() {
    const k = 3
    const viaCell = @n + 1 == (@n > 9 ? 1 : 2)
    const viaLocal = (k & 1) == 1
    const viaLiteral = 2 != (k > 9 ? 1 : 2)
    @out = [viaCell, viaLocal, viaLiteral].join(",")
  }
<div>
  <button onclick=go()>go</button>
  <p id="out">\${@out}</p>
  <p id="text">\${@n + 1 == (@n > 9 ? 1 : 2)}</p>
  <p id="arm">\${(@n & 1) == 1 ? "odd" : "even"}</p>
  <p id="cls" class:hit=((@on ? "a" : "b") == "a")>c</p>
  <p id="shown" if=(@n + 1 == (@n > 9 ? 1 : 2))>s</p>
  <p id="hidden" if=(@n + 1 != (@n > 9 ? 1 : 2))>h</p>
  <ul><each in=[1, 2, 3] as i><li>\${(i & 1) == 1}</li></each></ul>
</div>
</program>
`,
      [{ click: "button" }],
    );
    const text = (sel) => r.body.querySelector(sel)?.textContent;
    expect(text("#out")).toBe("true,true,false");
    expect(text("#text")).toBe("true");
    expect(text("#arm")).toBe("odd");
    expect(r.body.querySelector("#cls").classList.contains("hit")).toBe(true);
    expect(text("#shown")).toBe("s");
    expect(r.body.querySelector("#hidden")).toBeNull();
    expect([...r.body.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["true", "false", "true"]);
  });
});

// Seeded generator: typed so an operand is a number, a string or a boolean; the
// source parentheses are sometimes left out, so the grouping is JavaScript's own.
function generator(seed) {
  let x = seed >>> 0;
  const next = (n) => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return Math.floor((x / 2 ** 32) * n);
  };
  const pick = (list) => list[next(list.length)];
  const wrap = (e) => (next(5) === 0 ? e : `(${e})`);
  const eq = (d) => {
    const type = pick([num, num, str, bool]);
    return `${wrap(type(d))} ${pick(["==", "!="])} ${wrap(type(d))}`;
  };
  const shared = (type, d) =>
    pick([
      () => `${wrap(bool(d))} ? ${wrap(type(d))} : ${wrap(type(d))}`,
      () => `${wrap(type(d))} ${pick(["||", "&&", "??"])} ${wrap(type(d))}`,
    ])();
  const num = (d) =>
    d <= 0
      ? pick(["a", "b", "0", "1", "2", "s.length"])
      : pick([
          () => `${wrap(num(d - 1))} ${pick(["+", "-", "*", "%", "&", "|", "^", "<<", ">>"])} ${wrap(num(d - 1))}`,
          () => shared(num, d - 1),
          () => `-${wrap(num(d - 1))}`,
        ])();
  const str = (d) =>
    d <= 0
      ? pick(["s", '"x"', '"y"', '""'])
      : pick([() => `${wrap(str(d - 1))} + ${wrap(str(d - 1))}`, () => shared(str, d - 1), () => "typeof t"])();
  const bool = (d) =>
    d <= 0
      ? pick(["t", "true", "false", "a > 1", "b <= 2"])
      : pick([
          () => eq(d - 1),
          () => `${wrap(num(d - 1))} ${pick(["<", ">", "<=", ">="])} ${wrap(num(d - 1))}`,
          () => shared(bool, d - 1),
          () => `!${wrap(bool(d - 1))}`,
        ])();
  const valid = (e) => {
    try {
      Function(`return ${toJs(e)};`);
      return !e.includes("--");
    } catch {
      return false; // `a ?? b || c` needs parentheses in JavaScript
    }
  };
  return (count, depth) => {
    const out = [];
    while (out.length < count) {
      const e = eq(depth);
      if (valid(e)) out.push(e);
    }
    return out;
  };
}

describe("seeded differential against plain JavaScript", () => {
  const seed = Number(process.env.S491_EQ_SEED ?? 491);
  const count = Number(process.env.S491_EQ_COUNT ?? 150);

  test("client", async () => {
    const exprs = generator(seed)(count, 3);
    expect(wrong(exprs, await inClient(exprs))).toEqual([]);
  });

  test("server", async () => {
    const exprs = generator(seed + 1)(count, 3);
    expect(wrong(exprs, await inServer(exprs))).toEqual([]);
  });
});

describe("the printed form", () => {
  const lit = (raw) => ({ kind: "lit", litType: "number", raw, value: Number(raw) });
  const id = (name) => ({ kind: "ident", name });
  const bin = (op, left, right) => ({ kind: "binary", op, left, right });
  const nul = { kind: "lit", litType: "null", raw: "null", value: null };
  const emit = (node) => emitExpr(node, { mode: "client" });
  const ternary = { kind: "ternary", condition: id("c"), consequent: lit("1"), alternate: lit("2") };
  const arrow = { kind: "lambda", params: [], body: { kind: "expr", value: lit("1") }, fnStyle: "arrow", isAsync: false };
  const assign = { kind: "assign", op: "=", target: id("x"), value: lit("1") };

  test("an operand that needs no parentheses gets none", () => {
    expect(emit(bin("==", lit("1"), lit("2")))).toBe("(1 === 2)");
    expect(emit(bin("!=", bin("+", id("n"), lit("1")), lit("2")))).toBe("(n + 1 !== 2)");
    expect(emit(bin("==", bin(">", id("n"), lit("1")), bin("<", id("n"), lit("5"))))).toBe("(n > 1 === n < 5)");
    expect(emit(bin("==", bin("==", lit("1"), lit("1")), bin("!=", lit("1"), lit("2"))))).toBe("((1 === 1) === (1 !== 2))");
    expect(emit(bin("==", id("n"), ternary))).toBe("_scrml_structural_eq(n, c ? 1 : 2)");
  });

  // No accepted program reaches this (`is null` is refused, E-SYNTAX-042 / E-EQ-005).
  test("`is` printed as === brackets a loose left operand", () => {
    expect(emit(bin("is", ternary, nul))).toBe("((c ? 1 : 2) === null)");
    expect(emit(bin("is", bin("??", id("n"), lit("1")), nul))).toBe("((n ?? 1) === null)");
    expect(emit(bin("is", arrow, nul))).toBe("((() => 1) === null)");
    expect(emit(bin("is", assign, nul))).toBe("((x = 1) === null)");
    expect(emit(bin("is", id("n"), nul))).toBe("(n === null)");
  });
});
