// db-followups-s487.test.js — s487-db-followups: the review follow-ups of PR #2251 (SQLite
// ownership / data root) on the bootstrap runtime (slice-m1/runtime/server-runtime.js).
//
// Everything below RUNS against real SQLite files (Bun.SQL, the default host — no injected
// `connect`) in temp dirs under TMPDIR. The runtime is driven directly (rt.connection / rt.server /
// rt.envelope / rt.query), so no program is compiled here.
import { describe, test, expect, afterAll } from "bun:test";
import { join } from "node:path";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { Database } from "bun:sqlite";
import { post, plainRespond } from "./server-artifact-harness.js";
import * as rt from "../slice-m1/runtime/server-runtime.js";

const scratch = [];
afterAll(() => { for (const d of scratch) rmSync(d, { recursive: true, force: true }); });
function freshDir(tag) {
  const d = mkdtempSync(join(tmpdir(), `s487-db-fu-${tag}-`));
  scratch.push(d);
  return d;
}
const GET = { method: "GET" };
async function health(srv) {
  const h = await post(srv, "/_scrml/health", [], GET);
  return [h.status, h.json];
}
function exec(file, ddl) {
  const db = new Database(file);
  for (const d of ddl) db.exec(d);
  db.close();
}
const REF = { driver: "sqlite", target: "./app.db", file: "app.scrml", owner: false };
// a referenced database missing at startup, behind a server with no routes: an admitted ordinary
// request answers 404 (no such route), a refused one 503
function startMissing(tag, extra = {}) {
  const root = freshDir(tag);
  const file = join(root, "app.db");
  const logs = [];
  const host = { root, log: (l) => logs.push(l), respond: plainRespond, ...extra };
  const conn = rt.connection(host, { ...REF });
  const srv = rt.server(host, [], [conn]);
  return { root, file, logs, host, conn, srv };
}
const ordinary = async (srv) => (await post(srv, "/nothing-here", [])).status;

