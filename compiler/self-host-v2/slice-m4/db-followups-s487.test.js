// db-followups-s487.test.js — s487-db-followups: the review follow-ups of PR #2251 (SQLite
// ownership / data root) on the bootstrap runtime (slice-m1/runtime/server-runtime.js).
//
// Everything below RUNS against real SQLite files (Bun.SQL, the default host — no injected
// `connect`) in temp dirs under TMPDIR. The runtime is driven directly (rt.connection / rt.server /
// rt.envelope / rt.query), so no program is compiled here.
import { describe, test, expect, afterAll } from "bun:test";
import { join } from "node:path";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
});

// ---------------------------------------------------------------------------
// Item 4 — g-boot-envelope-setup-failure-not-failable-s487 (#2251 review LOW-4). SPEC §8.7: "At
// runtime, `?{}` queries can fail (connection lost, constraint violation, invalid query) … Inside a
// `!` function: SQL errors are propagated via the error channel (§19.8.2, unchanged). Handle with
// `!{}` arms matching `.QueryFailed`, `.ConstraintViolation`, `.ConnectionLost`." §8.1.1 "Creation":
// a referencing handle "opens on first use (its first query or method call) … When the file is still
// missing at that point, that use SHALL fail loudly". So a database the envelope cannot open is the
// failure of the body's first query — handled at that query's site, or propagated by it (§19.8.2) —
// never a host error thrown past the program's handler. The envelope cannot build the FUNCTION's
// failure value itself (§8.9.2 Amendment S474: the envelope runs "whatever its error type (not only
// `! -> SqlError`)", and the printer does not hand the runtime the error type), so it runs the body
// with a transaction that never opened: each statement in it fails as that query's own SqlError.
// Nothing reaches the database, so there is nothing to commit or roll back.
// ---------------------------------------------------------------------------
describe("item 4: an envelope whose database cannot be opened fails at the body's queries (§8.7, §8.1.1)", () => {
  const missingRef = (tag) => {
    const root = freshDir(tag);
    const logs = [];
    const host = { root, log: (l) => logs.push(l), respond: plainRespond };
    const conn = rt.connection(host, { ...REF });
    return { root, file: join(root, "app.db"), logs, conn };
  };
  const INSERT = rt.sqlText(["INSERT INTO log (a) VALUES (1)"]);
  test("a propagated query failure: the envelope RETURNS the failure (ConnectionLost), it does not throw; nothing is created", async () => {
    const m = missingRef("env-prop");
    let ran = 0;
    const res = await rt.envelope(m.conn, async () => {
      ran++;
      const r = await rt.query(m.conn, "run", INSERT, [], []);
      if (rt.failed(r)) return r;   // §19.8.2 implicit propagation
      return 1;
    }, true, "IMMEDIATE");
    expect(ran).toBe(1);
    expect(rt.failed(res)).toBe(true);
    expect(res.error).toBe("ConnectionLost");
    expect(existsSync(m.file)).toBe(false);
    expect(m.logs.some((l) => l.includes("database file not found: " + m.file))).toBe(true);
  });
  test("a query handled at its site: the handler sees ConnectionLost and the body completes", async () => {
    const m = missingRef("env-handled");
    let seen = null;
    const res = await rt.envelope(m.conn, async () => {
      const r = await rt.query(m.conn, "all", rt.sqlText(["SELECT a FROM log"]), [], [], true);
      seen = rt.failed(r) ? r.error : "ok";
      return 7;
    }, true, "DEFERRED");
    expect(seen).toBe("ConnectionLost");
    expect(res).toBe(7);
  });
  test("a nested `!` call and a `transaction { }` block inside it fail at their queries too, never throwing", async () => {
    const m = missingRef("env-nested");
    const res = await rt.envelope(m.conn, async () => {
      const inner = await rt.envelope(m.conn, async () => {
        const h = await rt.txBlock(m.conn);
        let ok = false;
        let r;
        try {
          r = await rt.query(m.conn, "run", INSERT, [], []);
          ok = !rt.failed(r);
        } finally {
          await rt.txEnd(h, ok);
        }
        return r;
      }, true, "IMMEDIATE");
      return inner;
    }, true, "IMMEDIATE");
    expect(rt.failed(res)).toBe(true);
    expect(res.error).toBe("ConnectionLost");
  });
  // §8.9.2 Amendment S474 item 1 keeps a failed OPENING STATEMENT a server error: "If the envelope's
  // own opening statement fails (for example `BEGIN IMMEDIATE` returning SQLITE_BUSY after the busy
  // timeout, ruling 5) … the call SHALL NOT report success, whatever the function's declared error
  // type. It SHALL be answered as a server error". Only a database that cannot be opened at all (no
  // statement of the envelope ran) becomes the body's query failure.
  test("a BEGIN that fails is still a server error (§8.9.2 Amendment S474 item 1): the call throws, nothing of the body runs", async () => {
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
  test("an unproven driver is still REFUSED by a throw (not a query failure): nothing runs", async () => {
    const host = { log: () => {}, respond: plainRespond, connect: () => () => Promise.resolve([]) };
    const conn = rt.connection(host, { driver: "mysql", target: "mysql://x", file: "app.scrml" });
    let ran = 0;
    await expect(rt.envelope(conn, async () => { ran++; return 1; }, true, "IMMEDIATE")).rejects.toThrow(/refused/);
    expect(ran).toBe(0);
  });
});
