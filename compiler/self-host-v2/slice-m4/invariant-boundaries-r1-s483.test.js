// invariant-boundaries-r1-s483.test.js — s483-invariant-3 fix r1 (#2143 review): the channel boundary and
// the untyped-value boundary of a declaration invariant, SERVED. SPEC §66.13.5 "Boundaries and bindings",
// §38.4.2 receiver check (3) and "The relay's fold".
//
// RULED: ruling:user-voice-scrml.md-S483-struct-invariant-syntax items 2 and 3 (check every write; a value from
// outside the program is input); ruling:user-voice-scrml.md-S483-request-trap-not-error (a server trap is a
// 500, never a `!` error).
//
//   F1 (HIGH, regression) — a channel cell whose type holds an invariant BELOW its top level (a struct field of
//      an invariant type, an enum payload, a tape of such structs) printed its desc at module level naming a
//      per-type check function printed inside createServer: `import program.server.js` threw a ReferenceError.
//      RED ON 1c44d9f36: the import throws ("invariantsOfRange is not defined").
//   F2 (HIGH, fail-open) — the relay dropped the cells' `invs` (server-runtime `channel`), so its fold relayed
//      and held a frame that breaks an invariant, and after compaction served it as `__base`, which a joiner
//      took unchecked. RED ON 1c44d9f36: the forged frames are relayed (`relayed=1, closed=no`), the base holds
//      `lo: 9, hi: 3`, and a joiner's client starts from it.
//   F3 (MED, pre-existing) — a value of no proven type (a SQL row, an untyped local) taking a declared
//      invariant-bearing type: a `-> Range` function's return, a construction member, an annotated local, an
//      argument. RED ON 1c44d9f36: s01 / s02 / s04 answer 200 and run their INSERT with `lo = 9, hi = 3`.
//   L1 (LOW) — a route's 400 names the invariant's owner without the declaration's file:line.
//
// s483 fix r2 (#2143 r1 re-review):
//   N1 (MED, pre-existing) — a tape-literal argument of `.concat` (`e.concat([t])`, `[...rows]`, a ternary
//      element, a struct-literal element with a row member) put an unproven value into a known `Range[]`
//      unchecked, and the result read as proven everywhere after. RED ON 1da625511: those F3 rows answer 200
//      and run their INSERT with `lo = 9, hi = 3`.
//   L1 (LOW) — on a channel WITH a fold, a frame that breaks an invariant took the "a concurrent edit can
//      explain it" path (`__refused`, the forger kept open). The invariant judgement reads the frame alone, so
//      it now runs first and closes 1008 on both branches. RED ON 1da625511: the interleaving forger gets
//      `__refused` and is never closed.

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { mods, artifacts, loadServer, realDb, serve, post, pathOf } from "./server-artifact-harness.js";
import { frontEnd } from "./harness.js";
import { withSeen } from "./channel-seen-harness.js";
import * as rt from "../slice-m1/runtime/runtime.js";

let pageEnv = false;
beforeAll(async () => {
  if (GlobalRegistrator.isRegistered) {
    pageEnv = true;
    await GlobalRegistrator.unregister();
  }
  mods();
}, { timeout: 300000 });
afterAll(() => { if (pageEnv) GlobalRegistrator.register(); });

const LOG_HOOK = Symbol.for("scrml.test.channelLog");
const tick = (ms = 120) => new Promise((r) => setTimeout(r, ms));
async function until(pred, ms = 3000) {
  for (let t = 0; t < ms / 20; t++) { if (pred()) return true; await tick(20); }
  return pred();
}
const frame = (key, op, val) => JSON.stringify({ __type: "__sync", __key: key, __op: op, __val: val });

function compile(src) {
  const r = frontEnd(mods(), [{ path: "app.scrml", src }], "app.scrml");
  expect(r.diags.filter((d) => d.severity === "Error")).toEqual([]);
  const { client, server } = artifacts(r.core);
  expect(client.refused).toEqual([]);
  expect(server.refused).toEqual([]);
  return { r, client, server };
}

