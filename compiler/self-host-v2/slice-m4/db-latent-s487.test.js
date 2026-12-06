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
