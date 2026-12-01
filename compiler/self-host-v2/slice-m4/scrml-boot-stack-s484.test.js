// scrml-boot-stack-s484.test.js — s484-boot-stack: `scrml-boot` relaunches itself once with a bigger stack
// (RLIMIT_STACK via `ulimit -S -s` + BUN_JSC_maxPerThreadStackUsage; scripts/scrml-boot.ts "The stack"), so a
// program that recurses past JavaScriptCore's default per-thread budget compiles instead of ending in
// "Maximum call stack size exceeded" (an internal error, exit 2).
//
//   S1  20,000 nested parentheses: exit 2 / RangeError on the default stack (SCRML_BOOT_STACK_MB=0 under an
//       8 MiB soft limit, the behaviour before this lane), exit 0 under the relaunch. Fails before the lane
//       (no relaunch: exit 2).
//   S2  the relaunch keeps the exit statuses: 1 for a compile error, 2 for usage (2 for an internal crash
//       in the child: scrml-boot-backfill-s474.test.js T2, which pins it on the default stack and on an
//       8 MiB relaunch).
//   S3  bootStackMb — the size and the cases that do not relaunch (Windows, the child itself, 0, --inspect).
//   S4  the cap compiles (s484 r1 F1: 4096 MiB = a 2^32 JSC option, which bun cannot start with).
//   S5  the child dies with its parent (s484 r1 F2): a SIGKILLed parent's `dev` child exits, the port closes.
//   S6  adoptChildRole — the child's own environment is dropped (s484 r1 F6).
// POSIX only for S1 / S2 / S4 / S5 (Windows does not relaunch; the slice-m4 suite does not run there).
//
// HERMETIC (s484 r1 F4): the tests may run under the big stack the docs recommend for a whole test run
// (`ulimit -S -s 1048576; BUN_JSC_maxPerThreadStackUsage=…`), so every spawn strips the relaunch's
// variables, and a "default stack" leg sets an explicit 8 MiB soft limit instead of inheriting one.

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { connect as tcpConnect } from "node:net";

const ROOT = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(ROOT, "scripts", "scrml-boot.ts");
const posix = process.platform !== "win32";
// 20,000 nested parentheses: the bootstrap parser recurses per level; < 20,000 fit the default budget
const DEEP = "<program>\n  let <x:int=" + "(".repeat(20000) + "1" + ")".repeat(20000) + "/>\n  <main><p>${@x}</p></main>\n</program>\n";
const HELLO = "<program>\n  <main><p>hi</p></main>\n</program>\n";
// the stack a plain `bun` gets by default (Linux / glibc's 8 MiB), set explicitly so an inherited one cannot leak in
const DEFAULT_STACK_SH = 'ulimit -S -s 8192 2>/dev/null; exec "$@"';

/** Whether something accepts a TCP connection on 127.0.0.1:port (raw TCP: a shard may have happy-dom's global fetch). */
function listening(port) {
  return new Promise((res) => {
    const s = tcpConnect(port, "127.0.0.1", () => { s.destroy(); res(true); });
    s.on("error", () => res(false));
  });
}

let tmp;
beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "scrml-boot-stack-s484-"));
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** The env a spawned scrml-boot gets: the relaunch's variables stripped unless the test sets them. */
function bootEnv(env) {
  const e = { ...process.env, NO_COLOR: "1", ...env };
  // the test's own process must not look like a relaunched child, or like a user who turned it off / set JSC
  for (const k of ["SCRML_BOOT_STACK_CHILD", "SCRML_BOOT_STACK_OWNS_JSC", "SCRML_BOOT_STACK_MB", "BUN_JSC_maxPerThreadStackUsage"]) {
    if (!(k in env)) delete e[k];
  }
  return e;
}