async function world(src, host = {}) {
  const { r, client, server } = compile(src);
  const logs = [];
  const mod = await loadServer(server.js, r.core);
  const srv = mod.createServer({ root: "/tmp", log: (s) => logs.push(s), ...host });
  const bun = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (req, s) => srv.fetch(req, s), websocket: srv.websocket });
  const base = `127.0.0.1:${bun.port}`;
  const raws = [];
  const raw = (name = "c") => new Promise((resolve, reject) => {
    const ws = withSeen(new WebSocket(`ws://${base}/_scrml_ws/${name}`));
    const got = [];
    const replays = [];
    const refusals = [];
    let closed = null;
    ws.onmessage = (ev) => {
      const v = JSON.parse(String(ev.data));
      if (v.__type === "__replay") replays.push(v);
      else if (v.__type === "__refused") refusals.push(v);
      else got.push(v);
    };
    ws.onclose = (ev) => { closed = { code: ev.code, reason: ev.reason }; };
    ws.onopen = () => { const R = { ws, got, replays, refusals, closed: () => closed }; raws.push(R); resolve(R); };
    ws.onerror = () => reject(new Error("refused"));
  });
  return {
    client, server, logs, raw,
    done: () => {
      for (const R of raws) { try { R.ws.close(); } catch { /* closed */ } }
      bun.stop(true);
    },
  };
}

// every cell type the review's F1 named: a direct clause (Range, Range[]), and one BELOW the top level — an
// enum payload (Sh), a struct field (Holder), a tape of such structs (Holder[]); and a clause calling a pure `fn`
const DEEP = `<program>
\${
    type Range:struct = { lo: int, hi: int } invariant (lo <= hi) [rng]
    type Sh:enum = { Box(r: Range), Nil }
    type Holder:struct = { r: Range, tag: string }
    fn small(n: int) -> bool { return n < 100; }
    type Lim:struct = { n: int } invariant (small(n)) [lim]
}
<channel name="c">
  <rs:Range[free, append, prepend, pop, shift, replace]=[]/>
  let <r:Range=({ lo: 1, hi: 2 })/>
  let <sh:Sh=.Nil/>
  let <h:Holder=({ r: { lo: 1, hi: 2 }, tag: "x" })/>
  <hs:Holder[free, append, replace]=[]/>
  let <lim:Lim=({ n: 1 })/>
</channel>
<p>\${@rs.length} \${@r.lo} \${@h.tag} \${@hs.length} \${@lim.n}</p>
</program>
`;
// the same cells with every initializer a literal value — a channel with a FOLD (print.scrml chFoldWhy: @lim's
// construction calls a `fn`, so it is no literal value and DEEP has no fold)
const FOLD = DEEP.replace("  let <lim:Lim=({ n: 1 })/>\n", "").replace(" \${@lim.n}", "");
const good = { lo: 1, hi: 2 };
const bad = { lo: 9, hi: 3 };
const GOOD = [
  ["rs", "append", good], ["rs", "prepend", good], ["rs", "replace", [good, good]], ["r", "replace", good],
  ["sh", "replace", { variant: "Box", data: { r: good } }], ["h", "replace", { r: good, tag: "y" }],
  ["hs", "append", { r: good, tag: "y" }], ["hs", "replace", [{ r: good, tag: "y" }]], ["lim", "replace", { n: 5 }],
];
const BAD = [
  ["rs", "append", bad], ["rs", "prepend", bad], ["rs", "replace", [good, bad]], ["r", "replace", bad],
  ["sh", "replace", { variant: "Box", data: { r: bad } }], ["h", "replace", { r: bad, tag: "y" }],
  ["hs", "append", { r: bad, tag: "y" }], ["hs", "replace", [{ r: good, tag: "a" }, { r: bad, tag: "b" }]], ["lim", "replace", { n: 500 }],
];

