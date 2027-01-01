// bootstrap-conformance-counter.test.js — the probe's own tests (change-id s449-bootstrap-conformance-counter).
//
// scripts/bootstrap-conformance.ts runs every conformance case through the PURE bootstrap and
// buckets it. These tests pin the bucketing on a tiny fixture corpus with KNOWN outcomes (one per
// bucket, a runtime-executed PASS and a runtime-half FAIL among them), and BITE: a passing fixture
// with one expected code changed must turn FAIL.

import { describe, test, expect, beforeAll } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  classifyCase,
  codeLiterals,
  codesHalfFailures,
  isVacuousPass,
  legacyMarkers,
  loadBootstrapModules,
  mapSupersededCodes,
  notTwinnedSole,
  readDialectOverride,
  renderReport,
  runBootstrapConformance,
  SUPERSEDED_CODE_MAP,
  twinOf,
  unsupportedBreakdown,
  unsupportedFeature,
  UNSUPPORTED_FEATURE_ALIASES,
  UNSUPPORTED_NO_MESSAGE_KEY,
} from "../../../../scripts/bootstrap-conformance.ts";
import { loadCases } from "../../../../conformance/run.ts";

const REPO = resolve(import.meta.dir, "../../../..");
const FIXTURES = join(import.meta.dir, "fixtures");
const SCRIPT = join(REPO, "scripts", "bootstrap-conformance.ts");

let boot;
beforeAll(async () => {
  boot = await loadBootstrapModules();
}, { timeout: 180000 });

// Default (twin) mode. `refused/legacy` is a legacy-dialect case: it is graded on its generated §66
// twin (and PASSes); with --no-twins it is LEGACY (see the "--no-twins" test).
const KNOWN = {
  "codes/pass-codes": ["PASS", false],
  "codes/vacuous": ["PASS", true],
  "codes/parse-info": ["PASS", false],
  "runtime/pass-runtime": ["PASS", false],
  "runtime/fail-runtime": ["FAIL", false],
  "runtime/codes-only": ["CODES-ONLY", true],
  "runtime/server-stub": ["PASS", false],
  "runtime/server-db": ["PASS", false],
  "runtime/server-db-real": ["PASS", false],
  "refused/unsupported": ["UNSUPPORTED", false],
  "refused/legacy": ["PASS", false],
  "refused/invalid": ["INVALID", false],
  "twins/not-twinned": ["NOT-TWINNED", false],
  "twins/excluded": ["NOT-TWINNED", false],
  "twins/override-expect": ["PASS", false],
  "twins/mapped": ["PASS", false],
  "twins/extra-error": ["FAIL", false],
};

