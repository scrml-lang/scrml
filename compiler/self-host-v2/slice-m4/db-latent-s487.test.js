// db-latent-s487.test.js — s487-db-latent: the bootstrap SQLite runtime follow-ups of PR #2256's
// review (r2: LOW-r2-1, the tenantScan read, the inspection's busy wait, the non-adopted close).
//
// Everything below RUNS against real SQLite files (Bun.SQL / bun:sqlite, the default host — no
// injected `connect`) in temp dirs under TMPDIR. The runtime is driven directly (rt.connection /
// rt.server / rt.query); item 2 compiles through scripts/scrml-boot.ts `compileSource`.
import { describe, test, expect, afterAll } from "bun:test";
import { join } from "node:path";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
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
  // s487-db-lows (mutant M8 survived here): the same reuse sequence through the OTHER marking branch —
  // the recorded root moved away after the use (§47.14 "A moved build"), so the handle cannot locate
  // its file. The mark closes the cached connection there too; moved back with its tenant table, the
  // file is inspected (refused), and the old connection never answers a use.
  test.skipIf(!existsSync("/proc/self/fd") || !!process.env.SCRML_DATA_DIR)("moved build after a use: server() closes the cached connection; moved back, the tenant file is refused, never served", async () => {
    const root = freshDir("reuse-moved");
    const file = join(root, "app.db");
    const moved = root + "-moved";
    scratch.push(moved);
    const host = { root, log: () => {}, respond: plainRespond };
    exec(file, TENANT_DDL);
    const conn = rt.connection(host, { ...REF });
    expect(await tablesOf(conn)).toEqual(["inv"]);   // the use caches its connection
    renameSync(root, moved);
    const srv = rt.server(host, [], [conn]);
    expect(conn.awaitingSeed).toBe(true);
    expect(() => conn.open()).toThrow(/SCRML_DATA_DIR/);
    await new Promise((r) => setTimeout(r, 20));   // a Bun.SQL close settles asynchronously
    expect(openOn(join(moved, "app.db"))).toBe(0);
    renameSync(moved, root);
    const [hs, hb] = await health(srv);
    expect([hs, hb.refused, hb.missing]).toEqual([503, 1, 0]);
    expect(() => conn.open()).toThrow(/has not yet passed the tenant check/);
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
    expect(e[0].message).toContain("open the database once with sqlite3");   // r1 (review LOW-1): the remedy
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

// ---------------------------------------------------------------------------
// Item 3 — the seed inspection's wait on a writer's lock does not hold the event loop. A SQLite busy
// wait is synchronous: the inspection's single 5 s `busy_timeout` stalled the whole process while a
// writer held the file (measured before: a 7 s DELETE-mode lock → 5,005 ms event-loop stall; an
// ordinary request issued 100 ms in answered at +5,011 ms). Now the inspection waits in short slices
// retried with an `await` between them, for the same total; the outcome is unchanged — locked out
// when the total is spent: awaiting its seed. §47.14 "Referenced databases at startup": "The server
// keeps running so the database can be seeded into it"; §14.8.10 item (3): the check re-runs "at
// once on each `/_scrml/health` request, and on ordinary requests at most one check at a time".
// ---------------------------------------------------------------------------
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// an in-process writer holding the file's exclusive lock, released by a timer — a timer that cannot
// fire while the event loop is blocked
const holdFor = (file, ms) => {
  const w = new Database(file);
  w.exec("BEGIN EXCLUSIVE");
  setTimeout(() => { w.exec("COMMIT"); w.close(); }, ms);
};
// a writer in another process holding the lock until told to release it
const HOLDER = `import { Database } from "bun:sqlite";
const d = new Database(process.argv[2]);
d.exec("BEGIN EXCLUSIVE");
d.exec("INSERT INTO log (a) VALUES (2)");
console.log("locked");
for await (const _ of console) break;
d.exec("COMMIT");
d.close();
console.log("done");
`;
async function lockHolder(file) {
  const script = join(freshDir("holder"), "holder.mjs");
  writeFileSync(script, HOLDER);
  const p = Bun.spawn([process.execPath, script, file], { stdin: "pipe", stdout: "pipe", stderr: "inherit" });
  const reader = p.stdout.getReader();
  let seen = "";
  const until = async (word) => {
    while (!seen.includes(word)) {
      const { value, done } = await reader.read();
      if (done) throw new Error(`lock holder exited before "${word}"`);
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
  };
}
describe("item 3: the inspection's lock wait keeps the event loop answering; the outcome is unchanged", () => {
  test("a DELETE-mode writer holds its lock past the wait: health 503 missing after ~the wait, the loop never stalls, and an ordinary request issued meanwhile waits for the check (r1: latency, not a stall)", async () => {
    const s = startMissing("busy-loop", { seedBusyWaitMs: 1500 });
    expect(await ordinary(s.srv)).toBe(404);   // the first check completed: the server serves
    exec(s.file, ["PRAGMA journal_mode = DELETE", ...CLEAN_DDL]);
    const w = await lockHolder(s.file);
    try {
      expect(existsSync(s.file + "-journal")).toBe(true);
      let last = performance.now();
      let maxLag = 0;
      const iv = setInterval(() => { const n = performance.now(); maxLag = Math.max(maxLag, n - last - 5); last = n; }, 5);
      const t0 = performance.now();
      const hp = health(s.srv);
      await sleep(100);
      const t1 = performance.now();
      expect(await ordinary(s.srv)).toBe(404);
      const ordinaryMs = performance.now() - t1;
      const h = await hp;
      const healthMs = performance.now() - t0;
      clearInterval(iv);
      expect(h).toEqual([503, { error: "Service Unavailable", refused: 0, missing: 1 }]);
      expect(healthMs).toBeGreaterThanOrEqual(1200);   // it did wait on the lock, about the whole wait
      expect(healthMs).toBeLessThan(4000);
      // r1 (review HIGH-1): the request finds the check running and waits for it — answered on the
      // check's verdict, not the last one; the wait is latency only (the timer below kept firing)
      expect(ordinaryMs).toBeGreaterThanOrEqual(900);
      expect(ordinaryMs).toBeLessThan(4000);
      expect(maxLag).toBeLessThan(400);                // no synchronous stall
      expect(s.logs.some((l) => l.includes("could not be checked"))).toBe(false);
      expect(s.conn.awaitingSeed).toBe(true);
    } finally {
      await w.release();
    }
    expect(await health(s.srv)).toEqual([200, { status: "ok" }]);
    expect(await tablesOf(s.conn)).toEqual(["log"]);
  }, 20000);
  test("the inspection's read: a lock released by a timer within the wait admits the seed (the timer can fire)", async () => {
    let held = false;
    const s = startMissing("busy-inspect", {
      [rt.SEED_INSPECT_TEST_HOOK]: () => { if (!held) { held = true; holdFor(s.file, 300); } },
    });
    exec(s.file, ["PRAGMA journal_mode = PERSIST", ...CLEAN_DDL]);   // a -journal stays: the locking read path
    const t0 = performance.now();
    expect(await health(s.srv)).toEqual([200, { status: "ok" }]);
    expect(performance.now() - t0).toBeLessThan(2500);
    expect(held).toBe(true);
  }, 20000);
  test("the real connection's catalogue read (admitSeed): a lock taken at the open and released by a timer within the wait admits the seed", async () => {
    let held = false;
    const s = startMissing("busy-admit", {
      [rt.SEED_ADMIT_TEST_HOOK]: (desc, phase) => { if (phase === "opened" && !held) { held = true; holdFor(s.file, 300); } },
    });
    exec(s.file, ["PRAGMA journal_mode = DELETE", ...CLEAN_DDL]);
    const t0 = performance.now();
    expect(await health(s.srv)).toEqual([200, { status: "ok" }]);
    expect(performance.now() - t0).toBeLessThan(2500);
    expect(held).toBe(true);
    expect(await tablesOf(s.conn)).toEqual(["log"]);
  }, 20000);
  test("before any check completed, and while the server refuses, a request still waits for the running check", async () => {
    const root = freshDir("wait-unchecked");
    const file = join(root, "app.db");
    exec(file, CLEAN_DDL);   // present: asked through host.tenantRelations, slowly
    let calls = 0;
    const host = { root, log: () => {}, respond: plainRespond, tenantRelations: async () => { calls++; await sleep(200); return ["inv"]; } };
    const conn = rt.connection(host, { ...REF });
    const srv = rt.server(host, [], [conn]);
    const first = ordinary(srv);             // starts the first check
    await sleep(20);
    expect(await ordinary(srv)).toBe(503);   // nothing has passed yet: it waits, and is refused
    expect(await first).toBe(503);
    const hp = health(srv);                  // re-checks while refusing
    await sleep(20);
    expect(await ordinary(srv)).toBe(503);
    expect((await hp)[0]).toBe(503);
    expect(calls).toBe(2);
  });
});

// r1 (PR #2262 review HIGH-1) — a request that finds a check running is NOT answered on the last
// verdict. `check()` re-asks every connection, the admitted ones too, and while any referenced
// database is still missing nothing is latched — so a running check can be the one that refuses a
// database ALREADY serving rows. The reverted fast path answered such a request 404 (admitted) for the
// whole check while a route reading A got its tenant row; #2256 r2 (and now) answers 503.
// SPEC §14.8.10 item (3): "While any is outside the set, or a database cannot be inspected, the
// server SHALL NOT serve".
describe("r1 (HIGH-1): a request during a running check waits for its verdict — an admitted database the check refuses is not served", () => {
  test("A clean + B missing; A gains a tenant table; B seeded under BEGIN EXCLUSIVE: requests during the check answer 503, the loop stays free", async () => {
    const root = freshDir("adm-during");
    const fA = join(root, "a.db");
    const fB = join(root, "b.db");
    exec(fA, CLEAN_DDL);
    const logs = [];
    const host = { root, log: (l) => logs.push(l), respond: plainRespond, seedBusyWaitMs: 3000 };
    const A = rt.connection(host, { ...REF, target: "./a.db" });
    const B = rt.connection(host, { ...REF, target: "./b.db" });
    const srv = rt.server(host, [], [A, B]);
    expect(await ordinary(srv)).toBe(404);   // A passes, B is marked missing: ordinary requests serve
    expect(B.awaitingSeed).toBe(true);
    exec(fA, ["CREATE TABLE inv (id INTEGER, tenant_id TEXT)", "INSERT INTO inv VALUES (1, 'tenant-1-secret')"]);
    const b = new Database(fB);
    b.exec("PRAGMA journal_mode = DELETE");
    b.exec("CREATE TABLE items (a INTEGER)");
    b.exec("BEGIN EXCLUSIVE");
    b.exec("INSERT INTO items VALUES (1)");
    let released = false;
    const release = () => { if (!released) { released = true; b.exec("COMMIT"); b.close(); } };
    try {
      let last = performance.now();
      let maxLag = 0;
      const iv = setInterval(() => { const n = performance.now(); maxLag = Math.max(maxLag, n - last - 5); last = n; }, 5);
      const starter = ordinary(srv);   // B is there now: this request runs the check (A refused, B waits)
      await sleep(100);
      const during = ordinary(srv);
      await sleep(500);
      const later = ordinary(srv);
      setTimeout(release, 400);        // the seeder commits within the inspection's wait
      const got = await Promise.all([starter, during, later]);
      clearInterval(iv);
      expect(got).toEqual([503, 503, 503]);
      expect(maxLag).toBeLessThan(400);
    } finally {
      release();
    }
    expect(logs.filter((l) => l.includes("E-DEPLOY-DB-TENANT-UNDECLARED") && l.includes("`inv`")).length).toBe(1);
    expect(await ordinary(srv)).toBe(503);
    const [hs, hb] = await health(srv);
    expect([hs, hb.refused]).toEqual([503, 1]);
  }, 20000);
});

// ---------------------------------------------------------------------------
// Item 4 (#2256 review-r2 NIT, "unverified") — closing the real connection `admitSeed` opened but
// did NOT adopt must not write to the file. Measured (Bun 1.4.3): when it is the last connection on a
// WAL file whose `-wal` is non-empty (a writer that crashed before its checkpoint), its close
// checkpoints the WAL into the main file and deletes `-wal` / `-shm` (a.db 4096 → 8192 bytes, new
// bytes) — a write to a file that has not passed the tenant gate. Now a read-only connection holds
// the file across that close (SQLite checkpoints on close only when no other connection is open, and
// a read-only connection never checkpoints), so the file and its `-wal` are left as they were.
// ---------------------------------------------------------------------------
const CRASHER = `import { Database } from "bun:sqlite";
const d = new Database(process.argv[2]);
d.exec("PRAGMA journal_mode = WAL");
d.exec("PRAGMA wal_autocheckpoint = 0");
d.exec("CREATE TABLE log (a INTEGER)");
d.exec("INSERT INTO log (a) VALUES (1)");
process.kill(process.pid, "SIGKILL");
`;
// appends to an existing WAL database without checkpointing, then dies (a crashed writer): the main
// file is not touched, only its -wal grows
const APPENDER = `import { Database } from "bun:sqlite";
const d = new Database(process.argv[2]);
d.exec("PRAGMA wal_autocheckpoint = 0");
d.exec("CREATE TABLE inv (id INTEGER, tenant_id TEXT)");
process.kill(process.pid, "SIGKILL");
`;
function crashedWal(file, source = CRASHER) {
  const script = join(freshDir("crasher"), "crash.mjs");
  writeFileSync(script, source);
  Bun.spawnSync([process.execPath, script, file]);
}
describe("item 4: a real connection that is not adopted is closed without checkpointing the -wal", () => {
  // The non-adopted close that follows a READ on the real connection: between the passing inspection
  // and the real connection's catalogue read, a writer that then crashed appended a tenant table to the
  // -wal (the main file, and so its print, unchanged). The real connection reads it and is refused.
  test("a tenant table appended to the -wal after the inspection: refused, and the main file, -wal and -shm are left as they were", async () => {
    let appended = false;
    let s = null;
    let before = null;
    s = startMissing("noadopt-wal", {
      [rt.SEED_ADMIT_TEST_HOOK]: (desc, phase) => {
        if (phase === "opened" && !appended) {
          appended = true;
          crashedWal(s.file, APPENDER);
          before = { listing: listing(s.root), main: sum(s.file), wal: sum(s.file + "-wal") };
        }
      },
    });
    crashedWal(s.file);   // a clean seed whose rows are still in its -wal
    expect(statSync(s.file + "-wal").size).toBeGreaterThan(0);
    const [hs, hb] = await health(s.srv);
    expect([hs, hb.refused, hb.missing]).toEqual([503, 1, 0]);   // the real connection read the tenant table
    expect(appended).toBe(true);
    expect(s.logs.some((l) => l.includes("E-DEPLOY-DB-TENANT-UNDECLARED") && l.includes("`inv`"))).toBe(true);
    expect(s.conn.awaitingSeed).toBe(true);
    await sleep(50);   // a Bun.SQL close settles asynchronously
    expect(listing(s.root)).toBe(before.listing);   // -wal / -shm not deleted
    expect(sum(s.file)).toBe(before.main);          // nothing checkpointed into the main file
    expect(sum(s.file + "-wal")).toBe(before.wal);
  });
  test("a crashed-WAL seed whose admission is abandoned right after the open: main file, -wal and -shm unchanged", async () => {
    let bumped = false;
    let s = null;
    s = startMissing("noadopt-open", {
      // after the open, the path no longer matches the print that passed (a touch): not adopted, closed
      [rt.SEED_ADMIT_TEST_HOOK]: (desc, phase) => { if (phase === "opened" && !bumped) { bumped = true; utimesSync(s.file, new Date(), new Date(Date.now() + 5000)); } },
    });
    crashedWal(s.file);
    expect(statSync(s.file + "-wal").size).toBeGreaterThan(0);
    const before = listing(s.root);
    const main = sum(s.file);
    const wal = sum(s.file + "-wal");
    expect(await health(s.srv)).toEqual([503, { error: "Service Unavailable", refused: 0, missing: 1 }]);
    expect(bumped).toBe(true);
    await sleep(50);
    expect(listing(s.root)).toBe(before);
    expect(sum(s.file)).toBe(main);
    expect(sum(s.file + "-wal")).toBe(wal);
    // the next check admits it and serves the WAL's rows
    expect(await health(s.srv)).toEqual([200, { status: "ok" }]);
    expect(await rt.query(s.conn, "all", rt.sqlText(["SELECT a FROM log"]), [], [])).toEqual([{ a: 1 }]);
  });
  test("a rollback-journal seed abandoned after the open: nothing is created beside it, bytes unchanged", async () => {
    let bumped = false;
    const s = startMissing("noadopt-delete", {
      [rt.SEED_ADMIT_TEST_HOOK]: (desc, phase) => { if (phase === "opened" && !bumped) { bumped = true; utimesSync(s.file, new Date(), new Date(Date.now() + 5000)); } },
    });
    exec(s.file, ["PRAGMA journal_mode = DELETE", ...CLEAN_DDL]);
    const main = sum(s.file);
    expect(await health(s.srv)).toEqual([503, { error: "Service Unavailable", refused: 0, missing: 1 }]);
    await sleep(20);
    expect(readdirSync(s.root).sort()).toEqual(["app.db"]);
    expect(sum(s.file)).toBe(main);
  });
});