// no value anywhere in a fold base / replay breaks lo <= hi or n < 100
function holdsBad(v) {
  if (v === null || typeof v !== "object") return false;
  if (Array.isArray(v)) return v.some(holdsBad);
  if (typeof v.lo === "number" && typeof v.hi === "number" && v.lo > v.hi) return true;
  if (Object.keys(v).length === 1 && typeof v.n === "number" && v.n >= 100) return true;
  return Object.values(v).some(holdsBad);
}

describe("F1 — a channel cell with an invariant below its top level: the server artifact loads and relays", () => {
  test("the check functions the channel desc names are printed at MODULE level, beside the desc", () => {
    const { server } = compile(DEEP);
    const js = server.js;
    const cs = js.indexOf("export function createServer(");
    expect(cs).toBeGreaterThan(0);
    for (const f of ["invariantsOfRange", "small"]) {
      const at = js.indexOf(`function ${f}(`);
      expect(at).toBeGreaterThan(0);
      expect(at).toBeLessThan(cs);                        // module level, not inside createServer
      expect(js.split(`function ${f}(`).length - 1).toBe(1);
    }
    expect(js).toContain(`invs: [[["r"], invariantsOfRange, [], "Range", "deep"]]`);
  });

  test("imported, started and served: every good frame of every cell type is relayed", async () => {
    const w = await world(DEEP);
    try {
      const obs = await w.raw();
      const A = await w.raw();
      for (const [k, op, v] of GOOD) A.ws.send(frame(k, op, v));
      expect(await until(() => obs.got.length === GOOD.length)).toBe(true);
      expect(A.closed()).toBe(null);
      expect(obs.got.map((f) => f.__key)).toEqual(GOOD.map((g) => g[0]));
    } finally { w.done(); }
  });
});

