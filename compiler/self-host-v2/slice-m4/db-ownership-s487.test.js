// db-ownership-s487.test.js — s487-db-ownership: SQLite ownership on the bootstrap (SPEC §8.1.1,
// with the §47.14 data root). Closes the shapes of g-boot-sqlite-ownership-creation-unprinted-s473
// that the printer and the runtime can decide.
//
// The governing sentences (SPEC §8.1.1 "Creation"):
//   "Only an owning file's handle SHALL create a SQLite database file. An owning handle opens when
//    its module loads. When it creates the file, it SHALL say so in one line on standard error,
//    naming the absolute path, the `db=` / `src=` value and the declaring file. Every other handle
//    is *referencing*. A referencing handle SHALL NOT create the file and SHALL NOT open it when its
//    module loads. It opens on first use (its first query or method call), so the order in which
//    modules load never decides whether it finds the file. When the file is still missing at that
//    point, that use SHALL fail loudly, naming the resolved absolute path, the `db=` / `src=` value
//    and the declaring file. An empty stand-in database is never created."
// and §47.14 "Data root": "At runtime the program SHALL resolve each recorded relative path against
//    ONE data root: the `SCRML_DATA_DIR` environment variable when it is set, otherwise the recorded
//    project root." · "No creation outside the data root. When `SCRML_DATA_DIR` is set, an owning
//    handle whose file is missing SHALL NOT create it at a path outside `SCRML_DATA_DIR`."
//
// Before this lane (base 08db0808d): analyze computed `Db.owner` and print-server.scrml dropped it;
// server-runtime.js `connectWith` opened `new SQL("sqlite://…")` for EVERY handle, so a referencing
// handle whose file was missing got a fresh 0-byte database and its query "succeeded" against it.
//
// Everything below RUNS: the server artifact is printed by print-server.scrml, loaded, and opens a
// real SQLite file (Bun.SQL, the default host — no injected `connect`) in a temp dir under TMPDIR.

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { join } from "node:path";
import { chmodSync, copyFileSync, existsSync, mkdtempSync, mkdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { Database } from "bun:sqlite";
import { compile, artifacts, loadServer, post, pathOf, plainRespond } from "./server-artifact-harness.js";
import * as rt from "../slice-m1/runtime/server-runtime.js";

const RUNTIME_DIR = join(import.meta.dir, "..", "slice-m1", "runtime");
const SQ = "?" + "{";
const E = "    type E:enum = { QueryFailed(message: string), ConstraintViolation(field: string), ConnectionLost }\n";

// OWNS ./data/app.db: a query in it creates a table there (§8.1.1 "Ownership").
const OWNER = `<program db="./data/app.db">
${E}
    function setup()! E {
        ${SQ}\`CREATE TABLE IF NOT EXISTS log (a INTEGER)\`}.run();
        return 1;
    }
    function add(a: int)! E {
        ${SQ}\`INSERT INTO log (a) VALUES (\${a})\`}.run();
        return 1;
    }
    let <r:int=0/>
    <main>
        <button onclick={ @r = setup() !{ _ :> 0, }; }>s</button>
        <button onclick={ @r = add(1) !{ _ :> 0, }; }>a</button>
    </main>
</program>
`;

// REFERENCES ./app.db: no CREATE TABLE, no <schema>. `ping` is a server function that never
// touches the database (s487 r1: it serves while the referenced database is missing, §47.14).
const REFERENCER = `<program db="./app.db">
${E}
    server function ping() -> int {
        return 7;
    }
    function count()! E {
        const row = ${SQ}\`SELECT count(*) AS n FROM log\`}.get();
        return 1;
    }
    function add(a: int)! E {
        ${SQ}\`INSERT INTO log (a) VALUES (\${a})\`}.run();
        return 1;
    }
    let <r:int=0/>
    <main>
        <button onclick={ @r = count() !{ _ :> 0, }; }>c</button>
        <button onclick={ @r = add(1) !{ _ :> 0, }; }>a</button>
        <button onclick={ @r = ping() !{ _ :> 0, }; }>p</button>
    </main>
</program>
`;

const scratch = [];
afterAll(() => { for (const d of scratch) rmSync(d, { recursive: true, force: true }); });
function freshDir(tag) {
  const d = mkdtempSync(join(tmpdir(), `s487-db-own-${tag}-`));
  scratch.push(d);
  return d;
}

let owner, referencer;
beforeAll(() => {
  owner = { core: compile(OWNER).core };
  owner.server = artifacts(owner.core).server;
  referencer = { core: compile(REFERENCER).core };
  referencer.server = artifacts(referencer.core).server;
}, 300000);

// Capture what the runtime writes to standard error (console.error) while `fn` runs.
async function capturingStderr(fn) {
  const lines = [];
  const was = console.error;
  console.error = (...a) => { lines.push(a.map(String).join(" ")); };
  try {
    const value = await fn();
    return { value, lines };
  } finally {
    console.error = was;
  }
}

// Load the artifact and build a server over the DEFAULT host (Bun.SQL), resolved against `root`.
async function serverAt(art, core, root, logs) {
  const mod = await loadServer(art.js, core);
  return mod.createServer({ root, log: (l) => logs.push(l), respond: plainRespond });
}

describe("compile time: the owner bit reaches the server artifact", () => {
  test("analyze decides ownership per declaring file (Core `Db.owner`)", () => {
    expect(owner.core.dbs.map((d) => d.owner)).toEqual([true]);
    expect(referencer.core.dbs.map((d) => d.owner)).toEqual([false]);
  });
  test("print-server prints it in each handle's desc", () => {
    expect(owner.server.refused).toEqual([]);
    expect(referencer.server.refused).toEqual([]);
    expect(owner.server.js).toMatch(/rt\.connection\(host\$, \{ driver: "sqlite", target: "\.\/data\/app\.db", file: "app\.scrml", owner: true \}\)/);
    expect(referencer.server.js).toMatch(/rt\.connection\(host\$, \{ driver: "sqlite", target: "\.\/app\.db", file: "app\.scrml", owner: false \}\)/);
  });
});

describe("run time: an OWNING handle (§8.1.1 Creation)", () => {
  test("the file is created when the module loads (createServer), with one stderr line naming the absolute path, the db= value and the declaring file", async () => {
    const root = freshDir("owner");
    const file = join(root, "data", "app.db");
    const logs = [];
    const { value: srv, lines } = await capturingStderr(() => serverAt(owner.server, owner.core, root, logs));
    // opened at load: no request has been made, and the file (and its directory) exist
    expect(existsSync(file)).toBe(true);
    const notices = lines.filter((l) => l.includes("created"));
    expect(notices.length).toBe(1);
    expect(notices[0]).toContain(file);
    expect(notices[0]).toContain('"./data/app.db"');
    expect(notices[0]).toContain("app.scrml");
    // and it works: the owner creates its table and writes
    expect((await post(srv, pathOf(owner.server.routes, "setup"), [])).status).toBe(200);
    expect((await post(srv, pathOf(owner.server.routes, "add"), [5])).status).toBe(200);
    const db = new Database(file, { readonly: true });
    try { expect(db.query("SELECT a FROM log").all()).toEqual([{ a: 5 }]); } finally { db.close(); }
  });
  test("an existing file is opened as it is, with no creation notice", async () => {
    const root = freshDir("owner-existing");
    mkdirSync(join(root, "data"));
    const file = join(root, "data", "app.db");
    const seed = new Database(file);
    seed.exec("CREATE TABLE log (a INTEGER)");
    seed.exec("INSERT INTO log (a) VALUES (7)");
    seed.close();
    const logs = [];
    const { value: srv, lines } = await capturingStderr(() => serverAt(owner.server, owner.core, root, logs));
    expect(lines.filter((l) => l.includes("created"))).toEqual([]);
    expect((await post(srv, pathOf(owner.server.routes, "add"), [8])).status).toBe(200);
    const db = new Database(file, { readonly: true });
    try { expect(db.query("SELECT a FROM log ORDER BY a").all()).toEqual([{ a: 7 }, { a: 8 }]); } finally { db.close(); }
  });
});

describe("run time: a REFERENCING handle (§8.1.1 Creation)", () => {
  // The USE itself: the host answers the tenant gate's catalogue question (host.tenantRelations), so
  // the request reaches the query and the query's first open is what meets the missing file.
  test("missing file: nothing is opened or created at load; the first use fails loudly (path, db= value, declaring file) and creates no file", async () => {
    const root = freshDir("ref-missing");
    const file = join(root, "app.db");
    const logs = [];
    const mod = await loadServer(referencer.server.js, referencer.core);
    const { value: srv, lines } = await capturingStderr(() =>
      mod.createServer({ root, log: (l) => logs.push(l), respond: plainRespond, tenantRelations: async () => [] }));
    expect(existsSync(file)).toBe(false);
    expect(lines.filter((l) => l.includes("created"))).toEqual([]);
    // §47.14: one startup error naming the path and the declaring file
    const startup = logs.filter((l) => l.includes("does not exist"));
    expect(startup.length).toBe(1);
    expect(startup[0]).toContain(file);
    expect(startup[0]).toContain("app.scrml");
    const res = await post(srv, pathOf(referencer.server.routes, "add"), [1]);
    // a `!` function: its envelope's open (txConnection) meets the missing file before BEGIN — never an
    // empty database's answer. s487-db-followups (g-boot-envelope-setup-failure-not-failable-s487,
    // SPEC §8.7): that is the failure of the body's query, `ConnectionLost`, propagated through the
    // function's error channel (§19.8.2) to the caller's `!{}` handler — not a host error. The wire
    // answer names no path (§19.8.4: the unit variant carries no driver text).
    expect(res.status).toBe(500);
    expect(res.json).toEqual({ __scrml_error: true, type: "E", variant: "ConnectionLost", data: {} });
    expect(res.text).not.toContain(root);
    expect(existsSync(file)).toBe(false);   // never an empty stand-in database
    const loud = logs.filter((l) => l.includes("database file not found"));
    expect(loud.length).toBeGreaterThan(0);
    for (const l of loud) {
      expect(l).toContain("database file not found: " + file);
      expect(l).toContain('"./app.db"');
      expect(l).toContain("app.scrml");
    }
  });
  test("existing file: it works", async () => {
    const root = freshDir("ref-existing");
    const file = join(root, "app.db");
    const seed = new Database(file);
    seed.exec("CREATE TABLE log (a INTEGER)");
    seed.close();
    const logs = [];
    const srv = await serverAt(referencer.server, referencer.core, root, logs);
    expect((await post(srv, pathOf(referencer.server.routes, "add"), [3])).status).toBe(200);
    expect((await post(srv, pathOf(referencer.server.routes, "count"), [])).status).toBe(200);
    const db = new Database(file, { readonly: true });
    try { expect(db.query("SELECT a FROM log").all()).toEqual([{ a: 3 }]); } finally { db.close(); }
  });
  test("fail closed: an owning program's desc WITHOUT `owner: true` (ownership unknown) does not create", async () => {
    const root = freshDir("own-unknown");
    const file = join(root, "data", "app.db");
    mkdirSync(join(root, "data"));   // the directory is there: only the ownership rule stops the create
    const js = owner.server.js.replace(", owner: true }", " }");
    expect(js).not.toBe(owner.server.js);
    const logs = [];
    const { value: srv, lines } = await capturingStderr(() => serverAt({ js }, owner.core, root, logs));
    expect(existsSync(file)).toBe(false);
    expect(lines.filter((l) => l.includes("created"))).toEqual([]);
    expect((await post(srv, pathOf(owner.server.routes, "setup"), [])).status).not.toBe(200);
    expect(existsSync(file)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// s487 r1 (review MED-1) — a missing REFERENCED database on the default host. SPEC §47.14
// "Referenced databases at startup": "its `/_scrml/health` route SHALL answer `503` until every one
// exists as a regular file (a directory at the path does not count) … The server keeps running so
// the database can be seeded into it, and each use of a still-missing database fails as §8.1.1
// requires." §14.8.10 item (3): the whole-server refusal is "the §47.14 referenced-database startup
// family, except that the WHOLE server refuses, because an undeclared tenant table fails open …
// where a missing database fails closed." And a seeded file is never served uninspected.
// ---------------------------------------------------------------------------
const GET = { method: "GET" };
async function health(srv) {
  const h = await post(srv, "/_scrml/health", [], GET);
  return [h.status, h.json];
}
function seed(file, ddl) {
  const db = new Database(file);
  for (const d of ddl) db.exec(d);
  db.close();
}
function rows(file) {
  const db = new Database(file, { readonly: true });
  try { return db.query("SELECT a FROM log ORDER BY a").all(); } finally { db.close(); }
}
describe("run time: a missing REFERENCED database is not a whole-server refusal (§47.14, §14.8.10 (3))", () => {
  test("missing: a route that never touches it serves (200); /_scrml/health answers 503 with counts only; each use fails per §8.1.1 and creates nothing", async () => {
    const root = freshDir("med1-missing");
    const file = join(root, "app.db");
    const logs = [];
    const srv = await serverAt(referencer.server, referencer.core, root, logs);
    const ping = await post(srv, pathOf(referencer.server.routes, "ping"), []);
    expect([ping.status, ping.json]).toEqual([200, 7]);
    expect(await health(srv)).toEqual([503, { error: "Service Unavailable", refused: 0, missing: 1 }]);
    const use = await post(srv, pathOf(referencer.server.routes, "add"), [1]);
    expect(use.status).toBe(500);
    expect(logs.some((l) => l.includes("database file not found: " + file))).toBe(true);
    expect(logs.some((l) => l.includes("E-DEPLOY-DB-TENANT-UNDECLARED"))).toBe(false);   // not a tenant finding
    expect(existsSync(file)).toBe(false);
    // the health body never names the path (the route is public)
    expect((await post(srv, "/_scrml/health", [], GET)).text).not.toContain(root);
  });
  test("seeded with a clean file: the next request inspects it first, then it is served; health 200", async () => {
    const root = freshDir("med1-clean");
    const file = join(root, "app.db");
    const logs = [];
    const srv = await serverAt(referencer.server, referencer.core, root, logs);
    expect((await post(srv, pathOf(referencer.server.routes, "add"), [1])).status).toBe(500);
    seed(file, ["CREATE TABLE log (a INTEGER)"]);
    expect((await post(srv, pathOf(referencer.server.routes, "add"), [2])).status).toBe(200);
    expect(rows(file)).toEqual([{ a: 2 }]);
    expect(await health(srv)).toEqual([200, { status: "ok" }]);
  });
  test("seeded with an undeclared tenant_id table: the WHOLE server answers 503 before any row of it is read or written", async () => {
    const root = freshDir("med1-tenant");
    const file = join(root, "app.db");
    const logs = [];
    const srv = await serverAt(referencer.server, referencer.core, root, logs);
    expect((await post(srv, pathOf(referencer.server.routes, "ping"), [])).status).toBe(200);
    seed(file, ["CREATE TABLE log (a INTEGER)", "INSERT INTO log (a) VALUES (1)", "CREATE TABLE orders (id INTEGER, tenant_id INTEGER)"]);
    // the first request after the seeding inspects it: a route that never touches it is refused too
    expect((await post(srv, pathOf(referencer.server.routes, "ping"), [])).status).toBe(503);
    expect((await post(srv, pathOf(referencer.server.routes, "add"), [9])).status).toBe(503);
    expect(rows(file)).toEqual([{ a: 1 }]);   // the write never ran
    const [hs, hb] = await health(srv);
    expect([hs, hb.refused, hb.missing]).toEqual([503, 1, 0]);
    expect(logs.filter((l) => l.includes("E-DEPLOY-DB-TENANT-UNDECLARED") && l.includes("`orders`")).length).toBe(1);
    // fixed in place: health re-checks, and it is served without a restart
    const db = new Database(file);
    db.exec("ALTER TABLE orders RENAME COLUMN tenant_id TO org");
    db.close();
    expect((await health(srv))[0]).toBe(200);
    expect((await post(srv, pathOf(referencer.server.routes, "add"), [3])).status).toBe(200);
    expect(rows(file)).toEqual([{ a: 1 }, { a: 3 }]);
  });
  test("a seeded file that has not been inspected yet is never used (the use fails; it is not opened)", () => {
    const root = freshDir("med1-race");
    const file = join(root, "app.db");
    const host = { root, log: () => {}, respond: plainRespond };
    const conn = rt.connection(host, { driver: "sqlite", target: "./app.db", file: "app.scrml", owner: false });
    rt.server(host, [], [conn]);
    expect(conn.awaitingSeed).toBe(true);
    seed(file, ["CREATE TABLE orders (id INTEGER, tenant_id INTEGER)"]);
    // between a request's admission and its use: the file is there, but uninspected
    expect(() => conn.open()).toThrow(/has not yet passed the tenant check/);
  });
  test("while its inspection is still running, a request already in flight cannot use it either", async () => {
    const root = freshDir("med1-inflight");
    const file = join(root, "app.db");
    let release;
    const held = new Promise((r) => { release = r; });
    // the host answers the catalogue question, slowly: the inspection is in progress until `release`
    const host = { root, log: () => {}, respond: plainRespond, tenantRelations: async () => { await held; return ["orders"]; } };
    const conn = rt.connection(host, { driver: "sqlite", target: "./app.db", file: "app.scrml", owner: false });
    const srv = rt.server(host, [], [conn]);
    seed(file, ["CREATE TABLE orders (id INTEGER, tenant_id INTEGER)"]);
    const probe = post(srv, "/_scrml/health", [], GET);   // starts the inspection
    await Promise.resolve();
    expect(() => conn.open()).toThrow(/has not yet passed the tenant check/);
    release();
    expect((await probe).status).toBe(503);
    expect(conn.awaitingSeed).toBe(true);   // the inspection found an undeclared table: still never used
    expect(() => conn.open()).toThrow(/has not yet passed the tenant check/);
  });
  test("a directory at the referenced path does not count: the startup line is printed, health 503, the use fails naming it", async () => {
    const root = freshDir("low2-dir");
    const file = join(root, "app.db");
    mkdirSync(file);
    const logs = [];
    const srv = await serverAt(referencer.server, referencer.core, root, logs);
    const startup = logs.filter((l) => l.includes("does not exist"));
    expect(startup.length).toBe(1);
    expect(startup[0]).toContain(file);
    expect(startup[0]).toContain("a directory does not count");
    expect(await health(srv)).toEqual([503, { error: "Service Unavailable", refused: 0, missing: 1 }]);
    expect((await post(srv, pathOf(referencer.server.routes, "ping"), [])).status).toBe(200);
    expect((await post(srv, pathOf(referencer.server.routes, "add"), [1])).status).toBe(500);
    expect(logs.some((l) => l.includes("database file not found: " + file) && l.includes("a directory does not count"))).toBe(true);
  });
});

// s487 r1 (review LOW-1) — §8.1.1 "When it creates the file, it SHALL say so": the notice is printed
// only when the file is there. Bun.SQL defers its open failure to the first query, so a failed create
// is checked for after construction, and the load fails, loudly.
describe("run time: an owning handle whose create fails (§8.1.1)", () => {
  const owning = { driver: "sqlite", target: "./app.db", file: "app.scrml", owner: true };
  const load = (host) => { try { rt.connection(host, owning); return "loaded"; } catch (e) { return e; } };
  test("its directory is not writable: the load fails naming the path; no creation notice", async () => {
    const root = freshDir("low1-ro");
    const src = join(root, "src");
    mkdirSync(src);
    chmodSync(src, 0o555);
    try {
      const { value, lines } = await capturingStderr(() => load({ root: src, log: () => {} }));
      expect(value).toBeInstanceOf(Error);
      expect(value.name).toBe("ScrmlDatabaseCreateFailed");
      expect(value.message).toContain(join(src, "app.db"));
      expect(value.message).toContain('"./app.db"');
      expect(lines.filter((l) => l.includes("created new database"))).toEqual([]);
      expect(existsSync(join(src, "app.db"))).toBe(false);
    } finally {
      chmodSync(src, 0o755);
    }
  });
  test("a dangling symbolic link at the path (no SCRML_DATA_DIR): the load fails; no notice, nothing created", async () => {
    const root = freshDir("low1-dangling");
    symlinkSync(join(root, "gone", "t.db"), join(root, "app.db"));
    const was = process.env.SCRML_DATA_DIR;
    delete process.env.SCRML_DATA_DIR;
    try {
      const { value, lines } = await capturingStderr(() => load({ root, log: () => {} }));
      expect(value).toBeInstanceOf(Error);
      expect(value.name).toBe("ScrmlDatabaseCreateFailed");
      expect(lines.filter((l) => l.includes("created new database"))).toEqual([]);
      expect(existsSync(join(root, "gone"))).toBe(false);
    } finally {
      if (was !== undefined) process.env.SCRML_DATA_DIR = was;
    }
  });
});

// s487 r1 (review LOW-3) — two guarantees pinned (the reviewer's mutants M1 and M2 survived without them).
describe("run time: pinned ownership guarantees (review LOW-3)", () => {
  test("M1: the owner declared SECOND on a shared file still owns it — the shared connection creates the file when the owner loads", async () => {
    const root = freshDir("m1-owner-second");
    const file = join(root, "app.db");
    const host = { root, log: () => {} };
    const { value: got, lines } = await capturingStderr(() => {
      const ref = rt.connection(host, { driver: "sqlite", target: "./app.db", file: "app.scrml", owner: false });
      const existedAfterRef = existsSync(file);
      const own = rt.connection(host, { driver: "sqlite", target: "./app.db", file: "app.scrml", owner: true });
      return { ref, own, existedAfterRef };
    });
    expect(got.existedAfterRef).toBe(false);   // the referencing handle neither opens nor creates
    expect(got.own).toBe(got.ref);             // one database, one connection
    expect(got.ref.desc.owner).toBe(true);
    expect(existsSync(file)).toBe(true);
    expect(lines.filter((l) => l.includes("created new database " + file)).length).toBe(1);
  });
  test("M2: under SCRML_DATA_DIR an owned path through a dangling link inside it is refused (a link that cannot be resolved counts as outside); nothing is created", () => {
    const root = freshDir("m2-dangling");
    const data = join(root, "data");
    mkdirSync(data);
    mkdirSync(join(root, "elsewhere"));
    symlinkSync(join(root, "elsewhere", "gone"), join(data, "sub"));   // dangling: elsewhere/gone does not exist
    const was = process.env.SCRML_DATA_DIR;
    process.env.SCRML_DATA_DIR = data;
    try {
      let err = null;
      try { rt.connection({ root: join(root, "src"), log: () => {} }, { driver: "sqlite", target: "./sub/a.db", file: "app.scrml", owner: true }); } catch (e) { err = e; }
      expect(err).not.toBe(null);
      expect(err.message).toContain("refusing to create database " + join(data, "sub", "a.db"));
      expect(existsSync(join(root, "elsewhere", "gone"))).toBe(false);
    } finally {
      if (was === undefined) delete process.env.SCRML_DATA_DIR; else process.env.SCRML_DATA_DIR = was;
    }
  });
});

// ---------------------------------------------------------------------------
// SCRML_DATA_DIR (§47.14) — in a child process, so the variable is the process's own, as a
// deployed server sees it. The artifact and its runtimes are written to `art`; the child imports
// it and builds a server over the default host with `root` (the recorded source root).
// ---------------------------------------------------------------------------
function writeArtifact(art, tag) {
  const dir = freshDir(tag);
  copyFileSync(join(RUNTIME_DIR, "runtime.js"), join(dir, "runtime.js"));
  copyFileSync(join(RUNTIME_DIR, "server-runtime.js"), join(dir, "scrml-server-runtime.js"));
  writeFileSync(join(dir, "app.server.js"), art.js);
  return join(dir, "app.server.js");
}
async function child(modPath, root, env, route, args = []) {
  const script = [
    `const mod = await import(${JSON.stringify(modPath)});`,
    `const respond = (status, headers, body) => ({ status, text: async () => body ?? "" });`,
    `let srv;`,
    `try { srv = mod.createServer({ root: ${JSON.stringify(root)}, respond }); } catch (e) { console.log("LOAD-FAILED " + e.message); process.exit(0); }`,
    `console.log("LOADED");`,
    ...(route === null ? [] : [
      `const h = new Map([["content-type", "application/json"], ["cookie", "scrml_csrf=t"], ["x-csrf-token", "t"]]);`,
      `const req = { url: "http://localhost" + ${JSON.stringify(route)}, method: "POST", headers: { get: (n) => h.get(String(n).toLowerCase()) ?? null }, text: async () => ${JSON.stringify(JSON.stringify(args))} };`,
      `const res = await srv.fetch(req);`,
      `console.log("STATUS " + res.status);`,
    ]),
  ].join("\n");
  const p = Bun.spawn([process.execPath, "-e", script], { env: { ...process.env, ...env }, stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  await p.exited;
  return { out, err };
}
const without = (env) => { const e = { ...process.env }; delete e.SCRML_DATA_DIR; return { ...e, ...env }; };

describe("run time: SCRML_DATA_DIR is the data root (§47.14)", () => {
  test("an owning handle creates its file under SCRML_DATA_DIR (relative path kept), not under the recorded root — stderr says so", async () => {
    const modPath = writeArtifact(owner.server, "art-owner");
    const root = freshDir("dd-root");
    const data = freshDir("dd-data");
    const r = await child(modPath, root, without({ SCRML_DATA_DIR: data }), pathOf(owner.server.routes, "setup"));
    expect(r.out).toContain("LOADED");
    expect(r.out).toContain("STATUS 200");
    expect(existsSync(join(data, "data", "app.db"))).toBe(true);
    expect(existsSync(join(root, "data", "app.db"))).toBe(false);
    expect(r.err).toContain("created");
    expect(r.err).toContain(join(data, "data", "app.db"));
  });
  test("without SCRML_DATA_DIR the recorded root is used (and stderr carries the creation line)", async () => {
    const modPath = writeArtifact(owner.server, "art-owner2");
    const root = freshDir("nodd-root");
    const r = await child(modPath, root, without({}), null);
    expect(r.out).toContain("LOADED");
    expect(existsSync(join(root, "data", "app.db"))).toBe(true);
    expect(r.err).toContain(join(root, "data", "app.db"));
  });
  test("a referencing handle looks under SCRML_DATA_DIR: missing there → loud failure, nothing created anywhere", async () => {
    const modPath = writeArtifact(referencer.server, "art-ref");
    const root = freshDir("ddr-root");
    const data = freshDir("ddr-data");
    // a database at the recorded root must NOT be used once SCRML_DATA_DIR is set
    const seed = new Database(join(root, "app.db"));
    seed.exec("CREATE TABLE log (a INTEGER)");
    seed.close();
    const r = await child(modPath, root, without({ SCRML_DATA_DIR: data }), pathOf(referencer.server.routes, "add"), [1]);
    expect(r.out).toContain("LOADED");
    expect(r.out).not.toContain("STATUS 200");
    expect(existsSync(join(data, "app.db"))).toBe(false);
    expect(r.err).toContain("database file not found: " + join(data, "app.db"));
  });
  test("a referencing handle finds its file under SCRML_DATA_DIR", async () => {
    const modPath = writeArtifact(referencer.server, "art-ref2");
    const root = freshDir("ddr2-root");
    const data = freshDir("ddr2-data");
    const seed = new Database(join(data, "app.db"));
    seed.exec("CREATE TABLE log (a INTEGER)");
    seed.close();
    const r = await child(modPath, root, without({ SCRML_DATA_DIR: data }), pathOf(referencer.server.routes, "add"), [4]);
    expect(r.out).toContain("STATUS 200");
    const db = new Database(join(data, "app.db"), { readonly: true });
    try { expect(db.query("SELECT a FROM log").all()).toEqual([{ a: 4 }]); } finally { db.close(); }
  });
  test("a moved build (recorded root gone, no SCRML_DATA_DIR): an owning handle fails at load naming SCRML_DATA_DIR, and creates nothing", async () => {
    const modPath = writeArtifact(owner.server, "art-moved");
    const gone = join(freshDir("moved"), "no-such-root");
    const r = await child(modPath, gone, without({}), null);
    expect(r.out).toContain("LOAD-FAILED");
    expect(r.out).toContain("SCRML_DATA_DIR");
    expect(existsSync(gone)).toBe(false);
  });
});

// §47.14 "No creation outside the data root": an owning handle whose db= path is ABSOLUTE (the data
// root does not move it) and outside SCRML_DATA_DIR does not create the file — the load fails, naming
// the path, SCRML_DATA_DIR and the fix. "An existing file at that path still opens."
describe("run time: no owned creation outside SCRML_DATA_DIR (§47.14)", () => {
  let abs, absOwner;
  beforeAll(() => {
    abs = join(freshDir("abs-db"), "abs.db");
    const core = compile(OWNER.replace('db="./data/app.db"', `db="${abs}"`)).core;
    expect(core.dbs.map((d) => [d.target, d.owner])).toEqual([[abs, true]]);
    absOwner = { core, server: artifacts(core).server };
  }, 300000);
  test("missing: the load fails, nothing is created", async () => {
    const modPath = writeArtifact(absOwner.server, "art-abs");
    const data = freshDir("abs-data");
    const r = await child(modPath, freshDir("abs-root"), without({ SCRML_DATA_DIR: data }), null);
    expect(r.out).toContain("LOAD-FAILED");
    expect(r.out).toContain("refusing to create database " + abs);
    expect(r.out).toContain("SCRML_DATA_DIR");
    expect(existsSync(abs)).toBe(false);
  });
  test("existing: it opens", async () => {
    const seed = new Database(abs);
    seed.exec("CREATE TABLE log (a INTEGER)");
    seed.close();
    const modPath = writeArtifact(absOwner.server, "art-abs2");
    const r = await child(modPath, freshDir("abs-root2"), without({ SCRML_DATA_DIR: freshDir("abs-data2") }), pathOf(absOwner.server.routes, "add"), [6]);
    expect(r.out).toContain("STATUS 200");
    rmSync(abs, { force: true });
  });
});

// §47.14: "`scrml dev` SHALL open each database at the file §8.1.1 names … When `SCRML_DATA_DIR` is
// set in its environment, `scrml dev` SHALL say it is ignoring it and SHALL remove it before any
// server module loads." The real CLI, in a subprocess.
describe("scrml-boot dev ignores SCRML_DATA_DIR (§47.14)", () => {
  test("it says so, and the owning handle creates its file beside the declaring .scrml file", async () => {
    const CLI = join(import.meta.dir, "..", "..", "..", "scripts", "scrml-boot.ts");
    const dir = freshDir("dev");
    const data = freshDir("dev-data");
    writeFileSync(join(dir, "app.scrml"), OWNER);
    const p = Bun.spawn([process.execPath, CLI, "dev", join(dir, "app.scrml"), "--port", "0"], {
      env: { ...without({ SCRML_DATA_DIR: data }), NO_COLOR: "1" }, stdout: "pipe", stderr: "pipe",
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
      await until(/✓ /);
      expect(log).toContain("ignoring SCRML_DATA_DIR=" + data);
      expect(existsSync(join(dir, "data", "app.db"))).toBe(true);
      expect(existsSync(join(data, "data", "app.db"))).toBe(false);
    } finally {
      p.kill();
      await p.exited;
    }
  }, 180000);
});

// A pinned fact this lane relies on (Bun 1.4.3): Bun.SQL on a missing SQLite path CREATES it at
// construction — the defect's mechanism. If this ever stops holding, the referencing guard above is
// still the one that decides, but the reason for it should be re-read.
test("Bun.SQL creates a missing SQLite file when it is constructed (the mechanism of the defect)", () => {
  const d = freshDir("mech");
  const f = join(d, "x.db");
  const s = new Bun.SQL("sqlite://" + f);
  expect(existsSync(f)).toBe(true);
  expect(statSync(f).size).toBe(0);
  s.close();
});
