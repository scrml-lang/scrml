// health-route-s488.test.js — lane s488-rulings-a, ruling Q2
// (ruling:user-voice-scrml.md-S488-s487-qs-your-recs): the bootstrap server's `/_scrml/health`
// route (slice-m1/runtime/server-runtime.js `server`).
//
// Governing text. SPEC §47.14 "Health route." (Amendment S488): "Every emitted server SHALL answer
// `GET /_scrml/health` with a JSON body, whether or not it opens a database: `200` with
// `status: "ok"` while it serves, and `503` with `status: "unavailable"` and the non-negative
// integer members `missing` and `refused` while a §47.14 or §14.8.10 condition holds … SHALL NOT
// name a path, a database or a relation."
//
// Red on base (5caa33734): a server with no database answered 404, and the 503 body was
// `{ error: "Service Unavailable", refused, missing }` (no `status`).

import { describe, test, expect } from "bun:test";
import { join } from "node:path";

const srt = () => import(join(import.meta.dir, "..", "slice-m1", "runtime", "server-runtime.js"));
const INT = { defs: [], root: { k: "int" } };
const ROUTE = { path: "/_scrml/call/1", params: [], result: INT, error: null };
const bag = (h) => { const m = new Map(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v])); return { get: (n) => m.get(n.toLowerCase()) ?? null }; };
const get = (path) => ({ url: "http://localhost" + path, method: "GET", headers: bag({}), text: async () => "" });
const post = (path) => ({ url: "http://localhost" + path, method: "POST", headers: bag({ "Content-Type": "application/json", "X-CSRF-Token": "t", Cookie: "scrml_csrf=t" }), text: async () => "[]" });
const respond = (status, headers, body) => ({ status, headers, text: async () => body ?? "" });
const read = async (r) => [r.status, JSON.parse(await r.text())];

describe("Q2 — `/_scrml/health` on every emitted server", () => {
  test("a server that opens no database answers 200 `{ status: \"ok\" }` (was 404)", async () => {
    const s = await srt();
    const srv = s.server({ respond }, [s.route(ROUTE, async () => 7)]);
    const h = await srv.fetch(get("/_scrml/health"));
    expect(await read(h)).toEqual([200, { status: "ok" }]);
    expect(h.headers["Content-Type"]).toBe("application/json");
    // the program's own routes are unchanged
    expect((await srv.fetch(post(ROUTE.path))).status).toBe(200);
  });

  test("a server with no routes at all answers it too", async () => {
    const s = await srt();
    const srv = s.server({ respond }, []);
    expect(await read(await srv.fetch(get("/_scrml/health")))).toEqual([200, { status: "ok" }]);
  });

  test("a refused database: 503 `status: \"unavailable\"` with integer counts, naming no relation or database", async () => {
    const s = await srt();
    const { SQL } = await import("bun");
    const sql = new SQL(":memory:");
    await sql.unsafe("CREATE TABLE orders_secret (id INTEGER, tenant_id INTEGER)");
    const host = { connect: () => sql, log: () => {}, respond };
    const conn = s.connection(host, { driver: "sqlite", target: "./private-app.db", file: "app.scrml" });
    const srv = s.server(host, [s.route(ROUTE, async () => 7)], [conn]);
    const h = await srv.fetch(get("/_scrml/health"));
    const [status, body] = await read(h);
    expect(status).toBe(503);
    expect(body).toEqual({ status: "unavailable", missing: 0, refused: 1 });
    for (const k of ["missing", "refused"]) expect(Number.isInteger(body[k]) && body[k] >= 0).toBe(true);
    const raw = JSON.stringify(body);
    for (const leak of ["orders_secret", "private-app", "app.scrml", "sqlite"]) expect(raw).not.toContain(leak);
    // fixed in place: the health request re-checks, and answers 200
    await sql.unsafe("ALTER TABLE orders_secret RENAME COLUMN tenant_id TO org");
    expect(await read(await srv.fetch(get("/_scrml/health")))).toEqual([200, { status: "ok" }]);
  });
});