describe("F2 — the relay judges every frame by the cell type's invariants (§38.4.2 receiver check (3))", () => {
  for (const [k, op, v] of BAD) {
    test(`a forged \`${op}\` of @${k} that breaks an invariant is relayed to no one, never folded, and its sender is closed 1008`, async () => {
      const w = await world(DEEP);
      try {
        const obs = await w.raw();
        const evil = await w.raw();
        evil.ws.send(frame(k, op, v));
        expect(await until(() => evil.closed() !== null)).toBe(true);
        expect(evil.closed().code).toBe(1008);
        expect(evil.closed().reason).toContain("breaks an invariant");
        await tick(150);
        expect(obs.got).toEqual([]);
        const J = await w.raw();
        await until(() => J.replays.length === 1);
        expect(J.replays[0].__seq).toBe(0);
        expect(J.replays[0].__frames).toEqual([]);
      } finally { w.done(); }
    });
  }

  test("past the log bound (compaction): the fold — the replay's `__base` — never holds a value that breaks an invariant", async () => {
    expect(compile(FOLD).server.js).toContain(`noFold: ""`);
    const w = await world(FOLD, { [LOG_HOOK]: { frames: 2 } });
    const goods = GOOD.filter((g) => g[0] !== "lim");
    const bads = BAD.filter((g) => g[0] !== "lim");
    try {
      const obs = await w.raw();
      // goods, and forgers between them (each closed); the base is the fold after the goods only
      for (let i = 0; i < goods.length; i++) {
        const A = await w.raw();
        A.ws.send(frame(...goods[i]));
        expect(await until(() => obs.got.length === i + 1)).toBe(true);
        const evil = await w.raw();
        evil.ws.send(frame(...bads[i]));
        expect(await until(() => evil.closed() !== null)).toBe(true);
        expect(evil.closed().code).toBe(1008);
        // r2 (L1): the invariants are judged before the fold's explanation rule — the frame alone breaks one
        expect(evil.closed().reason).toContain("the relay refuses it");
        expect(evil.closed().reason).toContain("breaks an invariant");
      }
      expect(obs.got.length).toBe(goods.length);
      const J = await w.raw();
      await until(() => J.replays.length === 1);
      const rep = J.replays[0];
      expect(rep.__base).not.toBe(null);                    // compacted
      expect(holdsBad(rep.__base)).toBe(false);
      expect(holdsBad(rep.__frames)).toBe(false);
      expect(rep.__base.__cells.r).toEqual(good);
    } finally { w.done(); }
  });

  test("r2 L1 — on a channel WITH a fold, a forger interleaving with an honest peer is closed 1008, never `__refused`: no concurrent edit explains an invariant breach", async () => {
    expect(compile(FOLD).server.js).toContain(`noFold: ""`);
    const w = await world(FOLD);
    try {
      const obs = await w.raw();
      const L = await w.raw();
      const F = await w.raw();
      await tick(150);
      const fseen0 = F.ws.seen();
      // the honest peer's frame first; the forger claims (by `__seen`) it had not applied it — the shape a
      // structural refusal (a length bound, a transition edge) answers `__refused`
      L.ws.send(frame("r", "replace", { lo: 1, hi: 5 }));
      expect(await until(() => obs.got.length === 1)).toBe(true);
      F.ws.send(JSON.stringify({ __type: "__sync", __key: "r", __op: "replace", __val: bad, __seen: fseen0 }));
      expect(await until(() => F.closed() !== null)).toBe(true);
      expect(F.closed().code).toBe(1008);
      expect(F.closed().reason).toContain("breaks an invariant");
      expect(F.refusals).toEqual([]);
      await tick(150);
      expect(obs.got.length).toBe(1);
      expect(holdsBad(obs.got)).toBe(false);
      expect(L.closed()).toBe(null);
    } finally { w.done(); }
  });

  test("a channel with NO fold judges the frame alone (the written value / the added element): closed 1008, relayed to no one", async () => {
    const src = FOLD.replace("<channel", "let <seed:int=0/>\n<channel").replace("<hs:Holder", "let <k:int=@seed/>\n  <hs:Holder");
    const { server } = compile(src);
    expect(server.js).toContain(`noFold: "@k's initializer is not a literal value`);
    const w = await world(src);
    try {
      const obs = await w.raw();
      for (const [k, op, v] of [["r", "replace", bad], ["rs", "append", bad], ["hs", "append", { r: bad, tag: "z" }]]) {
        const evil = await w.raw();
        evil.ws.send(frame(k, op, v));
        expect(await until(() => evil.closed() !== null)).toBe(true);
        expect(evil.closed().code).toBe(1008);
        expect(evil.closed().reason).toContain("breaks an invariant");
      }
      const A = await w.raw();
      A.ws.send(frame("r", "replace", good));
      expect(await until(() => obs.got.length === 1)).toBe(true);
      await tick(150);
      expect(obs.got.length).toBe(1);
    } finally { w.done(); }
  });

  test("runtime channelInvJudge fails closed: a value too deep for the stack is refused, never let through", () => {
    let deep = { n: 1 };
    for (let i = 0; i < 200000; i++) deep = { n: 1, next: deep };
    const self = (v) => { rt.invariantValue(undefined, [], "set", v, [[[], (n) => n < 100, ["n"], "type L", "[l]"], [["next"], self, [], "L", "deep"]], "x"); };
    const c = { key: "l", invs: [[[], self, [], "L", "deep"]] };
    expect(rt.channelInvJudge(c, "replace", deep)).toMatch(/could not be judged|breaks an invariant/);
    expect(rt.channelInvJudge({ key: "l", invs: null }, "replace", deep)).toBe(null);
  });
});

