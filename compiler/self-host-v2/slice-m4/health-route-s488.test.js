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

import { describe, test, expect, afterAll } from "bun:test";
import { join } from "node:path";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { expectHealth } from "./health-pin.js";

const srt = () => import(join(import.meta.dir, "..", "slice-m1", "runtime", "server-runtime.js"));
const INT = { defs: [], root: { k: "int" } };
const ROUTE = { path: "/_scrml/call/1", params: [], result: INT, error: null };
const bag = (h) => { const m = new Map(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v])); return { get: (n) => m.get(n.toLowerCase()) ?? null }; };
const get = (path, method = "GET") => ({ url: "http://localhost" + path, method, headers: bag({}), text: async () => "" });
const post = (path) => ({ url: "http://localhost" + path, method: "POST", headers: bag({ "Content-Type": "application/json", "X-CSRF-Token": "t", Cookie: "scrml_csrf=t" }), text: async () => "[]" });
const respond = (status, headers, body) => ({ status, headers, text: async () => body ?? "" });
const read = async (r) => [r.status, JSON.parse(await r.text())];

describe("Q2 — `/_scrml/health` on every emitted server", () => {
  test("a server that opens no database answers 200 `{ status: \"ok\" }` (was 404)", async () => {
    const s = await srt();
    const srv = s.server({ respond }, [s.route(ROUTE, async () => 7)]);
    const h = await srv.fetch(get("/_scrml/health"));
    expectHealth(await read(h), 200, { status: "ok" });
    expect(h.headers["Content-Type"]).toBe("application/json");
    // the program's own routes are unchanged
    expect((await srv.fetch(post(ROUTE.path))).status).toBe(200);
  });

  test("a server with no routes at all answers it too", async () => {
    const s = await srt();
    const srv = s.server({ respond }, []);
    expectHealth(await read(await srv.fetch(get("/_scrml/health"))), 200, { status: "ok" });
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
    expectHealth([status, body], 503, { status: "unavailable", missing: 0, refused: 1 }, ["orders_secret", "private-app", "app.scrml"]);
    // fixed in place: the health request re-checks, and answers 200
    await sql.unsafe("ALTER TABLE orders_secret RENAME COLUMN tenant_id TO org");
    expectHealth(await read(await srv.fetch(get("/_scrml/health"))), 200, { status: "ok" });
  });
});

// s488-rulings-a r1 (PA ruling on the #2319 review LOW-2): the route answers `GET` and `HEAD` only.
// `HEAD` is `GET`'s status and headers with no body (RFC 9110 §9.3.2); any other method is `405`
// with the fixed body every 405 of this server carries and `Allow: GET, HEAD` (RFC 9110 §15.5.6),
// whether the server is healthy or not — and a refused method runs no tenant check.
// Red on the r0 build: POST / DELETE / PUT were answered 200 `{ status: "ok" }`.
describe("Q2 r1 — `/_scrml/health` answers GET and HEAD; other methods are 405", () => {
  const FIXED405 = { error: "Method Not Allowed" };
  test("HEAD: GET's status and headers, no body", async () => {
    const s = await srt();
    const srv = s.server({ respond }, [s.route(ROUTE, async () => 7)]);
    const h = await srv.fetch(get("/_scrml/health", "HEAD"));
    expect(h.status).toBe(200);
    expect(h.headers["Content-Type"]).toBe("application/json");
    // s488-rulings-a-fu (LOW-B): the length of the body GET sends
    const g = await srv.fetch(get("/_scrml/health"));
    expect(h.headers["Content-Length"]).toBe(String(Buffer.byteLength(await g.text(), "utf8")));
    expect(await h.text()).toBe("");
  });
  test("POST, PUT, DELETE, PATCH, OPTIONS: 405, `Allow: GET, HEAD`, the fixed body", async () => {
    const s = await srt();
    const srv = s.server({ respond }, [s.route(ROUTE, async () => 7)]);
    for (const m of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS"]) {
      const h = await srv.fetch(get("/_scrml/health", m));
      expect(h.status, m).toBe(405);
      expect(h.headers.Allow, m).toBe("GET, HEAD");
      expect(JSON.parse(await h.text()), m).toEqual(FIXED405);
    }
  });
  test("a refused database: HEAD is 503 with no body; POST is still 405 and runs no check", async () => {
    const s = await srt();
    const { SQL } = await import("bun");
    const sql = new SQL(":memory:");
    await sql.unsafe("CREATE TABLE orders_secret (id INTEGER, tenant_id INTEGER)");
    let asked = 0;
    const host = { connect: () => { asked++; return sql; }, log: () => {}, respond };
    const conn = s.connection(host, { driver: "sqlite", target: "./private-app.db", file: "app.scrml" });
    const srv = s.server(host, [s.route(ROUTE, async () => 7)], [conn]);
    const p = await srv.fetch(get("/_scrml/health", "POST"));
    expect([p.status, JSON.parse(await p.text())]).toEqual([405, FIXED405]);
    expect(asked).toBe(0);
    const h = await srv.fetch(get("/_scrml/health", "HEAD"));
    expect(h.status).toBe(503);
    expect(await h.text()).toBe("");
  });
});

