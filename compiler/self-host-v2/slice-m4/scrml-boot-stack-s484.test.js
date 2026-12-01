// scrml-boot-stack-s484.test.js — s484-boot-stack: `scrml-boot` relaunches itself once with a bigger stack
// (RLIMIT_STACK via `ulimit -s` + BUN_JSC_maxPerThreadStackUsage; scripts/scrml-boot.ts "The stack"), so a
// program that recurses past JavaScriptCore's default per-thread budget compiles instead of ending in
// "Maximum call stack size exceeded" (an internal error, exit 2).
//
//   S1  20,000 nested parentheses: exit 2 / RangeError on the default stack (SCRML_BOOT_STACK_MB=0, the
//       behaviour before this lane), exit 0 under the relaunch. Fails before the lane (no relaunch: exit 2).
//   S2  the relaunch keeps the exit statuses: 1 for a compile error, 2 for usage (2 for an internal crash
//       in the child: scrml-boot-backfill-s474.test.js T2, which pins it on the default stack and on an
//       8 MiB relaunch).
//   S3  bootStackMb — the size and the cases that do not relaunch (Windows, the child itself, 0).
// POSIX only for S1 / S2 (Windows does not relaunch; the slice-m4 suite does not run there).

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const ROOT = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(ROOT, "scripts", "scrml-boot.ts");
const posix = process.platform !== "win32";
// 20,000 nested parentheses: the bootstrap parser recurses per level; < 20,000 fit the default budget
const DEEP = "<program>\n  let <x:int=" + "(".repeat(20000) + "1" + ")".repeat(20000) + "/>\n  <main><p>${@x}</p></main>\n</program>\n";

let tmp;
beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "scrml-boot-stack-s484-"));
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function boot(args, env = {}) {
  const e = { ...process.env, NO_COLOR: "1", ...env };
  // the test's own process must not look like a relaunched child, or like a user who turned it off
  if (!("SCRML_BOOT_STACK_CHILD" in env)) delete e.SCRML_BOOT_STACK_CHILD;
  if (!("SCRML_BOOT_STACK_MB" in env)) delete e.SCRML_BOOT_STACK_MB;
  const p = Bun.spawnSync(["bun", CLI, ...args], { cwd: ROOT, env: e, stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
}

function source(name, text) {
  const f = join(tmp, name);
  writeFileSync(f, text);
  return f;
}

describe.if(posix)("S1 — a program deeper than the default stack compiles", () => {
  test("20,000 nested parentheses: exit 0 under the relaunch; exit 2 (RangeError) on the default stack", () => {
    const f = source("deep.scrml", DEEP);
    const ok = boot(["compile", f, "-o", join(tmp, "deep-out")]);
    expect({ code: ok.code, err: ok.err }).toEqual({ code: 0, err: "" });
    expect(ok.out).toContain("✓ compiled");
    expect(existsSync(join(tmp, "deep-out", "program.client.js"))).toBe(true);
    // the same program without the relaunch: what every run did before s484-boot-stack
    const off = boot(["compile", f, "-o", join(tmp, "deep-off")], { SCRML_BOOT_STACK_MB: "0" });
    expect(off.code).toBe(2);
    expect(off.err).toContain("scrml-boot: internal error");
    expect(off.err).toContain("Maximum call stack size exceeded");
    expect(existsSync(join(tmp, "deep-off"))).toBe(false);
  }, 120000);
});

describe.if(posix)("S2 — the relaunch keeps the exit statuses", () => {
  test("a compile error exits 1 with its diagnostic", () => {
    const r = boot(["compile", source("err.scrml", "<program><p>${@nope}</p></program>\n"), "--format", "line", "-o", join(tmp, "err-out")]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("error [E-STATE-UNDECLARED]");
  }, 120000);

  test("a usage error exits 2; --help exits 0", () => {
    expect(boot(["compile", join(tmp, "missing.scrml")]).code).toBe(2);
    expect(boot([]).code).toBe(2);
    expect(boot(["--help"]).code).toBe(0);
  }, 120000);
  // an internal crash in the relaunched child (exit 2): scrml-boot-backfill-s474.test.js T2, "an 8 MiB relaunch"
});

describe("S3 — bootStackMb: when and how big", () => {
  test("default 1024 MiB; SCRML_BOOT_STACK_MB sets it, clamped to [8, 4096]; 0 / negative = no relaunch", async () => {
    const { bootStackMb, BOOT_STACK_MB } = await import(CLI);
    expect(BOOT_STACK_MB).toBe(1024);
    expect(bootStackMb({}, "linux")).toBe(1024);
    expect(bootStackMb({ SCRML_BOOT_STACK_MB: "" }, "linux")).toBe(1024);
    expect(bootStackMb({ SCRML_BOOT_STACK_MB: "256" }, "darwin")).toBe(256);
    expect(bootStackMb({ SCRML_BOOT_STACK_MB: "2" }, "linux")).toBe(8);
    expect(bootStackMb({ SCRML_BOOT_STACK_MB: "99999" }, "linux")).toBe(4096);
    expect(bootStackMb({ SCRML_BOOT_STACK_MB: "junk" }, "linux")).toBe(1024);
    expect(bootStackMb({ SCRML_BOOT_STACK_MB: "0" }, "linux")).toBe(null);
    expect(bootStackMb({ SCRML_BOOT_STACK_MB: "-1" }, "linux")).toBe(null);
  });

  test("never on Windows, never again in the relaunched child", async () => {
    const { bootStackMb } = await import(CLI);
    expect(bootStackMb({}, "win32")).toBe(null);
    expect(bootStackMb({ SCRML_BOOT_STACK_MB: "512" }, "win32")).toBe(null);
    expect(bootStackMb({ SCRML_BOOT_STACK_CHILD: "1" }, "linux")).toBe(null);
  });
});