describe("F2 — a joiner judges the replay's `__base` (runtime.js channel baseOf): fail closed", () => {
  function standIn(cellsDesc) {
    const saved = globalThis.WebSocket;
    const socks = [];
    globalThis.WebSocket = class { constructor() { this.readyState = 1; this.sent = []; this.closed = 0; socks.push(this); } send(t) { this.sent.push(JSON.parse(t)); } close() { this.closed++; } };
    const savedLoc = globalThis.location;
    globalThis.location = { protocol: "http:", host: "127.0.0.1:1" };
    const errs = [];
    const savedErr = console.error;
    console.error = (m) => errs.push(String(m));
    const scope = rt.root.child();
    try {
      rt.channel(scope, { name: "k", reconnect: 0, cells: cellsDesc, open: null, close: null, error: null });
    } finally { globalThis.WebSocket = saved; globalThis.location = savedLoc; }
    return { sock: socks[0], errs, raw: (v) => socks[0].onmessage({ data: JSON.stringify(v) }), done: () => { console.error = savedErr; scope.dispose(); } };
  }
  const RANGE = { defs: [{ k: "struct", name: "Range", fields: [{ name: "lo", ty: { k: "int" } }, { name: "hi", ty: { k: "int" } }] }], root: { k: "ref", def: 0 } };
  const INVS = [[[], (lo, hi) => lo <= hi, ["lo", "hi"], "type Range", "[rng]"]];

  test("a base whose value breaks an invariant is a broken stream: nothing applied, the connection closed", () => {
    const r = rt.cell({ lo: 1, hi: 2 });
    const c = standIn([{ key: "r", cell: r, table: RANGE, ops: ["replace"], edges: null, invs: INVS }]);
    try {
      c.raw({ __type: "__replay", __complete: true, __seq: 3, __base: { __seq: 3, __cells: { r: { lo: 9, hi: 3 } } }, __frames: [] });
      expect(r.peek()).toEqual({ lo: 1, hi: 2 });
      expect(c.sock.closed).toBe(1);
      expect(c.errs.join("\n")).toContain("__base value of @r breaks an invariant");
    } finally { c.done(); }
  });

  test("a base that keeps it: the cell starts from it", () => {
    const r = rt.cell({ lo: 1, hi: 2 });
    const c = standIn([{ key: "r", cell: r, table: RANGE, ops: ["replace"], edges: null, invs: INVS }]);
    try {
      c.raw({ __type: "__replay", __complete: true, __seq: 3, __base: { __seq: 3, __cells: { r: { lo: 4, hi: 5 } } }, __frames: [] });
      expect(r.peek()).toEqual({ lo: 4, hi: 5 });
      expect(c.sock.closed).toBe(0);
    } finally { c.done(); }
  });
});