describe("fixture corpus — each case lands in its known bucket", () => {
  test("the fixture set is exactly the known set", () => {
    expect(loadCases(FIXTURES).map((c) => c.relDir).sort()).toEqual(Object.keys(KNOWN).sort());
  });
  for (const [rel, [bucket, vacuous]] of Object.entries(KNOWN)) {
    test(`${rel} → ${bucket}${vacuous ? " (vacuous)" : ""}`, async () => {
      const c = loadCases(FIXTURES).find((x) => x.relDir === rel);
      const v = await classifyCase(boot, c);
      expect(v.bucket).toBe(bucket);
      expect(v.vacuous).toBe(vacuous);
    }, { timeout: 60000 });
  }

  test("the runtime half really EXECUTES on the bootstrap (PASS observes 2 clicks; FAIL names the state diff)", async () => {
    const cs = loadCases(FIXTURES);
    const pass = await classifyCase(boot, cs.find((x) => x.relDir === "runtime/pass-runtime"));
    expect(pass.runtimeExecuted).toBe(true);
    const fail = await classifyCase(boot, cs.find((x) => x.relDir === "runtime/fail-runtime"));
    expect(fail.runtimeExecuted).toBe(true);
    expect(fail.failures).toEqual(["state: cell 'count' expected 2, got 1"]);
  }, { timeout: 60000 });

  // s454 (U1b, design Item 3.4): a `serverStub` case's runtime half EXECUTES — the stub answers the
  // bootstrap's own client call over its route manifest (stubFetch). Bite: the same case with the
  // stub answering an impl#1-shaped error (`type: "CpsError"`) — strict decoding makes it
  // Transport(Malformed), so the case's `.Transport(t)` arm runs and the expected state no longer holds.
  test("a serverStub case runs: the stub answers the client call (and an impl#1-shaped error stub is Transport(Malformed))", async () => {
    const cs = loadCases(FIXTURES);
    const c = cs.find((x) => x.relDir === "runtime/server-stub");
    const pass = await classifyCase(boot, c);
    expect(pass.runtimeExecuted).toBe(true);
    expect(pass.bucket).toBe("PASS");
    const bad = structuredClone(c);
    bad.expected.expect.serverStub = { count: { __serverError: { type: "CpsError", variant: "ServerError" } } };
    const fail = await classifyCase(boot, bad);
    expect(fail.bucket).toBe("FAIL");
    expect(fail.failures.join("\n")).toContain("seen");
  }, { timeout: 60000 });

  // s468 (U1c, U1 design §4 "a new server executor seam"): a `serverDb` case's runtime half EXECUTES
  // against the bootstrap's OWN server artifact (print-server.scrml + server-runtime.js) — no stub.
  // Bites: (1) the case's seed changes → the asserted state no longer holds (the server really reads the
  // case's database); (2) the real engine evaluates the WHERE (the stub engine, which ignores it, would
  // answer every row — so the same case on the stub engine FAILs).
  test("a serverDb case runs against the bootstrap's own server artifact (and the database it reads is the case's)", async () => {
    const cs = loadCases(FIXTURES);
    const c = cs.find((x) => x.relDir === "runtime/server-db");
    const pass = await classifyCase(boot, c);
    expect([pass.bucket, pass.reason, pass.runtimeExecuted]).toEqual(["PASS", "codes+runtime", true]);
    const bad = structuredClone(c);
    bad.expected.expect.serverDb = { people: [{ id: 9, name: "z" }] };
    const fail = await classifyCase(boot, bad);
    expect(fail.bucket).toBe("FAIL");
    expect(fail.failures.join("\n")).toContain("state: cell 'rows'");
  }, { timeout: 60000 });

  test("sqlEngine: real — the engine evaluates the bound WHERE; on the stub engine the same case FAILs", async () => {
    const cs = loadCases(FIXTURES);
    const c = cs.find((x) => x.relDir === "runtime/server-db-real");
    const pass = await classifyCase(boot, c);
    expect([pass.bucket, pass.runtimeExecuted]).toEqual(["PASS", true]);
    const stub = structuredClone(c);
    delete stub.expected.expect.sqlEngine;
    const fail = await classifyCase(boot, stub);
    expect(fail.bucket).toBe("FAIL");
  }, { timeout: 60000 });

  // s452-boot-arm-pipe: a parse-phase Info lint (W-ARM-PIPE-LEGACY) is an ACCEPTED form — graded,
  // never `parse-reject`. Bite: the same source with a parse ERROR added is FAIL/parse-reject (S473
  // D30: an unexpected parse-phase error is a FAIL, never UNSUPPORTED).
  test("a parse-phase Info lint is graded (unasserted, allowed), not a parse rejection", async () => {
    const cs = loadCases(FIXTURES);
    const c = cs.find((x) => x.relDir === "codes/parse-info");
    const v = await classifyCase(boot, c);
    expect([v.bucket, v.reason]).toEqual(["PASS", "codes"]);
    expect(v.unexpected).toEqual(["W-ARM-PIPE-LEGACY"]);
    expect(v.unexpectedErrors).toEqual([]);
    const bad = { ...c, source: c.source.replace("| _ :> @n = 2", "| _ :> @n = 2\n            ]") };
    const b = await classifyCase(boot, bad);
    expect([b.bucket, b.reason]).toEqual(["FAIL", "parse-reject"]);
    expect(b.failures.every((f) => !f.startsWith("W-"))).toBe(true);
  }, { timeout: 60000 });

  // S473 D30 (SPEC §62.2 "Grading an implementation against a case"): a case that expects an error
  // code and gets a DIFFERENT one is a FAIL, whatever phase produced it; UNSUPPORTED is only for
  // E-BOOTSTRAP-UNSUPPORTED; a §34.2 parser spelling counts as the SPEC code.
  test("D30: a wrong code on an error case is FAIL (parse phase too); a §34.2 parser spelling counts as the SPEC code", async () => {
    const base = loadCases(FIXTURES).find((x) => x.relDir === "codes/pass-codes");
    const withSrc = (source, expect) => ({ ...structuredClone(base), source, expected: { ...base.expected, expect } });
    // `null` → the parser's E-PARSE-NO-NULL, which §34.2 names as the spelling of E-SYNTAX-042
    const nullSrc = "<program>\n    let <a:int=1/>\n    function f() -> boolean { return @a == null; }\n    <p>${@a}</p>\n</program>\n";
    const ok = await classifyCase(boot, withSrc(nullSrc, { codes: ["E-SYNTAX-042"] }));
    expect([ok.bucket, ok.emitted.includes("E-SYNTAX-042"), ok.emitted.includes("E-PARSE-NO-NULL")]).toEqual(["PASS", true, false]);
    // the same program against a case expecting another code: the parse error is a FAIL, not UNSUPPORTED
    const wrong = await classifyCase(boot, withSrc(nullSrc, { codes: ["E-TYPE-031"] }));
    expect([wrong.bucket, wrong.reason]).toEqual(["FAIL", "parse-reject"]);
    expect(wrong.failures).toContain("missing E-TYPE-031");
    // a forbidden SPEC code is caught through its parser spelling
    const neg = await classifyCase(boot, withSrc(nullSrc, { codes: [], notCodes: ["E-SYNTAX-042"] }));
    expect(neg.bucket).toBe("FAIL");
  }, { timeout: 60000 });

  // s489-grader-reorder (#2330 review LOW-3, #2332 item 3): D30 — "UNSUPPORTED is reserved for … and for
  // nothing else; an unexpected parse-phase error is not UNSUPPORTED". A case carrying BOTH a named refusal
  // and an unexpected parse error is FAIL/parse-reject (the parse check runs first; before s489 the refusal,
  // checked first, hid the parse error in UNSUPPORTED). The parser's OWN named refusal is not a parse reject.
  test("D30 order: a parse error beside a refusal is FAIL/parse-reject; the parser's own refusal alone is UNSUPPORTED", async () => {
    const base = loadCases(FIXTURES).find((x) => x.relDir === "refused/unsupported");
    const withSrc = (source) => ({ ...structuredClone(base), source });
    // the refusal alone (the fixture as written): UNSUPPORTED
    const alone = await classifyCase(boot, base);
    expect([alone.bucket, alone.reason]).toEqual(["UNSUPPORTED", "bootstrap-unsupported"]);
    // the same refusal plus a parse error elsewhere (a `)` with no opener, in another function): FAIL
    const both = await classifyCase(boot, withSrc(base.source.replace("</program>", "    function g() -> int { return 1); }\n</program>")));
    expect(both.emitted).toContain("E-BOOTSTRAP-UNSUPPORTED");
    expect([both.bucket, both.reason]).toEqual(["FAIL", "parse-reject"]);
    expect(both.failures.some((f) => f.startsWith("E-PARSE-"))).toBe(true);
    // a refusal the PARSER raises (compound assignment, parse.scrml) is a refusal, not a parse reject
    const parserRefusal = "<program>\n    let <a:int=1/>\n    function f() { @a += 1; }\n    <button onclick=f()>${@a}</button>\n</program>\n";
    const pr = await classifyCase(boot, withSrc(parserRefusal));
    expect([pr.bucket, pr.reason, pr.unexpectedErrors]).toEqual(["UNSUPPORTED", "bootstrap-unsupported", ["E-BOOTSTRAP-UNSUPPORTED"]]);
  }, { timeout: 60000 });

  test("UNSUPPORTED names the refusal; --no-twins grades a legacy case as written → LEGACY, naming the marker", async () => {
    const cs = loadCases(FIXTURES);
    const u = await classifyCase(boot, cs.find((x) => x.relDir === "refused/unsupported"));
    expect(u.reason).toBe("bootstrap-unsupported");
    expect(u.failures.join(" ")).toContain("^{");
    const l = await classifyCase(boot, cs.find((x) => x.relDir === "refused/legacy"), { twins: false });
    expect(l.bucket).toBe("LEGACY");
    expect(l.twin).toBe(false);
    expect(l.legacyMarkers).toEqual(["rhs-decl", "no-program-root"]);
  }, { timeout: 60000 });
});

