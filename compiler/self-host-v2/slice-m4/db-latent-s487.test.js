// db-latent-s487.test.js — s487-db-latent: the bootstrap SQLite runtime follow-ups of PR #2256's
// review (r2: LOW-r2-1, the tenantScan read, the inspection's busy wait, the non-adopted close).
//
// Everything below RUNS against real SQLite files (Bun.SQL / bun:sqlite, the default host — no
// injected `connect`) in temp dirs under TMPDIR. The runtime is driven directly (rt.connection /
// rt.server / rt.query); item 2 compiles through scripts/scrml-boot.ts `compileSource`.
import { describe, test, expect, afterAll } from "bun:test";
import { join } from "node:path";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { Database } from "bun:sqlite";
import { post, plainRespond } from "./server-artifact-harness.js";
import * as rt from "../slice-m1/runtime/server-runtime.js";

const scratch = [];
afterAll(() => { for (const d of scratch) rmSync(d, { recursive: true, force: true }); });
function freshDir(tag) {
  const d = mkdtempSync(join(tmpdir(), `s487-db-lat-${tag}-`));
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
const TABLES = rt.sqlText(["SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"]);
const tablesOf = async (conn) => (await rt.query(conn, "all", TABLES, [], [])).map((r) => r.name);
const CLEAN_DDL = ["CREATE TABLE log (a INTEGER)", "INSERT INTO log (a) VALUES (1)"];
const TENANT_DDL = ["CREATE TABLE inv (id INTEGER, tenant_id TEXT)", "INSERT INTO inv VALUES (1, 'A'), (2, 'B')"];
const listing = (dir) => readdirSync(dir).sort().map((n) => `${n}:${statSync(join(dir, n)).size}`).join(" ");
const sum = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");

// ---------------------------------------------------------------------------
// Item 1 (#2256 review-r2 LOW-r2-1) — `adopt` kept a connection that was already open.
// SPEC §14.8.10 item (3): "While any is outside the set, or a database cannot be inspected, the
// server SHALL NOT serve"; §47.14 "Referenced databases at startup": "each use of a still-missing
// database fails as §8.1.1 requires". A handle that was used (its connection cached) before its file
// went missing is marked awaiting its seed by `server()`; the seed that later passes the gate must be
// the file it serves. Before: `markReferencedMissing` left the cached connection in place and `adopt`
// closed the freshly inspected one and KEPT the stale one, so health answered 200 while every use
// read the old, never-inspected file (its tenant table included). Reachable when one host object is
// reused across `server()` calls after a use (a hot reload, a multi-module entry).
// ---------------------------------------------------------------------------
describe("item 1: a handle marked awaiting its seed drops its cached connection; adopt replaces (LOW-r2-1)", () => {
  const reused = async (tag) => {
    const root = freshDir(tag);
    const file = join(root, "app.db");
    const logs = [];
    const host = { root, log: (l) => logs.push(l), respond: plainRespond };
    exec(file, TENANT_DDL);
    const conn = rt.connection(host, { ...REF });
    expect(await tablesOf(conn)).toEqual(["inv"]);   // the use caches its connection
    unlinkSync(file);
    for (const side of ["-wal", "-shm", "-journal"]) if (existsSync(file + side)) unlinkSync(file + side);
    const srv = rt.server(host, [], [conn]);
    expect(conn.awaitingSeed).toBe(true);
    return { root, file, logs, host, conn, srv };
  };
  test("the runtime-API repro: used, file deleted, server() marks it, a clean seed passes — the handle serves the SEED, not the old connection", async () => {
    const s = await reused("reuse-clean");
    expect(() => s.conn.open()).toThrow(/database file not found/);   // the mark blocks every use
    exec(s.file, CLEAN_DDL);
    expect(await health(s.srv)).toEqual([200, { status: "ok" }]);
    expect(s.conn.awaitingSeed).toBe(false);
    expect(await tablesOf(s.conn)).toEqual(["log"]);
    expect(await rt.query(s.conn, "all", rt.sqlText(["SELECT a FROM log"]), [], [])).toEqual([{ a: 1 }]);
  });
  test("a tenant seed after the same sequence is refused, and the old connection never answers a use", async () => {
    const s = await reused("reuse-tenant");
    exec(s.file, TENANT_DDL);
    const [hs, hb] = await health(s.srv);
    expect([hs, hb.refused, hb.missing]).toEqual([503, 1, 0]);
    expect(() => s.conn.open()).toThrow(/has not yet passed the tenant check/);
  });
  // the mark itself closes the cached connection: nothing stays open on the deleted file (Linux:
  // the process's descriptors are listed in /proc/self/fd; elsewhere the check is not available)
  const openOn = (file) => readdirSync("/proc/self/fd").filter((fd) => {
    try { return readlinkSync(`/proc/self/fd/${fd}`).startsWith(file); } catch { return false; }
  }).length;
  test.skipIf(!existsSync("/proc/self/fd"))("server() closes the cached connection when it marks the handle (no descriptor left on the deleted file)", async () => {
    const s = await reused("reuse-fd");
    await new Promise((r) => setTimeout(r, 20));   // a Bun.SQL close settles asynchronously
    expect(openOn(s.file)).toBe(0);
  });
  test("adopt replaces an open connection (closing it) instead of keeping it", async () => {
    const root = freshDir("adopt-replace");
    const a = join(root, "a.db");
    const b = join(root, "b.db");
    exec(a, ["CREATE TABLE first (x INTEGER)"]);
    exec(b, ["CREATE TABLE second (x INTEGER)"]);
    const conn = rt.connection({ root, log: () => {} }, { driver: "sqlite", target: "./a.db", file: "app.scrml", owner: false });
    expect(await tablesOf(conn)).toEqual(["first"]);
    const other = new Bun.SQL({ adapter: "sqlite", filename: b, create: false, readwrite: true });
    conn.adopt(other);
    expect(await tablesOf(conn)).toEqual(["second"]);
  });
});

// ---------------------------------------------------------------------------
// Item 2 — the compile-time tenant scan (scripts/scrml-boot.ts `tenantScan`) reads the program's OWN
// database, so it must write nothing beside it. SPEC §14.8.10 item (2): "A SQLite database file the
// compiler opens at compile time … is scanned whole … each relation carrying a `tenant_id` column …
// that is not in the tenant set is `E-TENANT-UNDECLARED`, as is a relation whose columns cannot be
// read (unknown is not clean)". `new Database(path, { readonly: true })` creates `-wal` / `-shm`
// beside a WAL-mode file (measured, Bun 1.4.3). The scan now reads by the no-write rules #2256 built
// for `inspectSeed` and the W-DB-PATH scan: `immutable=1` with no `-wal` and no `-journal` beside it,
// `mode=ro` through a `-wal` that has its `-shm`, and a `-wal` without its `-shm` is not read at all
// (reading it would create the index) — unknown, so still `E-TENANT-UNDECLARED` (fail closed).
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
describe("item 2: the compile-time tenant scan writes nothing beside the database (§14.8.10 item (2))", () => {
  let compileSource;
  const tenantErrs = (r) => r.diagnostics.filter((d) => d.code === "E-TENANT-UNDECLARED");
  const project = (tag) => {
    const p = freshDir(tag);
    mkdirSync(join(p, "data"));
    writeFileSync(join(p, "app.scrml"), DB_READER("./data/app.db"));
    return { p, entry: join(p, "app.scrml"), db: join(p, "data", "app.db"), dir: join(p, "data") };
  };
  const walDb = (file, ddl) => {
    const db = new Database(file);
    db.exec("PRAGMA journal_mode = WAL");
    for (const d of ["CREATE TABLE log (a INTEGER)", ...ddl]) db.exec(d);
    db.close();   // a clean close: checkpointed, no -wal / -shm left
  };
  test("a WAL-mode database (no -wal beside it) holding a tenant table: found, and the directory is left exactly as it was", async () => {
    ({ compileSource } = await import("../../../scripts/scrml-boot.ts"));
    const x = project("scan-wal-clean");
    walDb(x.db, ["CREATE TABLE inv (id INTEGER, tenant_id TEXT)"]);
    const before = listing(x.dir);
    const hash = sum(x.db);
    const r = await compileSource(x.entry);
    const e = tenantErrs(r);
    expect(e.length).toBe(1);
    expect(e[0].message).toContain("`inv`");
    expect(listing(x.dir)).toBe(before);
    expect(sum(x.db)).toBe(hash);
  }, 300000);
  test("a clean WAL-mode database: no finding, nothing written", async () => {
    const x = project("scan-wal-ok");
    walDb(x.db, []);
    const before = listing(x.dir);
    const hash = sum(x.db);
    const r = await compileSource(x.entry);
    expect(tenantErrs(r)).toEqual([]);
    expect(listing(x.dir)).toBe(before);
    expect(sum(x.db)).toBe(hash);
  }, 300000);
  test("a live WAL writer's uncheckpointed tenant table is seen (read through -wal / -shm), and nothing is written", async () => {
    const x = project("scan-wal-live");
    walDb(x.db, []);
    const w = new Database(x.db);
    try {
      w.exec("PRAGMA wal_autocheckpoint = 0");
      w.exec("CREATE TABLE inv (id INTEGER, tenant_id TEXT)");   // only in the -wal
      expect(existsSync(x.db + "-wal") && existsSync(x.db + "-shm")).toBe(true);
      const before = listing(x.dir);
      const hash = sum(x.db);
      const walHash = sum(x.db + "-wal");
      const e = tenantErrs(await compileSource(x.entry));
      expect(e.length).toBe(1);
      expect(e[0].message).toContain("`inv`");
      expect(listing(x.dir)).toBe(before);
      expect(sum(x.db)).toBe(hash);
      expect(sum(x.db + "-wal")).toBe(walHash);
    } finally {
      w.close();
    }
  }, 300000);
  test("a -wal without its -shm is not read (it would create one): unknown is not clean — refused, nothing created", async () => {
    const x = project("scan-wal-noshm");
    walDb(x.db, []);
    writeFileSync(x.db + "-wal", "");   // a write-ahead log whose index is gone
    const before = listing(x.dir);
    const hash = sum(x.db);
    const e = tenantErrs(await compileSource(x.entry));
    expect(e.length).toBe(1);
    expect(e[0].message).toContain("-shm");
    expect(listing(x.dir)).toBe(before);
    expect(sum(x.db)).toBe(hash);
  }, 300000);
  test("a rollback-journal database: still scanned, byte-identical, nothing beside it", async () => {
    const x = project("scan-delete");
    exec(x.db, ["PRAGMA journal_mode = DELETE", "CREATE TABLE log (a INTEGER)", "CREATE TABLE inv (id INTEGER, TENANT_ID TEXT)"]);
    const before = listing(x.dir);
    const hash = sum(x.db);
    const e = tenantErrs(await compileSource(x.entry));
    expect(e.length).toBe(1);
    expect(listing(x.dir)).toBe(before);
    expect(sum(x.db)).toBe(hash);
  }, 300000);
});