// ---------------------------------------------------------------------------------------------------------------
// F3 — a value of no proven type taking a declared invariant-bearing type is judged there (lower takeChecked)
// ---------------------------------------------------------------------------------------------------------------
const ROWS = [["CREATE TABLE rs (id INTEGER, lo INTEGER, hi INTEGER)", "CREATE TABLE log (n INTEGER)"], { rs: [{ id: 1, lo: 9, hi: 3 }, { id: 2, lo: 1, hi: 4 }] }];
const PROG = (body) => `<program db="./app.db">
\${
    type Range:struct = { lo: int, hi: int } invariant (lo <= hi) [rng]
    type Outer:struct = { r: Range, n: int }
    type Sh:enum = { Box(r: Range), Nil }
    fn width(r: Range) -> int { return r.hi - r.lo; }
${body}
}
let <out:int=0/>
<main><p id="s">\${@out}</p>
<button id="go" onclick={ const v: int = top(1) !{ .Transport(_) :> return }; @out = v; }>go</button></main>
</program>
`;
const SHAPES = [
  ["s01 — a row returned straight from a `-> Range` function, consumed server→server", `
    function one(a: int) -> Range {
        return ?{\`SELECT lo, hi FROM rs WHERE id = \${a}\`}.get() !{ _ :> { const z: Range = { lo: 0, hi: 0 }; return z; } };
    }
    function top(a: int) -> int {
        const r: Range = one(a);
        ?{\`INSERT INTO log (n) VALUES (\${r.lo})\`}.run() !{ _ :> { return 0; } };
        return r.lo;
    }`],
  ["s02 — an untyped local returned as `-> Range`", `
    function one(a: int) -> Range {
        const t = ?{\`SELECT lo, hi FROM rs WHERE id = \${a}\`}.get() !{ _ :> { const z: Range = { lo: 0, hi: 0 }; return z; } };
        return t;
    }
    function top(a: int) -> int {
        const r: Range = one(a);
        ?{\`INSERT INTO log (n) VALUES (\${r.lo})\`}.run() !{ _ :> { return 0; } };
        return r.lo;
    }`],
  ["s04 — an untyped local as a construction member (`Outer { r: t }`, Outer has no clause of its own)", `
    function top(a: int) -> int {
        const t = ?{\`SELECT lo, hi FROM rs WHERE id = \${a}\`}.get() !{ _ :> { return 0; } };
        const o: Outer = { r: t, n: 1 };
        ?{\`INSERT INTO log (n) VALUES (\${o.r.lo})\`}.run() !{ _ :> { return 0; } };
        return o.r.lo;
    }`],
  ["an untyped local as a `fn` argument of an invariant-bearing parameter", `
    function top(a: int) -> int {
        const t = ?{\`SELECT lo, hi FROM rs WHERE id = \${a}\`}.get() !{ _ :> { return 0; } };
        const w: int = width(t);
        ?{\`INSERT INTO log (n) VALUES (\${w})\`}.run() !{ _ :> { return 0; } };
        return w;
    }`],
  ["an untyped local as an enum payload", `
    function top(a: int) -> int {
        const t = ?{\`SELECT lo, hi FROM rs WHERE id = \${a}\`}.get() !{ _ :> { return 0; } };
        const s: Sh = Sh.Box(t);
        ?{\`INSERT INTO log (n) VALUES (1)\`}.run() !{ _ :> { return 0; } };
        return 1;
    }`],
  ["a row tape held in an annotated `Range[]` local (s03, the lane's case — now the general rule)", `
    function top(a: int) -> int {
        const ts: Range[] = ?{\`SELECT lo, hi FROM rs\`}.all() !{ _ :> { return 0; } };
        ?{\`INSERT INTO log (n) VALUES (\${ts.length})\`}.run() !{ _ :> { return 0; } };
        return ts.length;
    }`],
  ["an untyped local assigned to an annotated `let` local", `
    function top(a: int) -> int {
        const t = ?{\`SELECT lo, hi FROM rs WHERE id = \${a}\`}.get() !{ _ :> { return 0; } };
        let r: Range = { lo: 0, hi: 0 };
        r = t;
        ?{\`INSERT INTO log (n) VALUES (\${r.lo})\`}.run() !{ _ :> { return 0; } };
        return r.lo;
    }`],
];

