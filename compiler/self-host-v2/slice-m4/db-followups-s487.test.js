// db-followups-s487.test.js — s487-db-followups: the review follow-ups of PR #2251 (SQLite
// ownership / data root) on the bootstrap runtime (slice-m1/runtime/server-runtime.js).
//
// Everything below RUNS against real SQLite files (Bun.SQL, the default host — no injected
// `connect`) in temp dirs under TMPDIR. The runtime is driven directly (rt.connection / rt.server /
// rt.envelope / rt.query), so no program is compiled here.
import { describe, test, expect, afterAll } from "bun:test";
import { join } from "node:path";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