// s488-rulings-a-fu (#2319 r1 review LOW-B): `HEAD` carries the headers `GET` carries, its
// `Content-Length` included (RFC 9110 §8.6: on HEAD, "the size of the selected representation …
// that would have been sent" for GET). Pinned over a REAL `Bun.serve` host (the runtime's default
// `respond`, a WinterCG `Response`), healthy and unhealthy, since a fake `respond` cannot show the
// length the host puts on the wire. Red on the r1 build: HEAD answered `Content-Length: 0`.
describe("Q2 fu — HEAD over a real Bun server: GET's headers, Content-Length included", () => {
  // The runtime's default `respond` builds `new globalThis.Response(…)`. In a shared test process an
  // earlier file may leave a DOM shim's `Response` there (the hook's shards do), which is not the
  // host's; the test puts Bun's own class back for its duration (taken from a response `Bun.fetch`
  // makes), so it measures the default `respond` over the real host.
  const over = async (srv, fn) => {
    const was = globalThis.Response;
    globalThis.Response = (await Bun.fetch("data:,x")).constructor;
    const b = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (req) => srv.fetch(req) });
    try { return await fn("http://127.0.0.1:" + b.port + "/_scrml/health"); } finally { b.stop(true); globalThis.Response = was; }
  };
  const both = async (url) => {
    const g = await Bun.fetch(url);
    const gBody = await g.text();
    const h = await Bun.fetch(url, { method: "HEAD" });
    return { g, gBody, h, hBody: await h.text() };
  };
  const sameHeaders = (g, h) => {
    const pick = (r) => Object.fromEntries([...r.headers].filter(([k]) => k !== "date"));
    expect(pick(h)).toEqual(pick(g));
  };
  test("healthy: 200, the same headers (Content-Length = GET's body length), no body", async () => {
    const s = await srt();
    const srv = s.server({}, [s.route(ROUTE, async () => 7)]);
    await over(srv, async (url) => {
      const { g, gBody, h, hBody } = await both(url);
      expect([g.status, h.status]).toEqual([200, 200]);
      expect(Number(g.headers.get("content-length"))).toBe(Buffer.byteLength(gBody, "utf8"));
      expect(Number(g.headers.get("content-length"))).toBeGreaterThan(0);
      expect(h.headers.get("content-length")).toBe(g.headers.get("content-length"));
      sameHeaders(g, h);
      expect(hBody).toBe("");
    });
  });
  test("a refused database: 503, the same headers (Content-Length = GET's body length), no body", async () => {
    const s = await srt();
    const { SQL } = await import("bun");
    const sql = new SQL(":memory:");
    await sql.unsafe("CREATE TABLE orders_secret (id INTEGER, tenant_id INTEGER)");
    const host = { connect: () => sql, log: () => {} };
    const conn = s.connection(host, { driver: "sqlite", target: "./private-app.db", file: "app.scrml" });
    const srv = s.server(host, [s.route(ROUTE, async () => 7)], [conn]);
    await over(srv, async (url) => {
      const { g, gBody, h, hBody } = await both(url);
      expect([g.status, h.status]).toEqual([503, 503]);
      expect(Number(g.headers.get("content-length"))).toBe(Buffer.byteLength(gBody, "utf8"));
      expect(h.headers.get("content-length")).toBe(g.headers.get("content-length"));
      sameHeaders(g, h);
      expect(hBody).toBe("");
    });
  });
});