// s483 r2 (#2143 r1 re-review N1) — `.concat`'s result is typed from its receiver; every element a tape-literal
// argument contributes takes the receiver's element type (the review's g03b / g06 / g07 / g11 / g12 / g14 / g15,
// and the round's own hunt: an index read straight off the result, a struct-literal element with a row member)
const CONCAT = [
  ["N1 g03b — `xs = xs.concat([t])` into a `let` tape, then an element read as `Range`", `
    function top(a: int) -> int {
        const t = ?{\`SELECT lo, hi FROM rs WHERE id = \${a}\`}.get() !{ _ :> { return 0; } };
        let xs: Range[free, append, prepend, replace] = [];
        xs = xs.concat([t]);
        const r: Range = xs[0];
        ?{\`INSERT INTO log (n) VALUES (\${r.lo})\`}.run() !{ _ :> { return 0; } };
        return r.lo;
    }`],
  ["N1 g06 — `const ys: Range[] = e.concat([t])`", `
    function top(a: int) -> int {
        const t = ?{\`SELECT lo, hi FROM rs WHERE id = \${a}\`}.get() !{ _ :> { return 0; } };
        const e: Range[] = [];
        const ys: Range[] = e.concat([t]);
        const z0 = ys[0];
        ?{\`INSERT INTO log (n) VALUES (\${z0.lo})\`}.run() !{ _ :> { return 0; } };
        return z0.lo;
    }`],
  ["N1 g07 — `return e.concat([t])` from a `-> Range[]` function, consumed server→server", `
    function rowsVia(a: int) -> Range[] {
        const t = ?{\`SELECT lo, hi FROM rs WHERE id = \${a}\`}.get() !{ _ :> { return []; } };
        const e: Range[] = [];
        return e.concat([t]);
    }
    function top(a: int) -> int {
        const ys: Range[] = rowsVia(a);
        const z0 = ys[0];
        ?{\`INSERT INTO log (n) VALUES (\${z0.lo})\`}.run() !{ _ :> { return 0; } };
        return z0.lo;
    }`],
  ["N1 g11 — `{ rows: e.concat([t]) }` as a construction member", `
    type G:struct = { rows: Range[free, append, prepend, replace] }
    function top(a: int) -> int {
        const t = ?{\`SELECT lo, hi FROM rs WHERE id = \${a}\`}.get() !{ _ :> { return 0; } };
        const e: Range[] = [];
        const g: G = { rows: e.concat([t]) };
        const gr = g.rows;
        const z0 = gr[0];
        ?{\`INSERT INTO log (n) VALUES (\${z0.lo})\`}.run() !{ _ :> { return 0; } };
        return z0.lo;
    }`],
  ["N1 g12 — `firstLo(e.concat([t]))`, a pure `fn` argument", `
    fn firstLo(xs: Range[]) -> int { const x = xs[0]; return x.lo; }
    function top(a: int) -> int {
        const t = ?{\`SELECT lo, hi FROM rs WHERE id = \${a}\`}.get() !{ _ :> { return 0; } };
        const e: Range[] = [];
        const w: int = firstLo(e.concat([t]));
        ?{\`INSERT INTO log (n) VALUES (\${w})\`}.run() !{ _ :> { return 0; } };
        return w;
    }`],
  ["a row tape spread into a `.concat` literal (N1 g14, `e.concat([...rows])`)", `
    function top(a: int) -> int {
        const ts = ?{\`SELECT lo, hi FROM rs\`}.all() !{ _ :> { return 0; } };
        const e: Range[] = [];
        const ys: Range[] = e.concat([...ts]);
        ?{\`INSERT INTO log (n) VALUES (\${ys.length})\`}.run() !{ _ :> { return 0; } };
        return ys.length;
    }`],
  ["N1 g15 — a ternary element, `e.concat([a > 0 ? t : g0])`", `
    function top(a: int) -> int {
        const t = ?{\`SELECT lo, hi FROM rs WHERE id = \${a}\`}.get() !{ _ :> { return 0; } };
        const e: Range[] = [];
        const g0: Range = { lo: 1, hi: 2 };
        const ys: Range[] = e.concat([a > 0 ? t : g0]);
        const z0 = ys[0];
        ?{\`INSERT INTO log (n) VALUES (\${z0.lo})\`}.run() !{ _ :> { return 0; } };
        return z0.lo;
    }`],
  ["N1 hunt — an index read straight off the result, `e.concat([t])[0]`", `
    function top(a: int) -> int {
        const t = ?{\`SELECT lo, hi FROM rs WHERE id = \${a}\`}.get() !{ _ :> { return 0; } };
        const e: Range[] = [];
        const z0 = e.concat([t])[0];
        ?{\`INSERT INTO log (n) VALUES (\${z0.lo})\`}.run() !{ _ :> { return 0; } };
        return z0.lo;
    }`],
  ["N1 hunt — a struct-literal element whose member is a row, `e.concat([{ r: t, n: 1 }])` into `Outer[]`", `
    function top(a: int) -> int {
        const t = ?{\`SELECT lo, hi FROM rs WHERE id = \${a}\`}.get() !{ _ :> { return 0; } };
        const e: Outer[] = [];
        const ys: Outer[] = e.concat([{ r: t, n: 1 }]);
        const z0 = ys[0];
        ?{\`INSERT INTO log (n) VALUES (\${z0.n})\`}.run() !{ _ :> { return 0; } };
        return z0.n;
    }`],
];
SHAPES.push(...CONCAT);