describe("§66 twins (S449 dialect rulings 1 + 5)", () => {
  const get = (rel) => loadCases(FIXTURES).find((x) => x.relDir === rel);

  test("a legacy case is graded on its generated twin — the runtime half executes on the twin", async () => {
    const v = await classifyCase(boot, get("refused/legacy"));
    expect(v.bucket).toBe("PASS");
    expect(v.twin).toBe(true);
    expect(v.runtimeExecuted).toBe(true);
    expect(v.twinRules).toEqual(["program-wrap", "rhs-decl", "unwrap-logic"]);
    expect(v.legacyMarkers).toEqual(["rhs-decl", "no-program-root"]);
    // the twin is generated, not committed: it is the scrml fix output
    const tw = twinOf(get("refused/legacy"));
    expect(tw.source).toContain("let <count:number=0/>");
  }, { timeout: 60000 });

  test("a §66-dialect case is NOT twinned (graded as written)", async () => {
    const v = await classifyCase(boot, get("codes/pass-codes"));
    expect(v.twin).toBe(false);
    expect(twinOf(get("codes/pass-codes")).candidate).toBe(false);
  }, { timeout: 60000 });

  test("NOT-TWINNED is all-or-nothing and names the construct", async () => {
    const v = await classifyCase(boot, get("twins/not-twinned"));
    expect(v.bucket).toBe("NOT-TWINNED");
    expect(v.reason).toContain("Shape 2");
    expect(v.failures[0]).toMatch(/^case\.scrml:2 rhs-decl: Shape 2/);
  }, { timeout: 60000 });

  test("dialect.s66 `exclude` → NOT-TWINNED with the reason", async () => {
    const v = await classifyCase(boot, get("twins/excluded"));
    expect(v.bucket).toBe("NOT-TWINNED");
    expect(v.override).toBe("exclude");
    expect(v.reason).toContain("the case's subject is the legacy form itself");
  }, { timeout: 60000 });

  test("dialect.s66 `expect` replaces the twin's expectations — BITE: without it the twin FAILs", async () => {
    const v = await classifyCase(boot, get("twins/override-expect"));
    expect(v.bucket).toBe("PASS");
    expect(v.override).toBe("expect");
    const dir = mkdtempSync(join(tmpdir(), "bootconf-bite-"));
    try {
      cpSync(join(FIXTURES, "twins", "override-expect"), join(dir, "bite", "ov"), { recursive: true });
      rmSync(join(dir, "bite", "ov", "dialect.s66"));
      const [c] = loadCases(dir);
      const b = await classifyCase(boot, c);
      expect(b.bucket).toBe("FAIL");
      expect(b.failures).toEqual(["missing E-FIXTURE-LEGACY-ONLY"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, { timeout: 60000 });

  test("the superseded-code map rewrites a twin's expectation — BITE: unmapped, the twin FAILs", async () => {
    const v = await classifyCase(boot, get("twins/mapped"));
    expect(v.bucket).toBe("PASS");
    expect(v.mapped).toEqual(["E-ENGINE-VAR-DUPLICATE→E-SCOPE-010"]);
    expect(v.emitted).toContain("E-SCOPE-010");
    const dir = mkdtempSync(join(tmpdir(), "bootconf-bite-"));
    try {
      cpSync(join(FIXTURES, "twins", "mapped"), join(dir, "bite", "m"), { recursive: true });
      // An `expect` override with the UNMAPPED legacy code turns the map off for this case.
      writeFileSync(join(dir, "bite", "m", "dialect.s66"), JSON.stringify({ expect: { codes: ["E-ENGINE-VAR-DUPLICATE"] }, reason: "bite" }));
      const [c] = loadCases(dir);
      const b = await classifyCase(boot, c);
      expect(b.bucket).toBe("FAIL");
      expect(b.failures).toEqual(["missing E-ENGINE-VAR-DUPLICATE"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, { timeout: 60000 });

  test("a twin that PASSes its assertions but emits an unasserted E- code is a FAIL (twin-extra-error)", async () => {
    const v = await classifyCase(boot, get("twins/extra-error"));
    expect(v.bucket).toBe("FAIL");
    expect(v.reason).toBe("twin-extra-error");
    expect(v.failures).toEqual(["twin emitted unasserted error(s): E-TYPE-UNKNOWN"]);
    // the same source graded as written (not a twin) keeps the old rule: unasserted codes are reported, not failed
    const native = await classifyCase(boot, { ...get("twins/extra-error"), source: "<program>\n<n:Undeclared=5/>\n<p id=\"n\">${@n}</p>\n</program>\n" });
    expect(native.twin).toBe(false);
    expect(native.bucket).toBe("PASS");
  }, { timeout: 60000 });

  test("map rows: every APPLIED row names a target and a SPEC citation; an owed row maps nothing", () => {
    for (const r of SUPERSEDED_CODE_MAP) {
      expect(r.spec).toMatch(/§\d/);
      if (r.status === "applied") expect(typeof r.to).toBe("string");
      else expect(r.to).toBeNull();
    }
    const owed = SUPERSEDED_CODE_MAP.find((r) => r.status === "owed");
    const m = mapSupersededCodes({ codes: [owed.from], notCodes: [], severity: { [owed.from]: "error" } });
    expect(m.expect.codes).toEqual([owed.from]);
    expect(m.mapped).toEqual([]);
    const a = mapSupersededCodes({ codes: ["E-ENGINE-VAR-DUPLICATE"], notCodes: ["E-ENGINE-VAR-DUPLICATE"], severity: { "E-ENGINE-VAR-DUPLICATE": "error" }, codeCounts: { "E-ENGINE-VAR-DUPLICATE": 1 } });
    expect(a.expect).toEqual({ codes: ["E-SCOPE-010"], notCodes: ["E-SCOPE-010"], severity: { "E-SCOPE-010": "error" }, codeCounts: { "E-SCOPE-010": 1 } });
  });

  test("a malformed dialect.s66 is an error, never ignored", () => {
    const dir = mkdtempSync(join(tmpdir(), "bootconf-ov-"));
    try {
      writeFileSync(join(dir, "dialect.s66"), JSON.stringify({ expect: { codes: [] } }));
      expect(() => readDialectOverride(dir)).toThrow(/needs a "reason"/);
      writeFileSync(join(dir, "dialect.s66"), JSON.stringify({ exclude: "x", expect: {} }));
      expect(() => readDialectOverride(dir)).toThrow(/exactly one/);
      writeFileSync(join(dir, "dialect.s66"), JSON.stringify({ exclude: "a reason" }));
      expect(readDialectOverride(dir)).toEqual({ exclude: "a reason" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("BITE — a wrong expected code turns a PASS into a FAIL", () => {
  test("pass-codes with its expected code misspelled → FAIL (missing), and the check is reported unimplemented", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bootconf-bite-"));
    try {
      cpSync(join(FIXTURES, "codes", "pass-codes"), join(dir, "bite", "pass-codes"), { recursive: true });
      const p = join(dir, "bite", "pass-codes", "expected.json");
      const j = JSON.parse(readFileSync(p, "utf8"));
      j.expect.codes = ["E-VALUE-WRITES-STATEX"];
      writeFileSync(p, JSON.stringify(j));
      const [c] = loadCases(dir);
      const v = await classifyCase(boot, c);
      expect(v.bucket).toBe("FAIL");
      expect(v.failures).toEqual(["missing E-VALUE-WRITES-STATEX"]);
      expect(v.unimplementedCodes).toEqual(["E-VALUE-WRITES-STATEX"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, { timeout: 60000 });

  test("a forbidden code that DOES fire → FAIL", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bootconf-bite-"));
    try {
      cpSync(join(FIXTURES, "codes", "pass-codes"), join(dir, "bite", "pass-codes"), { recursive: true });
      const p = join(dir, "bite", "pass-codes", "expected.json");
      const j = JSON.parse(readFileSync(p, "utf8"));
      j.expect = { codes: [], notCodes: ["E-VALUE-WRITES-STATE"] };
      writeFileSync(p, JSON.stringify(j));
      const [c] = loadCases(dir);
      const v = await classifyCase(boot, c);
      expect(v.bucket).toBe("FAIL");
      expect(v.failures).toEqual(["forbidden E-VALUE-WRITES-STATE fired"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, { timeout: 60000 });
});

describe("the report states its own scope", () => {
  test("N of M attempted, every bucket row, the FAIL list", async () => {
    const all = loadCases(FIXTURES);
    const some = all.filter((c) => c.relDir.startsWith("runtime/"));
    const r = await runBootstrapConformance(boot, some, all.length, "runtime/");
    const md = renderReport(r);
    expect(md).toContain(`**6 of ${all.length} cases attempted** (filter: \`runtime/\`)`);   // s454: + runtime/server-stub; s468: + runtime/server-db, server-db-real
    for (const b of ["PASS", "CODES-ONLY", "FAIL", "LEGACY", "NOT-TWINNED", "UNSUPPORTED", "CRASH", "INVALID"]) expect(md).toContain(`| ${b} |`);
    expect(md).toContain("- `runtime/fail-runtime` (runtime)");
  }, { timeout: 60000 });
});

describe("helpers", () => {
  test("legacyMarkers: the §66.21 retired forms + a missing <program>; comments do not count", () => {
    expect(legacyMarkers("<program>\nlet <n:int=0/>\n</program>")).toEqual([]);
    expect(legacyMarkers("<program>\n${ <n> = 0 }\n</program>")).toEqual(["rhs-decl"]);
    expect(legacyMarkers("<program>\n<count server> = 0\n</program>")).toEqual(["rhs-decl"]);
    expect(legacyMarkers("<program>\n${ <n>: int = 0 }\n</program>")).toEqual(["rhs-decl"]);
    expect(legacyMarkers("<program>\n${ const <d> = @n * 2 }\n</program>")).toEqual(["rhs-decl", "const-cell"]); // `<d> =` is the RHS shape too
    expect(legacyMarkers("<program>\n${ const Card = <div/> }\n</program>")).toEqual(["component-const"]);
    expect(legacyMarkers("<program>\n<engine for=P initial=.A></>\n</program>")).toEqual(["engine-element"]);
    expect(legacyMarkers("<p>x</p>")).toEqual(["no-program-root"]);
    expect(legacyMarkers("<program>\n// old form: <n> = 0\n<!-- <engine for=X> -->\n</program>")).toEqual([]);
    expect(legacyMarkers("<program>\n<p>${@a == 1}</p>\n</program>")).toEqual([]);
    // S478 F2 — the §4.2/§4.3 legacy state-object openers (line-anchored; a `<` comparison is not one)
    expect(legacyMarkers("<program>\n  < profile else name(string)/>\n</program>")).toEqual(["spaced-state-opener"]);
    expect(legacyMarkers("<program>\n  <session { loggedIn: bool }\n</program>")).toEqual(["inline-typed-state-opener"]);
    expect(legacyMarkers("<program>\n${ function f(a: int) -> bool { return a < b; } }\n</program>")).toEqual([]);
  });
  test("twinOf: a legacy state-object opener no §66 rule rewrites blocks the twin (NOT-TWINNED, S478 F2)", () => {
    const tw = twinOf({ source: "<program>\n  < profile name(string)/>\n  <p>x</p>\n</program>\n", auxFiles: {} });
    expect(tw.candidate).toBe(true);
    expect(tw.twinned).toBe(false);
    expect(tw.blockers.some((b) => b.startsWith("case.scrml:2 spaced-state-opener:"))).toBe(true);
  });
  // s490-boot-measure — UNSUPPORTED by feature + sole blockers (where the bootstrap is stuck)
  test("unsupportedFeature: a refusal message → a stable feature key (names stripped)", () => {
    expect(unsupportedFeature("`<db protect=…>` keeps the named columns off the client (§14.8.9), which is not in the bootstrap — a confidentiality control is refused, never ignored")).toBe("db:protect");
    expect(unsupportedFeature("`<program auth=\"required\">` is not in the bootstrap — it emits no server and no login gate (§52.13, §40.2), so the program is refused rather than compiled ungated")).toBe("auth:program-auth");
    expect(unsupportedFeature("`<program sessionExpiry=…>` is not in the bootstrap — it reads no `<program>` attribute, and never ignores one it does not implement")).toBe("program-attr:sessionexpiry");
    expect(unsupportedFeature("a client call of `logEdit`: the client decodes the server's answer strictly against the function's success type (§57.4, S451 R10), and `logEdit` declares none and its returns do not prove one (it has no `return`); a `!` function has no success-type annotation")).toBe("wire:server-fn-no-return");
    expect(unsupportedFeature("a client call of `getUser`: the client decodes the server's answer strictly against the function's success type (§57.4, S451 R10), and `getUser` declares none and its returns do not prove one (the type of a returned value is not proven); declare it (`-> T`)")).toBe("wire:server-fn-return-unproven");
    expect(unsupportedFeature("member access `.id` on a value that is not a struct or an instance is not in bootstrap slice M2")).toBe("type:member-access-untyped");
    expect(unsupportedFeature("member access `.passwordHash` on a value that is not a struct or an instance is not in bootstrap slice M2")).toBe("type:member-access-untyped");
    expect(unsupportedFeature("`<md>` is a scrml structural element (§67 markdown), not an HTML element (§4.15, §24.4) — it is not in the bootstrap")).toBe("element:md");
    expect(unsupportedFeature("`multi-scrutinee match` (§18.19) is not in the bootstrap yet; it is refused here by name rather than misread")).toBe("named:multi-scrutinee-match");
    // s492 (#2414 review) — the retired `on mount { }` and `<onMount>` are ONE feature (alias table)
    expect(unsupportedFeature("`on mount { }` (§6.7.1a) is not in the bootstrap yet; it is refused here by name rather than misread")).toBe("element:onMount");
    expect(unsupportedFeature("`<onMount>` is a scrml structural element (§6.7.1a lifecycle), not an HTML element (§4.15, §24.4) — it is not in the bootstrap")).toBe("element:onMount");
    expect(unsupportedFeature("`map literal [:]` (§59) is not in the bootstrap yet; it is refused here by name rather than misread")).toBe("map");
    // s492 — the `scrml:data` module that builds `<formFor>` / `<tableFor>` is the element's feature, not a second one
    expect(unsupportedFeature("`formFor` cannot be imported from `scrml:data` on the bootstrap: its source `scrml:data/form-for.scrml` does not compile on the bootstrap yet")).toBe("element:formFor");
    expect(unsupportedFeature("`<formFor>` is a scrml structural element (§41.14), not an HTML element (§4.15, §24.4) — it is not in the bootstrap")).toBe("element:formFor");
    expect(unsupportedFeature("`tableFor` cannot be imported from `scrml:data` on the bootstrap: its source `scrml:data/table-for.scrml` does not compile on the bootstrap yet")).toBe("element:tableFor");
    // another uncompiled stdlib source keeps its own key
    expect(unsupportedFeature("`schemaFor` cannot be imported from `scrml:data` on the bootstrap: its source `scrml:data/schema-for.scrml` does not compile on the bootstrap yet")).toBe("stdlib:uncompiled:scrml:data/schema-for.scrml");
    expect(unsupportedFeature("E-BOOTSTRAP-UNSUPPORTED: `<md>` is a scrml structural element (§67 markdown), not an HTML element")).toBe("element:md");
    // s492 — the callback body's undeclared / captured write is its own class; a statement shape stays body-shape
    expect(unsupportedFeature("a write to something the callback body did not declare (a cell, a captured local, or a part of a value) in the body of a block-bodied callback is not in the bootstrap (INTERIM — the language allows it)")).toBe("callback:undeclared-write");
    expect(unsupportedFeature("a `break` in the body of a block-bodied callback is not in the bootstrap (INTERIM — the language allows it)")).toBe("callback:body-shape");
    // s492 — the post-#2414 refusal of a function-value call in server code, and the no-source stdlib import
    expect(unsupportedFeature("this call through the function value `f` stands in a function that runs on the server — a function value there is not in the bootstrap (INTERIM)")).toBe("fn-value:server-call");
    expect(unsupportedFeature("`scrml:reply` — the bootstrap cannot import this stdlib module: the build supplied no source for it that the bootstrap compiles, so none of its names are imported (§41.5)")).toBe("stdlib:no-source:scrml:reply");
    // s492 — markup used as a value in logic (`lift(<x/>)`), and a `lift` of markup outside a Tier-0 loop
    expect(unsupportedFeature("markup as a value in logic (a function's return, an operand, an argument, a binding — §1.4, §7.4.1) is not built in the bootstrap yet")).toBe("markup:value-in-logic");
    expect(unsupportedFeature("lifting MARKUP is in the bootstrap only in a Tier-0 `${ for (…) { … lift <li>…</li>; … } }` in markup (§17.4)")).toBe("markup:lift-target");
    // an unknown message is kept, visibly, under its backtick-stripped text — never dropped
    expect(unsupportedFeature("`zork(…)` frobs the `x` — not built")).toBe("other: `…` frobs the `…`");
    // ...but a head that is ONLY a name keeps the name, so unrelated refusals are not lumped as `other: `…``
    expect(unsupportedFeature("`scrml:zork` — not built")).toBe("other: `scrml:zork`");
  });
  test("UNSUPPORTED_FEATURE_ALIASES: every alias folds into a canonical key that is not itself an alias", () => {
    const entries = Object.entries(UNSUPPORTED_FEATURE_ALIASES);
    expect(entries.length).toBeGreaterThan(0);
    for (const [alias, canonical] of entries) {
      expect(alias).not.toBe(canonical);
      expect(UNSUPPORTED_FEATURE_ALIASES[canonical]).toBeUndefined();
    }
    // a case refused for an element AND its defining module counts ONE feature, so it can be that feature's sole blocker
    const u = (failures) => ({ bucket: "UNSUPPORTED", failures, unexpectedErrors: ["E-BOOTSTRAP-UNSUPPORTED"] });
    const { features } = unsupportedBreakdown([u([
      "`<formFor>` is a scrml structural element (§41.14), not an HTML element (§4.15, §24.4) — it is not in the bootstrap",
      "`formFor` cannot be imported from `scrml:data` on the bootstrap: its source `scrml:data/form-for.scrml` does not compile on the bootstrap yet",
    ])]);
    expect(features).toEqual({ "element:formFor": { cases: 1, sole: 1, clean: 1 } });
  });
  test("an UNSUPPORTED verdict with no refusal message counts under an explicit key, never dropped", () => {
    const { features } = unsupportedBreakdown([{ bucket: "UNSUPPORTED", failures: [], unexpectedErrors: ["E-BOOTSTRAP-UNSUPPORTED"] }]);
    expect(features).toEqual({ [UNSUPPORTED_NO_MESSAGE_KEY]: { cases: 1, sole: 1, clean: 1 } });
  });
  test("unsupportedBreakdown / notTwinnedSole: sole = the case's only blocker; clean = sole with no other unexpected error", () => {
    const u = (failures, unexpectedErrors = ["E-BOOTSTRAP-UNSUPPORTED"]) => ({ bucket: "UNSUPPORTED", failures, unexpectedErrors });
    const md = "`<md>` is a scrml structural element (§67 markdown), not an HTML element (§4.15, §24.4) — it is not in the bootstrap";
    const prot = "`<db protect=…>` keeps the named columns off the client (§14.8.9), which is not in the bootstrap";
    const { features, coErrors } = unsupportedBreakdown([
      u([md]),
      u([md, md]),
      u([md], ["E-BOOTSTRAP-UNSUPPORTED", "E-PARAM-TYPE-REQUIRED"]),
      u([md, prot]),
      { bucket: "PASS", failures: [md], unexpectedErrors: [] },
    ]);
    expect(features["element:md"]).toEqual({ cases: 4, sole: 3, clean: 2 });
    expect(features["db:protect"]).toEqual({ cases: 1, sole: 0, clean: 0 });
    expect(coErrors).toEqual({ "E-PARAM-TYPE-REQUIRED": 1 });
    const nt = (failures, override = null) => ({ bucket: "NOT-TWINNED", failures, override });
    expect(notTwinnedSole([
      nt(["case.scrml:3 component-const: component `A` (structural rewrite)"]),
      nt(["case.scrml:3 component-const: component `A` (structural rewrite)", "case.scrml:9 component-const: component `B` (structural rewrite)"]),
      nt(["case.scrml:3 component-const: component `A` (structural rewrite)", "case.scrml:5 rhs-decl: other"]),
      nt([], "exclude"),
      // a position inside the reason text (`line N`) is not a distinct reason
      nt(["case.scrml:7 unwrap-logic: the declaration on line 7 would be seeded", "case.scrml:9 unwrap-logic: the declaration on line 9 would be seeded"]),
    ])).toEqual({ "component-const: component `…` (structural rewrite)": 2, "excluded by dialect.s66": 1, "unwrap-logic: the declaration on line N would be seeded": 1 });
  });
  test("codeLiterals reads quoted code literals only", () => {
    expect([...codeLiterals(['diag("E-FOO-1", x) // E-NOT-THIS', "'W-BAR'", '"I-BAZ-QUX"'])].sort()).toEqual(["E-FOO-1", "I-BAZ-QUX"]);
  });
  test("isVacuousPass: absence of an unknown code is vacuous; of a known code, or any requirement, is not", () => {
    const known = new Set(["E-KNOWN"]);
    expect(isVacuousPass({ codes: [], notCodes: ["E-UNKNOWN"] }, known, false)).toBe(true);
    expect(isVacuousPass({ codes: [], notCodes: ["E-KNOWN"] }, known, false)).toBe(false);
    expect(isVacuousPass({ codes: [], notCodePrefixes: ["E-KN"] }, known, false)).toBe(false);
    expect(isVacuousPass({ codes: ["E-UNKNOWN"] }, known, false)).toBe(false);
    expect(isVacuousPass({ codes: [] }, known, true)).toBe(false);
  });
});

// s449-bootstrap-form-validity: the bootstrap reports I- notes (I-FORM-SUBMIT-GATED, §55.17.6 "reports
// in the warnings stream") in a separate non-fatal `infos` list. The codes half unions both streams, as
// conformance/run.ts does for impl#1.
// s451-boot-diag-severity: severity is no longer inferred from the stream — every Diag carries its §34
// severity (compiler/self-host-v2/severity.scrml), and the codes half grades THAT. §34 (S451): "A code
// whose Severity column reads **Error** fails the compile … **Warning** and **Info** codes do not fail
// the compile."
describe("codes half — the bootstrap's non-fatal infos stream", () => {
  const d = (code, severity = "Info") => ({ code, severity, message: "", file: "f", span: { start: 0, end: 0 } });
  test("a required code found only in `infos` holds; severity info holds; any other severity fails", () => {
    expect(codesHalfFailures({ codes: ["I-FORM-SUBMIT-GATED"] }, [], [d("I-FORM-SUBMIT-GATED")])).toEqual([]);
    expect(codesHalfFailures({ severity: { "I-FORM-SUBMIT-GATED": "info" } }, [], [d("I-FORM-SUBMIT-GATED")])).toEqual([]);
    expect(codesHalfFailures({ severity: { "I-FORM-SUBMIT-GATED": "warning" } }, [], [d("I-FORM-SUBMIT-GATED")]))
      .toEqual(["severity: I-FORM-SUBMIT-GATED fired as info (expected warning)"]);
  });
  test("bite: without the infos stream the same required code is missing", () => {
    expect(codesHalfFailures({ codes: ["I-FORM-SUBMIT-GATED"] }, [])).toEqual(["missing I-FORM-SUBMIT-GATED"]);
  });
  test("forbidden codes are judged over both streams", () => {
    expect(codesHalfFailures({ notCodes: ["I-X"] }, [], [d("I-X")])).toEqual(["forbidden I-X fired"]);
  });
});

describe("codes half — the Diag's own §34 severity is graded (s451-boot-diag-severity)", () => {
  const d = (code, severity) => ({ code, severity, message: "", file: "f", span: { start: 0, end: 0 } });
  test("an Error / Warning in `diags` is graded by its severity field, not its stream or prefix", () => {
    expect(codesHalfFailures({ severity: { "E-SCOPE-001": "error" } }, [d("E-SCOPE-001", "Error")])).toEqual([]);
    expect(codesHalfFailures({ severity: { "W-LIFECYCLE-010": "warning" } }, [d("W-LIFECYCLE-010", "Warning")])).toEqual([]);
    expect(codesHalfFailures({ severity: { "E-DG-002": "warning" } }, [d("E-DG-002", "Warning")])).toEqual([]);
    expect(codesHalfFailures({ severity: { "W-LIFECYCLE-010": "error" } }, [d("W-LIFECYCLE-010", "Warning")]))
      .toEqual(["severity: W-LIFECYCLE-010 fired as warning (expected error)"]);
  });
  test("every occurrence must carry the asserted severity", () => {
    expect(codesHalfFailures({ severity: { "E-X": "error" } }, [d("E-X", "Error"), d("E-X", "Warning")]))
      .toEqual(["severity: E-X fired as error+warning (expected error)"]);
  });
  test("a Diag with no severity field is unobservable (a bootstrap defect, reported)", () => {
    expect(codesHalfFailures({ severity: { "E-X": "error" } }, [{ code: "E-X", message: "", file: "f" }]))
      .toEqual(["severity unobservable: E-X fired with no severity on its Diag (expected error)"]);
  });
});

describe("CLI — exit status is separate from the output (pa-base §8)", () => {
  // S469 (s469-hook-flakes): GENUINELY SLOW WORK, so the budget is explicit and wide. Each full CLI
  // run builds the bootstrap bundle from scratch (`loadBootstrapModules`: ~13 s of CPU and ~1.2 GB
  // peak RSS; the whole run ~21 s idle), and this test needs two of them, one after the other
  // (~45 s idle). Under hook load (12 shards plus other lanes' hooks on the box) that went past the
  // old 180 s budget (measured: 1 of 3 runs at 128 busy loops). The runs stay SEQUENTIAL on purpose:
  // the hook's shard memory ceiling (3072 MB) counts child processes, and two concurrent bundle
  // builds plus this process exceed it. Budget 600 s, under the hook's 1200 s per-shard bound.
  test("a valid run exits 0 even with a FAIL; --fail-on-fail exits 1; zero attempted exits 2", () => {
    const run = (...a) => Bun.spawnSync(["bun", SCRIPT, "--cases", FIXTURES, ...a], { cwd: REPO, stdout: "pipe", stderr: "pipe" });
    const plain = run();
    expect(plain.exitCode).toBe(0);
    expect(plain.stdout.toString()).toContain("17 of 17 cases attempted");   // s454: + runtime/server-stub; s468: + runtime/server-db, server-db-real
    expect(plain.stdout.toString()).toContain("### §66 twins");
    expect(run("--fail-on-fail").exitCode).toBe(1);
    const none = run("--filter", "no-such-case-anywhere");
    expect(none.exitCode).toBe(2);
    expect(none.stderr.toString()).toContain("zero cases attempted");
  }, { timeout: 600_000 });
});

// s492-rulings-followup (#2414 review, F-2414-2) — every refusal the REAL corpus produces has a feature row. A
// message no row matches is keyed `other: …` (kept, never dropped), but an `other:` row in the report hides
// what the bootstrap would have to build; when this fails, add a row to UNSUPPORTED_FEATURE_RULES for each
// message it prints. Runs the whole default corpus on the bootstrap — `bun scripts/bootstrap-conformance.ts
// --json` in a CHILD process (~70 s idle): in this process a case's runtime half can throw a trap from a
// happy-dom event listener after its own test settled, and bun test reports that stray error as this
// test's failure (measured S492 — `E-CONTRACT-001-RT` from a refinement case); the script tolerates it.
describe("the real corpus: every UNSUPPORTED refusal is classified", () => {
  test("no `other:` feature key and no message-less UNSUPPORTED (fails with the unclassified messages)", () => {
    const dir = mkdtempSync(join(tmpdir(), "bootconf-real-"));
    const out = join(dir, "real.json");
    let r;
    try {
      const p = Bun.spawnSync(["bun", SCRIPT, "--json", out], { cwd: REPO, stdout: "pipe", stderr: "pipe" });
      expect(p.exitCode).toBe(0);
      r = JSON.parse(readFileSync(out, "utf8"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const unclassified = [];
    for (const v of r.verdicts) {
      if (v.bucket !== "UNSUPPORTED") continue;
      if (v.failures.length === 0) unclassified.push(`${v.relDir}: (UNSUPPORTED with no refusal message)`);
      for (const m of v.failures) if (unsupportedFeature(m).startsWith("other:")) unclassified.push(`${v.relDir}: ${m}`);
    }
    expect(unclassified).toEqual([]);
    expect(Object.keys(r.unsupportedFeatures).filter((k) => k.startsWith("other:"))).toEqual([]);
  }, { timeout: 900_000 });
});