// s488-rulings-a r1 (PA ruling on the #2319 review LOW-3): `scrml-boot dev` serves a program with
// no server module itself — before, it answered every `/_scrml/` path that is not a client asset with
// 404 "this program has no server functions", the health route included. Now the health route is
// answered as a server with no routes and no database answers it (the runtime's `server`). The real
// CLI, in a subprocess; `Bun.fetch`, not the global `fetch` (the test preload's DOM fetch applies a
// browser's same-origin policy).
describe("Q2 r1 — `scrml-boot dev`, a program with no server module", () => {
  const dirs = [];
  afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
  test("answers `/_scrml/health` 200 `{ status: \"ok\" }`; other `/_scrml/` paths stay 404", async () => {
    const CLI = join(import.meta.dir, "..", "..", "..", "scripts", "scrml-boot.ts");
    const dir = mkdtempSync(join(tmpdir(), "s488-health-dev-"));
    dirs.push(dir);
    writeFileSync(join(dir, "app.scrml"), "<program>\n    <main><p>hi</p></main>\n</program>\n");
    const p = Bun.spawn([process.execPath, CLI, "dev", join(dir, "app.scrml"), "--port", "0"], {
      env: { ...process.env, NO_COLOR: "1" }, stdout: "pipe", stderr: "pipe",
    });
    const reader = p.stderr.getReader();
    let log = "";
    const until = async (re) => {
      const end = Date.now() + 120000;
      while (!re.test(log)) {
        if (Date.now() > end) throw new Error("dev server: timed out waiting for " + re + "\n" + log);
        const { value, done } = await reader.read();
        if (done) throw new Error("dev server exited:\n" + log);
        log += new TextDecoder().decode(value);
      }
    };
    try {
      await until(/scrml-boot dev: http:\/\/127\.0\.0\.1:\d+\//);
      const port = log.match(/scrml-boot dev: http:\/\/127\.0\.0\.1:(\d+)\//)[1];
      expect(log).not.toContain("✗");
      const base = "http://127.0.0.1:" + port;
      const h = await Bun.fetch(base + "/_scrml/health");
      expectHealth([h.status, await h.json()], 200, { status: "ok" });
      expect(h.headers.get("content-type")).toBe("application/json");
      expect((await Bun.fetch(base + "/_scrml/health", { method: "POST" })).status).toBe(405);
      expect((await Bun.fetch(base + "/_scrml/call/1", { method: "POST" })).status).toBe(404);
    } finally {
      p.kill();
      await p.exited;
    }
  }, 180000);
});

// s488-rulings-a-fu (#2319 r1 review LOW-A): before any successful compile there is no program to
// serve, so `scrml-boot dev` answers `/_scrml/health` 503 (SPEC §47.14 "Health route.": a
// development server "before its first successful compile … SHALL answer it `503` with
// `status: "unavailable"` and `missing` and `refused` both `0`"), whatever server module the
// program would have; the first successful compile turns it to 200. The real CLI in a subprocess:
// the file starts broken (a BigInt literal, E-BIGINT-NOT-IN-SCRML), then is fixed in place and the
// dev server's watch rebuilds it. Red on the r1 build: the broken start answered 200 `{ status: "ok" }`.
describe("Q2 fu — `scrml-boot dev` before its first successful compile", () => {
  const dirs = [];
  afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
  test("first compile fails: 503 `unavailable` (HEAD 503, POST 405); fix the file: 200 `ok`", async () => {
    const CLI = join(import.meta.dir, "..", "..", "..", "scripts", "scrml-boot.ts");
    const dir = mkdtempSync(join(tmpdir(), "s488-health-dev-fail-"));
    dirs.push(dir);
    const file = join(dir, "app.scrml");
    writeFileSync(file, "<program>\n    let <x:int=0/>\n    @x = 10n;\n    <main><p>hi</p></main>\n</program>\n");
    const p = Bun.spawn([process.execPath, CLI, "dev", file, "--port", "0"], {
      env: { ...process.env, NO_COLOR: "1" }, stdout: "pipe", stderr: "pipe",
    });
    const reader = p.stderr.getReader();
    let log = "";
    const until = async (re) => {
      const end = Date.now() + 120000;
      while (!re.test(log)) {
        if (Date.now() > end) throw new Error("dev server: timed out waiting for " + re + "\n" + log);
        const { value, done } = await reader.read();
        if (done) throw new Error("dev server exited:\n" + log);
        log += new TextDecoder().decode(value);
      }
    };
    try {
      await until(/scrml-boot dev: http:\/\/127\.0\.0\.1:\d+\//);
      expect(log).toContain("E-BIGINT-NOT-IN-SCRML");
      expect(log).toContain("✗ start: compile failed");
      const port = log.match(/scrml-boot dev: http:\/\/127\.0\.0\.1:(\d+)\//)[1];
      const health = "http://127.0.0.1:" + port + "/_scrml/health";
      const g = await Bun.fetch(health);
      const gBody = await g.text();
      expectHealth([g.status, JSON.parse(gBody)], 503, { status: "unavailable", missing: 0, refused: 0 }, [dir, "app"]);
      expect(g.headers.get("content-type")).toBe("application/json");
      const h = await Bun.fetch(health, { method: "HEAD" });
      expect(h.status).toBe(503);
      expect(h.headers.get("content-length")).toBe(String(Buffer.byteLength(gBody, "utf8")));
      expect(await h.text()).toBe("");
      const post = await Bun.fetch(health, { method: "POST" });
      expect(post.status).toBe(405);
      expect(post.headers.get("allow")).toBe("GET, HEAD");
      // fixed in place: the watch rebuilds, and the route answers as the program's
      writeFileSync(file, "<program>\n    let <x:int=0/>\n    @x = 10;\n    <main><p>hi</p></main>\n</program>\n");
      await until(/✓ changed /);
      const ok = await Bun.fetch(health);
      expectHealth([ok.status, await ok.json()], 200, { status: "ok" });
    } finally {
      p.kill();
      await p.exited;
    }
  }, 240000);

  // s488-rulings-a-fu r1 (#2323 review NIT): the same before a program WITH a server module — its
  // first compile fails, so there is no server to ask, and the route is 503 as above; fixed in place,
  // the program's own server (it opens its database: the runtime's DEVELOPMENT notice) answers 200.
  // Measured, not a mutation kill: the review's B1 (dropping `|| current.server` from the guard)
  // still survives — the guard's second clause is reached only while a successful build's server
  // module is being loaded (`current` set, `server` not yet), and a module that fails to load ends
  // `scrml-boot dev` (an internal error, exit) rather than leaving that state to be asked.
  test("a program with a server module whose first compile fails: 503; fixed, its own server answers 200", async () => {
    const CLI = join(import.meta.dir, "..", "..", "..", "scripts", "scrml-boot.ts");
    const dir = mkdtempSync(join(tmpdir(), "s488-health-dev-srv-"));
    dirs.push(dir);
    const file = join(dir, "app.scrml");
    const SQ = "?" + "{";
    const prog = (lit) => `<program db="./data/app.db">
    type E:enum = { QueryFailed(message: string), ConstraintViolation(field: string), ConnectionLost }
    function setup()! E {
        ${SQ}\`CREATE TABLE IF NOT EXISTS log (a INTEGER)\`}.run();
        return ${lit};
    }
    let <r:int=0/>
    <main>
        <button onclick={ @r = setup() !{ _ :> 0, }; }>s\${@r}</button>
    </main>
</program>
`;
    writeFileSync(file, prog("1n"));
    const p = Bun.spawn([process.execPath, CLI, "dev", file, "--port", "0"], {
      env: { ...process.env, NO_COLOR: "1" }, stdout: "pipe", stderr: "pipe",
    });
    const reader = p.stderr.getReader();
    let log = "";
    const until = async (re) => {
      const end = Date.now() + 120000;
      while (!re.test(log)) {
        if (Date.now() > end) throw new Error("dev server: timed out waiting for " + re + "\n" + log);
        const { value, done } = await reader.read();
        if (done) throw new Error("dev server exited:\n" + log);
        log += new TextDecoder().decode(value);
      }
    };
    try {
      await until(/scrml-boot dev: http:\/\/127\.0\.0\.1:\d+\//);
      expect(log).toContain("E-BIGINT-NOT-IN-SCRML");
      expect(log).toContain("✗ start: compile failed");
      const port = log.match(/scrml-boot dev: http:\/\/127\.0\.0\.1:(\d+)\//)[1];
      const health = "http://127.0.0.1:" + port + "/_scrml/health";
      const g = await Bun.fetch(health);
      const gBody = await g.text();
      expectHealth([g.status, JSON.parse(gBody)], 503, { status: "unavailable", missing: 0, refused: 0 }, [dir, "app", "data"]);
      const h = await Bun.fetch(health, { method: "HEAD" });
      expect(h.status).toBe(503);
      expect(await h.text()).toBe("");
      expect(log).not.toContain("DEVELOPMENT build");
      writeFileSync(file, prog("1"));
      await until(/✓ changed /);
      // the program's server was loaded (it prints the DEVELOPMENT notice when it is made)
      expect(log).toContain("DEVELOPMENT build");
      const ok = await Bun.fetch(health);
      expectHealth([ok.status, await ok.json()], 200, { status: "ok" });
    } finally {
      p.kill();
      await p.exited;
    }
  }, 240000);
});