describe("F3 — an untyped value (a SQL row) taking an invariant-bearing type is judged there, server-side", () => {
  for (const [what, body] of SHAPES) {
    test(`${what}: the breaking row traps (500), its body stops before the INSERT; a keeping row runs`, async () => {
      const r = frontEnd(mods(), [{ path: "app.scrml", src: PROG(body) }], "app.scrml");
      expect(r.diags.filter((d) => d.severity === "Error")).toEqual([]);
      const db = await realDb(...ROWS);
      const { srv, routes, logs } = await serve(r.core, db);
      const path = pathOf(routes, "top");
      const resBad = await post(srv, path, [1]);
      expect(resBad.status).toBe(500);
      expect(logs.join("\n")).toContain("E-WRITE-INVARIANT-RT");
      expect(await db.unsafe("SELECT n FROM log")).toEqual([]);
      const resOk = await post(srv, path, [2]);
      if (!what.startsWith("a row tape")) {
        expect(resOk.status).toBe(200);
        expect((await db.unsafe("SELECT n FROM log")).length).toBe(1);
      }
    }, 60_000);
  }

  test("r2 N1 — a `.concat` literal element that PROVABLY breaks an invariant is a compile error (E-WRITE-INVARIANT), as at every other position", () => {
    const r = frontEnd(mods(), [{ path: "app.scrml", src: PROG(`
    function top(a: int) -> int {
        const e: Outer[] = [];
        const ys: Outer[] = e.concat([{ r: { lo: 9, hi: 3 }, n: 1 }]);
        ?{\`INSERT INTO log (n) VALUES (\${a})\`}.run() !{ _ :> { return 0; } };
        return ys.length;
    }`) }], "app.scrml");
    const errs = r.diags.filter((d) => d.severity === "Error");
    expect(errs.map((d) => d.code)).toEqual(["E-WRITE-INVARIANT"]);
  });

  test("a value of a KNOWN invariant-bearing type is not judged again (no second check where it is passed on)", () => {
    const { server } = compile(PROG(`
    function top(a: int) -> int {
        const r: Range = { lo: a, hi: a + 1 };
        ?{\`INSERT INTO log (n) VALUES (\${a})\`}.run() !{ _ :> { return 0; } };
        return width(r);
    }`));
    const fnTop = server.js.slice(server.js.indexOf("function top("));
    const body = fnTop.slice(0, fnTop.indexOf("\n  }\n"));
    // the construction's own check, and none on `width(r)` (r is a Range)
    expect(body.split("rt.invariantValue(").length - 1).toBe(1);
  });
});

describe("L1 — a route's 400 names the invariant and its owner, never the server source location", () => {
  test("a routed argument that breaks an invariant: 400 with `owner: \"type Range\"` (the log keeps the file:line)", async () => {
    const r = frontEnd(mods(), [{ path: "app.scrml", src: `<program db="./app.db">
\${
    type Range:struct = { lo: int, hi: int } invariant (lo <= hi) [rng]
    type Outer:struct = { r: Range, n: int }
    function span(o: Outer) -> int {
        ?{\`INSERT INTO log (n) VALUES (\${o.n})\`}.run() !{ _ :> { return 0; } };
        return o.r.hi - o.r.lo;
    }
}
let <out:int=0/>
<main><p id="s">\${@out}</p>
<button id="go" onclick={ const v: int = span({ r: { lo: 1, hi: 4 }, n: 1 }) !{ .Transport(_) :> return }; @out = v; }>go</button></main>
</program>
` }], "app.scrml");
    expect(r.diags.filter((d) => d.severity === "Error")).toEqual([]);
    const db = await realDb(["CREATE TABLE log (n INTEGER)"], {});
    const { srv, routes, logs } = await serve(r.core, db);
    const res = await post(srv, pathOf(routes, "span"), [{ r: { lo: 9, hi: 3 }, n: 1 }]);
    expect(res.status).toBe(400);
    expect(res.json.owner).toBe("type Range");
    expect(res.json.parameter).toBe("o");
    expect(res.text).not.toContain("app.scrml");
    expect(res.text).not.toContain("9");
    expect(logs.join("\n")).toContain("app.scrml:");
    expect(await db.unsafe("SELECT n FROM log")).toEqual([]);
  }, 60_000);
});