// ---------------------------------------------------------------------------
// Item 1 (#2251 review-r1 LOW-r1-1) — a 0-byte / not-yet-seeded referenced file must not pass the
// tenant check and latch. SPEC §8.1.1 "An owned, empty database at compile time": "a file that exists
// but holds no tables or views (e.g. created by `touch`, or created by a run that has not reached its
// `CREATE TABLE` yet) SHALL be read at compile time as if it were absent." The runtime mirrors that
// reading for a referenced database awaiting its seed: while the file holds no table or view it is
// still awaiting its seed (health 503, `missing`; each use fails), and it is inspected again until a
// non-empty schema passes. §14.8.10 item (3): "the startup check sees the database as it is when the
// check runs" — so a check that runs against an empty file must not be the one that lets it through.
// ---------------------------------------------------------------------------
describe("item 1: an empty seeded file is still awaiting its seed (§8.1.1 owned-empty reading, §14.8.10 (3))", () => {
  test("0-byte file: the check does not pass it — health stays 503 (missing), the use fails, the mark stays", async () => {
    const s = startMissing("empty0");
    writeFileSync(s.file, "");
    expect(await ordinary(s.srv)).toBe(404);   // other routes serve (§47.14)
    expect(await health(s.srv)).toEqual([503, { error: "Service Unavailable", refused: 0, missing: 1 }]);
    expect(s.conn.awaitingSeed).toBe(true);
    expect(() => s.conn.open()).toThrow(/holds no table|has not yet passed the tenant check/);
  });
  test("0-byte file, then DDL with an undeclared tenant_id table: inspected at the next request — the WHOLE server refuses", async () => {
    const s = startMissing("empty-then-tenant");
    writeFileSync(s.file, "");
    expect(await ordinary(s.srv)).toBe(404);
    expect((await health(s.srv))[0]).toBe(503);
    exec(s.file, ["CREATE TABLE orders (id INTEGER, tenant_id INTEGER)"]);
    expect(await ordinary(s.srv)).toBe(503);
    const [hs, hb] = await health(s.srv);
    expect([hs, hb.refused, hb.missing]).toEqual([503, 1, 0]);
    expect(s.conn.awaitingSeed).toBe(true);   // never used
    expect(s.logs.filter((l) => l.includes("E-DEPLOY-DB-TENANT-UNDECLARED") && l.includes("`orders`")).length).toBe(1);
  });
  test("0-byte file, then a clean table: it passes then, and is served; health 200", async () => {
    const s = startMissing("empty-then-clean");
    writeFileSync(s.file, "");
    expect((await health(s.srv))[0]).toBe(503);
    exec(s.file, ["CREATE TABLE log (a INTEGER)", "INSERT INTO log (a) VALUES (5)"]);
    expect(await ordinary(s.srv)).toBe(404);
    expect(s.conn.awaitingSeed).toBe(false);
    expect(await health(s.srv)).toEqual([200, { status: "ok" }]);
    const r = await rt.query(s.conn, "all", rt.sqlText(["SELECT a FROM log"]), [], []);
    expect(r).toEqual([{ a: 5 }]);
  });
  test("a file holding only a view counts as seeded (§8.1.1: \"holds no tables or views\")", async () => {
    const s = startMissing("view-only");
    exec(s.file, ["CREATE VIEW v AS SELECT 1 AS one"]);
    expect(await health(s.srv)).toEqual([200, { status: "ok" }]);
    expect(s.conn.awaitingSeed).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Item 1, r1 (PR #2256 review MED-1, PA decision D2) — the inspection of a referenced file that is
// still awaiting its seed must not touch the file. Before r1 the emptiness question went through
// the handle's own cached connection (`conn.open(true)`): the connection stayed on the OLD inode, so
// a seed by `mv` / `cp` over a `touch`ed file was never seen (health 503 forever), and opening it set
// WAL mode, turning the 0-byte file into a 4 KB database with `-wal` / `-shm` beside it. A
// referencing handle never opens its file before admission: the inspection reads it through a
// throwaway read-only connection that creates and writes nothing, and the handle's own connection
// opens only after the inspection passed.
// ---------------------------------------------------------------------------
describe("item 1 r1: the inspection of a file awaiting its seed never touches it (MED-1)", () => {
  const seedFile = (dir, name, ddl, wal = false) => {
    const f = join(dir, name);
    const db = new Database(f);
    if (wal) db.exec("PRAGMA journal_mode = WAL");
    for (const d of ddl) db.exec(d);
    db.close();
    return f;
  };
  const listing = (dir) => readdirSync(dir).sort().map((n) => `${n}:${statSync(join(dir, n)).size}`).join(" ");
  const sum = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");
  test("touch → request → mv a clean seed over it: admitted at the next check, and the seed's rows are served", async () => {
    const s = startMissing("mv-seed");
    writeFileSync(s.file, "");
    expect(await ordinary(s.srv)).toBe(404);
    expect((await health(s.srv))[0]).toBe(503);
    const side = freshDir("mv-seed-src");
    renameSync(seedFile(side, "seed.db", ["CREATE TABLE log (a INTEGER)", "INSERT INTO log (a) VALUES (9)"]), s.file);
    expect(await health(s.srv)).toEqual([200, { status: "ok" }]);
    expect(s.conn.awaitingSeed).toBe(false);
    expect(await rt.query(s.conn, "all", rt.sqlText(["SELECT a FROM log"]), [], [])).toEqual([{ a: 9 }]);
  });
  test("touch → request → cp a clean seed over it (same inode, new bytes): admitted at the next ORDINARY request", async () => {
    const s = startMissing("cp-seed");
    writeFileSync(s.file, "");
    expect(await ordinary(s.srv)).toBe(404);
    expect((await health(s.srv))[0]).toBe(503);
    const side = freshDir("cp-seed-src");
    copyFileSync(seedFile(side, "seed.db", ["CREATE TABLE log (a INTEGER)", "INSERT INTO log (a) VALUES (4)"]), s.file);
    expect(await ordinary(s.srv)).toBe(404);   // the file changed since it was found empty: inspected at once, no backoff
    expect(s.conn.awaitingSeed).toBe(false);
    expect(await rt.query(s.conn, "all", rt.sqlText(["SELECT a FROM log"]), [], [])).toEqual([{ a: 4 }]);
  });
  test("touch → request → mv a seed carrying an undeclared tenant table: the WHOLE server refuses", async () => {
    const s = startMissing("mv-tenant");
    writeFileSync(s.file, "");
    expect(await ordinary(s.srv)).toBe(404);
    const side = freshDir("mv-tenant-src");
    renameSync(seedFile(side, "seed.db", ["CREATE TABLE orders (id INTEGER, tenant_id INTEGER)"]), s.file);
    expect(await ordinary(s.srv)).toBe(503);
    const [hs, hb] = await health(s.srv);
    expect([hs, hb.refused, hb.missing]).toEqual([503, 1, 0]);
    expect(s.conn.awaitingSeed).toBe(true);
  });
  test("the inspection writes nothing: a 0-byte file stays 0 bytes with nothing beside it", async () => {
    const s = startMissing("no-touch-empty");
    writeFileSync(s.file, "");
    const before = listing(s.root);
    expect(await ordinary(s.srv)).toBe(404);
    expect((await health(s.srv))[0]).toBe(503);
    expect((await health(s.srv))[0]).toBe(503);
    expect(listing(s.root)).toBe(before);
    expect(statSync(s.file).size).toBe(0);
  });
  test("a non-empty FILE that holds no table or view (a 4 KB database, no schema) is still awaiting its seed, untouched", async () => {
    // s487-db-lows (mutant M4 survived here): the read-only inspection itself must call a schemaless
    // file empty — not lean on `admitSeed`'s recount. The handle's read-write connection never
    // opens on it (no admission phase runs), and the file keeps its §14.8.10 backoff print.
    const phases = [];
    const s = startMissing("schemaless", { [rt.SEED_ADMIT_TEST_HOOK]: (desc, phase) => phases.push(phase) });
    seedFile(s.root, "app.db", ["PRAGMA user_version = 7"]);
    expect(statSync(s.file).size).toBeGreaterThan(0);
    const hash = sum(s.file);
    const before = listing(s.root);
    expect(await health(s.srv)).toEqual([503, { error: "Service Unavailable", refused: 0, missing: 1 }]);
    expect(await ordinary(s.srv)).toBe(404);
    expect(s.conn.awaitingSeed).toBe(true);
    expect(phases).toEqual([]);
    expect(s.conn.seedPrint).not.toBe(null);
    expect(listing(s.root)).toBe(before);
    expect(sum(s.file)).toBe(hash);
  });
  test("the inspection writes nothing: a refused WAL-mode seed keeps its bytes, and no -wal / -shm appears", async () => {
    const s = startMissing("no-touch-wal");
    seedFile(s.root, "app.db", ["CREATE TABLE orders (id INTEGER, tenant_id INTEGER)"], true);
    const before = listing(s.root);
    const hash = sum(s.file);
    expect(await ordinary(s.srv)).toBe(503);
    expect((await health(s.srv))[0]).toBe(503);
    expect(listing(s.root)).toBe(before);
    expect(sum(s.file)).toBe(hash);
  });
  test("a rollback-journal seed that holds only a view stays byte-identical through the inspection that admits it", async () => {
    const s = startMissing("no-touch-view");
    seedFile(s.root, "app.db", ["CREATE VIEW v AS SELECT 1 AS one"]);
    const before = listing(s.root);
    const hash = sum(s.file);
    expect(await health(s.srv)).toEqual([200, { status: "ok" }]);
    expect(listing(s.root)).toBe(before);   // admitted; the handle's connection is open on it (r2) but has not written
    expect(sum(s.file)).toBe(hash);
  });
  test("a live WAL writer's uncheckpointed tables are seen (the inspection is not a stale snapshot)", async () => {
    const s = startMissing("live-wal");
    const w = new Database(s.file);
    try {
      w.exec("PRAGMA journal_mode = WAL");
      w.exec("CREATE TABLE orders (id INTEGER, tenant_id INTEGER)");
      expect(existsSync(s.file + "-wal")).toBe(true);
      const [hs, hb] = await health(s.srv);
      expect([hs, hb.refused, hb.missing]).toEqual([503, 1, 0]);
    } finally {
      w.close();
    }
  });
  test("while the file stays empty, ordinary requests re-inspect under the §14.8.10 backoff; health re-checks at once", async () => {
    let inspections = 0;
    const s = startMissing("empty-backoff", { [rt.SEED_INSPECT_TEST_HOOK]: () => { inspections++; } });
    writeFileSync(s.file, "");
    expect(await ordinary(s.srv)).toBe(404);
    expect(inspections).toBe(1);
    for (let i = 0; i < 5; i++) expect(await ordinary(s.srv)).toBe(404);
    expect(inspections).toBe(1);             // unchanged and inside the 1 s backoff: not inspected again
    expect((await health(s.srv))[0]).toBe(503);
    expect(inspections).toBe(2);             // health forces a check
  });
});

// ---------------------------------------------------------------------------
// Item 1, r2 (PR #2256 review-r1 MED-r1-1) — the INSPECTED file is the SERVED file. r1 read a seed
// through a throwaway connection and opened the handle's own connection at its first use: a file
// `mv`ed over the path after a passing check (health 200) but before that first use was served
// uninspected. r2 opens the handle's real connection INSIDE the passing check, on the file that passed
// (its identity, size and mtime compared immediately before and after the open), and asks the
// catalogue again ON THAT CONNECTION; only then is it adopted. Whatever replaces the path later is not
// what this connection reads (§14.8.10: the check "sees the database as it is when the check runs").
// ---------------------------------------------------------------------------
const TABLES = rt.sqlText(["SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"]);
const tablesOf = async (conn) => (await rt.query(conn, "all", TABLES, [], [])).map((r) => r.name);
const sideDb = (tag, ddl) => {
  const f = join(freshDir(tag), "side.db");
  exec(f, ddl);
  return f;
};
const CLEAN_DDL = ["CREATE TABLE log (a INTEGER)", "INSERT INTO log (a) VALUES (1)"];
const TENANT_DDL = ["CREATE TABLE inv (id INTEGER, tenant_id TEXT)"];
describe("item 1 r2: the inspected file is the served file (MED-r1-1)", () => {
  test("health-triggered pass, then a tenant file is mv'd over the path: the first use reads the file that passed", async () => {
    const s = startMissing("r2-health-swap");
    expect(await ordinary(s.srv)).toBe(404);
    exec(s.file, CLEAN_DDL);
    expect(await health(s.srv)).toEqual([200, { status: "ok" }]);
    renameSync(sideDb("r2-health-swap-t", TENANT_DDL), s.file);
    expect(await tablesOf(s.conn)).toEqual(["log"]);
  });
  test("request-triggered pass, then a tenant file is mv'd over the path: the first use reads the file that passed", async () => {
    const s = startMissing("r2-request-swap");
    exec(s.file, CLEAN_DDL);
    expect(await ordinary(s.srv)).toBe(404);   // this request's check passes it
    expect(s.conn.awaitingSeed).toBe(false);
    renameSync(sideDb("r2-request-swap-t", TENANT_DDL), s.file);
    expect(await tablesOf(s.conn)).toEqual(["log"]);
  });
  // The step between the passing read and the real connection, driven by the test hook
  // (`SEED_ADMIT_TEST_HOOK`, phases "inspected" → "stat-checked" → "opened").
  const swapAt = (tag, plan) => {
    const s = startMissing(tag, { [rt.SEED_ADMIT_TEST_HOOK]: (desc, phase) => { s.phases.push(phase); const f = plan[phase]; if (f) { delete plan[phase]; f(s); } } });
    s.phases = [];
    return s;
  };
  const expectRefusedAfter = async (s) => {
    expect(s.conn.awaitingSeed).toBe(true);
    expect(() => s.conn.open()).toThrow(/has not yet passed the tenant check/);
    expect(await ordinary(s.srv)).toBe(503);   // re-inspected: the tenant file refuses the WHOLE server
    const [hs, hb] = await health(s.srv);
    expect([hs, hb.refused, hb.missing]).toEqual([503, 1, 0]);
  };
  test("swapped after the passing read, before the open: not opened — still awaiting, then re-inspected and refused", async () => {
    const t = sideDb("r2-pre-t", TENANT_DDL);
    const s = swapAt("r2-pre", { inspected: (x) => renameSync(t, x.file) });
    exec(s.file, CLEAN_DDL);
    expect(await health(s.srv)).toEqual([503, { error: "Service Unavailable", refused: 0, missing: 1 }]);
    expect(s.phases).toEqual(["inspected"]);   // the file that replaced it was never opened read-write
    expect(readdirSync(s.root).sort()).toEqual(["app.db"]);
    await expectRefusedAfter(s);
  });
  test("swapped just after the open: the path no longer names the file that passed — closed, still awaiting, then refused", async () => {
    const t = sideDb("r2-post-t", TENANT_DDL);
    const s = swapAt("r2-post", { opened: (x) => renameSync(t, x.file) });
    exec(s.file, CLEAN_DDL);
    expect(await health(s.srv)).toEqual([503, { error: "Service Unavailable", refused: 0, missing: 1 }]);
    await expectRefusedAfter(s);
  });
  test("swapped in for the open and back after it (same inode): the catalogue asked ON the real connection refuses it", async () => {
    const dir = freshDir("r2-aba-side");
    const t = sideDb("r2-aba-t", TENANT_DDL);
    const parked = join(dir, "clean.db");
    const s = swapAt("r2-aba", {
      "stat-checked": (x) => { renameSync(x.file, parked); renameSync(t, x.file); },
      opened: (x) => { renameSync(x.file, t); renameSync(parked, x.file); },
    });
    exec(s.file, CLEAN_DDL);
    const [hs, hb] = await health(s.srv);
    expect([hs, hb.refused, hb.missing]).toEqual([503, 1, 0]);
    expect(s.conn.awaitingSeed).toBe(true);
    expect(s.logs.some((l) => l.includes("E-DEPLOY-DB-TENANT-UNDECLARED") && l.includes("`inv`"))).toBe(true);
  });
  test("the passing check opens the handle without switching a rollback-journal seed to WAL; the first use does", async () => {
    const s = startMissing("r2-nowal");
    exec(s.file, CLEAN_DDL);
    expect(await health(s.srv)).toEqual([200, { status: "ok" }]);
    expect(existsSync(s.file + "-wal")).toBe(false);
    expect(await tablesOf(s.conn)).toEqual(["log"]);
    expect(existsSync(s.file + "-wal")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Item 1, r2 (review-r1 LOW-r1-1 / LOW-r1-2) — a seed being written is "still seeding", never
// "could not be checked". The inspection's connection waits on a lock as the handle's own does (the
// 5 s busy timeout), and a read that is still locked out — or a file that moved under it — leaves the
// file awaiting its seed (health 503 `missing`, other routes served); it does not refuse the server.
// ---------------------------------------------------------------------------
const WRITER = `import { Database } from "bun:sqlite";
const [file, mode, write, holdMs] = process.argv.slice(2);
const db = new Database(file);
db.exec("PRAGMA journal_mode = " + mode);
db.exec("BEGIN EXCLUSIVE");
if (write === "1") db.exec("INSERT INTO log (a) VALUES (2)");
console.log("locked");
// a held lock ends on the parent's word, or by itself after holdMs (the parent's event loop is
// blocked while its inspection waits on the lock)
if (Number(holdMs) > 0) await new Promise((r) => setTimeout(r, Number(holdMs)));
else for await (const _ of console) break;
db.exec("COMMIT");
db.close();
console.log("done");
`;
async function lockHolder(file, mode, write, holdMs = 0) {
  const script = join(freshDir("lock-writer"), "writer.mjs");
  writeFileSync(script, WRITER);
  const p = Bun.spawn([process.execPath, script, file, mode, write ? "1" : "0", String(holdMs)], { stdin: "pipe", stdout: "pipe", stderr: "inherit" });
  const reader = p.stdout.getReader();
  let seen = "";
  const until = async (word) => {
    while (!seen.includes(word)) {
      const { value, done } = await reader.read();
      if (done) throw new Error(`lock writer exited before "${word}"`);
      seen += new TextDecoder().decode(value);
    }
  };
  await until("locked");
  return {
    async release() {
      p.stdin.write("go\n");
      await p.stdin.flush();
      await until("done");
      await p.exited;
    },
    kill() { try { p.kill(); } catch { /* gone */ } },
  };
}
describe("item 1 r2: a seed under a writer's lock is still seeding, not refused (LOW-r1-1, LOW-r1-2)", () => {
  test("a DELETE-mode writer holding its write lock past the busy wait: health 503 missing (not refused), other routes serve; admitted once it commits", async () => {
    const s = startMissing("r2-busy-delete", { seedBusyWaitMs: 50 });
    exec(s.file, ["PRAGMA journal_mode = DELETE", ...CLEAN_DDL]);
    const w = await lockHolder(s.file, "DELETE", true);
    try {
      expect(existsSync(s.file + "-journal")).toBe(true);
      expect(await health(s.srv)).toEqual([503, { error: "Service Unavailable", refused: 0, missing: 1 }]);
      expect(await ordinary(s.srv)).toBe(404);
      expect(s.logs.some((l) => l.includes("could not be checked"))).toBe(false);
    } finally {
      await w.release();
    }
    expect(await health(s.srv)).toEqual([200, { status: "ok" }]);
    expect(await tablesOf(s.conn)).toEqual(["log"]);
  });
  test("the inspection waits on a lock (busy timeout, as the handle's own connection): a lock released within it admits the seed", async () => {
    const s = startMissing("r2-busy-wait");
    exec(s.file, ["PRAGMA journal_mode = PERSIST", ...CLEAN_DDL]);   // a -journal stays beside it: the locking read path
    const w = await lockHolder(s.file, "PERSIST", false, 400);
    try {
      expect(existsSync(s.file + "-journal")).toBe(true);
      const t0 = Date.now();
      expect(await health(s.srv)).toEqual([200, { status: "ok" }]);
      expect(Date.now() - t0).toBeGreaterThanOrEqual(200);   // it waited on the lock
    } finally {
      await w.release().catch(() => w.kill());
    }
  });
  test("a WAL commit during the read (the -wal moved) discards the read: still awaiting; the next check admits it", async () => {
    let calls = 0;
    let w = null;
    const s = startMissing("r2-discard", {
      tenantRelations: () => { calls++; if (calls === 1) w.exec("INSERT INTO log (a) VALUES (3)"); return []; },
    });
    w = new Database(s.file);
    try {
      w.exec("PRAGMA journal_mode = WAL");
      for (const d of CLEAN_DDL) w.exec(d);
      expect(await health(s.srv)).toEqual([503, { error: "Service Unavailable", refused: 0, missing: 1 }]);
      expect(s.conn.awaitingSeed).toBe(true);
      expect(await health(s.srv)).toEqual([200, { status: "ok" }]);
    } finally {
      w.close();
    }
  });
});

// ---------------------------------------------------------------------------
// Item 2 (#2251 review-r1 LOW-r1-2) — a moved build whose handle only REFERENCES its database.
// SPEC §47.14 "A moved build": "When `SCRML_DATA_DIR` is not set and the recorded project root does
// not exist where the program runs, the program SHALL NOT guess a location and SHALL NOT create a
// database anywhere. Opening the database SHALL fail with an error that names `SCRML_DATA_DIR` and
// the database's recorded path. For an owning handle (§8.1.1 *Creation*) this happens when the
// module loads. For a referencing handle it happens on first use." So the failure is that use's —
// not a whole-server refusal: it joins the §47.14 referenced-database family ("The server keeps
// running … and each use of a still-missing database fails as §8.1.1 requires"; health 503).
// ---------------------------------------------------------------------------
function withoutDataDir(fn) {
  const was = process.env.SCRML_DATA_DIR;
  delete process.env.SCRML_DATA_DIR;
  const restore = () => { if (was !== undefined) process.env.SCRML_DATA_DIR = was; };
  try {
    const r = fn();
    if (r && typeof r.then === "function") return r.finally(restore);
    restore();
    return r;
  } catch (e) {
    restore();
    throw e;
  }
}
describe("item 2: a moved build's REFERENCING handle fails on first use, not the whole server (§47.14)", () => {
  test("other routes serve; health 503 (missing, not refused); the use fails naming SCRML_DATA_DIR and the recorded path; nothing is created", () => withoutDataDir(async () => {
    const gone = join(freshDir("moved-ref"), "no-such-root");
    const logs = [];
    const host = { root: gone, log: (l) => logs.push(l), respond: plainRespond };
    const conn = rt.connection(host, { ...REF });
    const srv = rt.server(host, [], [conn]);
    // one startup line, naming SCRML_DATA_DIR
    expect(logs.filter((l) => l.includes("SCRML_DATA_DIR") && l.includes("./app.db")).length).toBe(1);
    expect(await ordinary(srv)).toBe(404);
    expect(await health(srv)).toEqual([503, { error: "Service Unavailable", refused: 0, missing: 1 }]);
    expect(logs.some((l) => l.includes("E-DEPLOY-DB-TENANT-UNDECLARED"))).toBe(false);
    let err = null;
    try { conn.open(); } catch (e) { err = e; }
    expect(err).not.toBeNull();
    expect(String(err.message)).toContain("SCRML_DATA_DIR");
    expect(String(err.message)).toContain("./app.db");
    const q = await rt.query(conn, "all", rt.sqlText(["SELECT 1 AS one"]), [], [], true);
    expect(rt.failed(q)).toBe(true);
    expect(existsSync(gone)).toBe(false);
  }));
  test("the recorded root appears with a clean database: inspected, then served", () => withoutDataDir(async () => {
    const root = join(freshDir("moved-ref-later"), "later-root");
    const host = { root, log: () => {}, respond: plainRespond };
    const conn = rt.connection(host, { ...REF });
    const srv = rt.server(host, [], [conn]);
    expect((await health(srv))[0]).toBe(503);
    mkdirSync(root, { recursive: true });
    exec(join(root, "app.db"), ["CREATE TABLE log (a INTEGER)"]);
    expect(await health(srv)).toEqual([200, { status: "ok" }]);
  }));
});

// ---------------------------------------------------------------------------
// Item 3 — W-DB-PATH-RESOLVES-ELSEWHERE (scripts/scrml-boot.ts, beside tenantScan). SPEC §8.1.1 "A
// path written for another base": "When a relative SQLite path resolves to a file that is missing or
// holds no tables, but the same path resolved from the working directory, the build root (the
// deepest directory containing every compiled file) or the project root (the nearest enclosing
// directory holding `scrml.toml`, else the enclosing `.git` checkout) names a database that has
// tables, the compiler SHALL warn (W-DB-PATH-RESOLVES-ELSEWHERE). The warning names both files and
// states which one the program uses." §34: "Warning only: an unrelated database of the same name
// elsewhere is legitimate."
// ---------------------------------------------------------------------------
const SQ = "?" + "{";
const DB_READER = (path) => `<program>
    <db src="${path}">
        type Row:struct = { a: int }
        <rows:Row[]=(${SQ}\`SELECT a FROM log\`}.all() !{ _ :> [] })/>
    </db>
    <main><p>\${@rows.length}</p></main>
</program>
`;
describe("item 3: W-DB-PATH-RESOLVES-ELSEWHERE (§8.1.1)", () => {
  let compileSource;
  const W = "W-DB-PATH-RESOLVES-ELSEWHERE";
  const warns = (r) => r.diagnostics.filter((d) => d.code === W);
  const errCodes = (r) => r.diagnostics.filter((d) => d.severity === "error").map((d) => d.code);
  // <project>/scrml.toml, <project>/src/app.scrml declaring `./data/app.db` (→ <project>/src/data/app.db);
  // `atRoot` (DDL or null) seeds <project>/data/app.db — the same path read from the project root
  const project = (tag, atRoot, atDecl = null, toml = true) => {
    const p = freshDir(tag);
    if (toml) writeFileSync(join(p, "scrml.toml"), "");
    mkdirSync(join(p, "src"));
    if (atRoot !== null) { mkdirSync(join(p, "data")); exec(join(p, "data", "app.db"), atRoot); }
    if (atDecl !== null) { mkdirSync(join(p, "src", "data")); exec(join(p, "src", "data", "app.db"), atDecl); }
    writeFileSync(join(p, "src", "app.scrml"), DB_READER("./data/app.db"));
    return { p, entry: join(p, "src", "app.scrml"), used: join(p, "src", "data", "app.db"), alt: join(p, "data", "app.db") };
  };
  test("missing where the file resolves, tables under the project root: one warning naming both files and which one is used; compile still succeeds", async () => {
    ({ compileSource } = await import("../../../scripts/scrml-boot.ts"));
    const x = project("w-proj", ["CREATE TABLE log (a INTEGER)"]);
    const r = await compileSource(x.entry);
    expect(errCodes(r)).toEqual([]);
    expect(r.ok).toBe(true);
    const w = warns(r);
    expect(w.length).toBe(1);
    expect(w[0].severity).toBe("warning");
    expect(w[0].file).toBe(x.entry);
    expect(w[0].message).toContain(x.used);
    expect(w[0].message).toContain(x.alt);
    expect(w[0].message).toContain("does not exist");
    expect(w[0].message).toContain("the project root");
    expect(w[0].message).toContain("this program uses");
    expect(w[0].message).toContain('"../data/app.db"');
    expect(existsSync(x.used)).toBe(false);   // the compile creates nothing
  }, 300000);
  test("an EMPTY file where it resolves counts as holding no tables: warns too", async () => {
    const x = project("w-empty", ["CREATE TABLE log (a INTEGER)"], []);
    const w = warns(await compileSource(x.entry));
    expect(w.length).toBe(1);
    expect(w[0].message).toContain("has no tables");
  }, 300000);
  test("the working directory is a base too", async () => {
    const x = project("w-cwd", null, null, false);
    const cwdDir = freshDir("w-cwd-base");
    mkdirSync(join(cwdDir, "data"));
    exec(join(cwdDir, "data", "app.db"), ["CREATE TABLE log (a INTEGER)"]);
    const was = process.cwd();
    process.chdir(cwdDir);
    let r;
    try { r = await compileSource(x.entry); } finally { process.chdir(was); }
    const w = warns(r);
    expect(w.length).toBe(1);
    expect(w[0].message).toContain("the working directory");
    expect(w[0].message).toContain(join(cwdDir, "data", "app.db"));
  }, 300000);
  test("near-misses: the file where it resolves has tables; the other one is empty or missing — no warning", async () => {
    const both = project("w-both", ["CREATE TABLE log (a INTEGER)"], ["CREATE TABLE log (a INTEGER)"]);
    expect(warns(await compileSource(both.entry))).toEqual([]);
    const altEmpty = project("w-alt-empty", []);
    expect(warns(await compileSource(altEmpty.entry))).toEqual([]);
    const none = project("w-none", null);
    expect(warns(await compileSource(none.entry))).toEqual([]);
  }, 300000);
  // r1 (#2256 review LOW-3, PA D3): the scan reads the other bases' databases — files the program
  // does not use — so it must write nothing beside them. A plain read-only open of a WAL-mode database
  // creates its `-wal` / `-shm`.
  test("a WAL-mode database at another base: warned about, and its directory is left exactly as it was", async () => {
    const x = project("w-alt-wal", null);
    mkdirSync(join(x.p, "data"));
    const db = new Database(x.alt);
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("CREATE TABLE log (a INTEGER)");
    db.close();
    const dir = join(x.p, "data");
    const listing = () => readdirSync(dir).sort().map((n) => `${n}:${statSync(join(dir, n)).size}`).join(" ");
    const before = listing();
    const hash = createHash("sha256").update(readFileSync(x.alt)).digest("hex");
    const w = warns(await compileSource(x.entry));
    expect(w.length).toBe(1);
    expect(w[0].message).toContain(x.alt);
    expect(listing()).toBe(before);
    expect(createHash("sha256").update(readFileSync(x.alt)).digest("hex")).toBe(hash);
  }, 300000);
  // r1 (#2256 review N1): this sentence counts TABLES — "resolves to a file that is missing or holds no
  // tables, but … names a database that has tables" — unlike the owned-empty sentence's "holds no
  // tables or views".
  test("tables, not views: a view-only alternate does not warn; a view-only used file does not suppress the warning", async () => {
    const viewAlt = project("w-view-alt", ["CREATE VIEW v AS SELECT 1 AS one"]);
    expect(warns(await compileSource(viewAlt.entry))).toEqual([]);
    const viewUsed = project("w-view-used", ["CREATE TABLE log (a INTEGER)"], ["CREATE VIEW v AS SELECT 1 AS one"]);
    const w = warns(await compileSource(viewUsed.entry));
    expect(w.length).toBe(1);
    expect(w[0].message).toContain("has no tables");
    expect(w[0].message).toContain("which has 1 table.");
  }, 300000);
});

// ---------------------------------------------------------------------------
// Item 4 — REVERTED in r1 (PA decision D1, PR #2256 review). An envelope whose database cannot be
// opened stays a SERVER ERROR: SPEC §8.9.2 Amendment S474 item 1, "A failure of the envelope itself is
// a server error": "If the envelope's own opening statement fails (for example `BEGIN IMMEDIATE`
// returning SQLITE_BUSY after the busy timeout, ruling 5) … the call SHALL NOT report success,
// whatever the function's declared error type. It SHALL be answered as a server error". Inside an
// envelope the handle's first use IS the envelope's BEGIN. Whether SPEC §8.7 (".ConnectionLost" at a
// `!{}` arm) should win instead is OPEN for an owner ruling (g-boot-envelope-setup-failure-not-failable-s487).
// These tests pin the current behaviour: the envelope throws, the body never runs, nothing is created.
// ---------------------------------------------------------------------------
describe("item 4 (reverted): an envelope whose database cannot be opened is a server error (§8.9.2 Amendment S474 item 1)", () => {
  const missingRef = (tag) => {
    const root = freshDir(tag);
    const logs = [];
    const host = { root, log: (l) => logs.push(l), respond: plainRespond };
    const conn = rt.connection(host, { ...REF });
    return { root, file: join(root, "app.db"), logs, conn };
  };
  const INSERT = rt.sqlText(["INSERT INTO log (a) VALUES (1)"]);
  test("a missing referenced database: the envelope throws, the body does no work, nothing is created", async () => {
    const m = missingRef("env-missing");
    let ran = 0;
    await expect(rt.envelope(m.conn, async () => {
      ran++;
      return await rt.query(m.conn, "run", INSERT, [], [], true);
    }, true, "IMMEDIATE")).rejects.toThrow(/database file not found/);
    expect(ran).toBe(0);
    expect(existsSync(m.file)).toBe(false);
    expect(m.logs.some((l) => l.includes("no connection for a transaction"))).toBe(true);
  });
  test("the gate is released after the refused envelope: the next envelope fails at once, not behind it", async () => {
    const m = missingRef("env-gate");
    await expect(rt.envelope(m.conn, async () => 1, true, "IMMEDIATE")).rejects.toThrow();
    const second = rt.envelope(m.conn, async () => 1, true, "IMMEDIATE").then(() => "resolved", () => "rejected");
    let timer;
    const outcome = await Promise.race([second, new Promise((res) => { timer = setTimeout(() => res("still waiting on the gate"), 1000); })]);
    clearTimeout(timer);
    expect(outcome).toBe("rejected");
  });
  test("a BEGIN that fails is a server error (§8.9.2 Amendment S474 item 1): the call throws, nothing of the body runs", async () => {
    const issued = [];
    const fake = (strings) => {
      const text = Array.from(strings).join("?");
      issued.push(text);
      if (/^BEGIN/.test(text)) return Promise.reject(Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" }));
      return Promise.resolve([]);
    };
    const host = { log: () => {}, respond: plainRespond, connect: () => fake };
    const conn = rt.connection(host, { driver: "sqlite", target: ":memory:", file: "app.scrml", owner: true });
    let ran = 0;
    await expect(rt.envelope(conn, async () => { ran++; return 1; }, true, "IMMEDIATE")).rejects.toThrow(/database is locked/);
    expect(ran).toBe(0);
    expect(issued).toEqual(["BEGIN IMMEDIATE"]);
  });
  test("an unproven driver is REFUSED by a throw: nothing runs", async () => {
    const host = { log: () => {}, respond: plainRespond, connect: () => () => Promise.resolve([]) };
    const conn = rt.connection(host, { driver: "mysql", target: "mysql://x", file: "app.scrml" });
    let ran = 0;
    await expect(rt.envelope(conn, async () => { ran++; return 1; }, true, "IMMEDIATE")).rejects.toThrow(/refused/);
    expect(ran).toBe(0);
  });
});