function boot(args, env = {}, { defaultStack = false } = {}) {
  const cmd = defaultStack && posix ? ["/bin/sh", "-c", DEFAULT_STACK_SH, "sh", "bun", CLI, ...args] : ["bun", CLI, ...args];
  const p = Bun.spawnSync(cmd, { cwd: ROOT, env: bootEnv(env), stdout: "pipe", stderr: "pipe" });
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
    // under an 8 MiB soft limit, so the relaunch (not an inherited big stack) is what makes it compile
    const ok = boot(["compile", f, "-o", join(tmp, "deep-out")], {}, { defaultStack: true });
    expect({ code: ok.code, err: ok.err }).toEqual({ code: 0, err: "" });
    expect(ok.out).toContain("✓ compiled");
    expect(existsSync(join(tmp, "deep-out", "program.client.js"))).toBe(true);
    // the same program without the relaunch: what every run did before s484-boot-stack
    const off = boot(["compile", f, "-o", join(tmp, "deep-off")], { SCRML_BOOT_STACK_MB: "0" }, { defaultStack: true });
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
  test("default 1024 MiB; SCRML_BOOT_STACK_MB sets it, clamped to [8, 2048]; 0 / negative = no relaunch", async () => {
    const { bootStackMb, BOOT_STACK_MB, BOOT_STACK_MAX_MB } = await import(CLI);
    expect(BOOT_STACK_MB).toBe(1024);
    expect(BOOT_STACK_MAX_MB).toBe(2048);
    expect(bootStackMb({}, "linux", [])).toBe(1024);
    expect(bootStackMb({ SCRML_BOOT_STACK_MB: "" }, "linux", [])).toBe(1024);
    expect(bootStackMb({ SCRML_BOOT_STACK_MB: "256" }, "darwin", [])).toBe(256);
    expect(bootStackMb({ SCRML_BOOT_STACK_MB: "2" }, "linux", [])).toBe(8);
    expect(bootStackMb({ SCRML_BOOT_STACK_MB: "2048" }, "linux", [])).toBe(2048);
    expect(bootStackMb({ SCRML_BOOT_STACK_MB: "4096" }, "linux", [])).toBe(2048);
    expect(bootStackMb({ SCRML_BOOT_STACK_MB: "99999" }, "linux", [])).toBe(2048);
    expect(bootStackMb({ SCRML_BOOT_STACK_MB: "junk" }, "linux", [])).toBe(1024);
    expect(bootStackMb({ SCRML_BOOT_STACK_MB: "0" }, "linux", [])).toBe(null);
    expect(bootStackMb({ SCRML_BOOT_STACK_MB: "-1" }, "linux", [])).toBe(null);
  });

  test("never on Windows, never again in the relaunched child, never under --inspect", async () => {
    const { bootStackMb } = await import(CLI);
    expect(bootStackMb({}, "win32", [])).toBe(null);
    expect(bootStackMb({ SCRML_BOOT_STACK_MB: "512" }, "win32", [])).toBe(null);
    expect(bootStackMb({ SCRML_BOOT_STACK_CHILD: "1" }, "linux", [])).toBe(null);
    expect(bootStackMb({ SCRML_BOOT_STACK_CHILD: "4242" }, "linux", [])).toBe(null);
    for (const a of ["--inspect", "--inspect=127.0.0.1:9229", "--inspect-brk", "--inspect-wait"]) {
      expect([a, bootStackMb({}, "linux", [a])]).toEqual([a, null]);
    }
  });
});

describe.if(posix)("S4 — the cap compiles (4096 MiB would not start bun)", () => {
  test("SCRML_BOOT_STACK_MB at the cap, and far above it, compiles a program: exit 0", () => {
    const f = source("hello.scrml", HELLO);
    for (const mb of ["2048", "99999"]) {
      const r = boot(["compile", f, "-o", join(tmp, `cap-${mb}`)], { SCRML_BOOT_STACK_MB: mb });
      expect({ mb, code: r.code, err: r.err }).toEqual({ mb, code: 0, err: "" });
      expect(r.out).toContain("✓ compiled");
    }
  }, 120000);
});

describe.if(posix)("S5 — the relaunched child dies with its parent", () => {
  test("SIGKILL to a `dev` parent: the child exits within a few seconds and the port closes", async () => {
    const f = source("dev.scrml", HELLO);
    const p = Bun.spawn(["bun", CLI, "dev", f, "-o", join(tmp, "dev-out"), "--port", "0"], {
      cwd: ROOT, env: bootEnv({}), stdout: "pipe", stderr: "pipe",
    });
    const reader = p.stderr.getReader();
    let log = "";
    let child = 0;
    try {
      const end = Date.now() + 120000;
      while (!/http:\/\/127\.0\.0\.1:\d+\//.test(log)) {
        if (Date.now() > end) throw new Error("dev server: timed out\n" + log);
        const { value, done } = await reader.read();
        if (done) throw new Error("dev server exited:\n" + log);
        log += new TextDecoder().decode(value);
      }
      const port = Number(/http:\/\/127\.0\.0\.1:(\d+)\//.exec(log)[1]);
      const kids = Bun.spawnSync(["pgrep", "-P", String(p.pid)], { stdout: "pipe" }).stdout.toString().trim().split("\n").filter(Boolean);
      expect(kids.length).toBe(1);
      child = Number(kids[0]);
      expect(await listening(port)).toBe(true);
      process.kill(p.pid, "SIGKILL");
      await p.exited;
      const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
      const gone = Date.now() + 5000;
      while (alive(child) && Date.now() < gone) await Bun.sleep(100);
      expect(alive(child)).toBe(false);
      expect(await listening(port)).toBe(false);
    } finally {
      try { p.kill("SIGKILL"); } catch { /* gone */ }
      if (child) try { process.kill(child, "SIGKILL"); } catch { /* gone */ }
    }
  }, 180000);
});

describe("S6 — adoptChildRole drops the relaunch's environment", () => {
  test("SCRML_BOOT_STACK_CHILD goes; the JSC option goes only when the parent set it", async () => {
    const { adoptChildRole } = await import(CLI);
    const owned = { SCRML_BOOT_STACK_CHILD: "1", SCRML_BOOT_STACK_OWNS_JSC: "1", BUN_JSC_maxPerThreadStackUsage: "1073741824", KEEP: "x" };
    adoptChildRole(owned);
    expect(owned).toEqual({ KEEP: "x" });
    const users = { SCRML_BOOT_STACK_CHILD: "1", BUN_JSC_maxPerThreadStackUsage: "60000000" };
    adoptChildRole(users);
    expect(users).toEqual({ BUN_JSC_maxPerThreadStackUsage: "60000000" });
  });
});
