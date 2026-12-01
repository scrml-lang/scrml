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
//   S3  bootStackMb — the size and the cases that do not relaunch (Windows, 0, --inspect*, BUN_INSPECT);
//       stackChildParent — the child role comes from the hidden argv marker only, and only with a pid in it;
//       S3b a malformed marker is stripped and ignored (s484 r2 R2, R4; r3 N4).
//   S4  the cap compiles (s484 r1 F1: 4096 MiB = a 2^32 JSC option, which bun cannot start with).
//   S5  the child dies with its parent (s484 r1 F2): a SIGKILLed parent's `dev` child exits, the port closes
//       (r3 N1: a zombie leader whose other threads still run is alive, and the port is polled until closed).
//   S5b ... and so does a child busy in a long synchronous compile (s484 r2 R1: the watchdog is a Worker).
//   S6  dropRelaunchEnv, and a scrml-boot spawned with Bun.spawn's default environment from inside a
//       relaunched child runs normally (s484 r2 R2: that environment still carries the relaunch's variables).
//   S7  a child killed by a core-dumping signal: the parent exits 128+n and is not re-raised (s484 r2 R5).
//   S8  under a finite address-space limit (`ulimit -v`) the stack is raised only at or above
//       max(16 GiB, 8 × the size + 8 GiB) (s484 r2 R3, r3 N2).
// POSIX only for S1 / S2 / S4–S8 (Windows does not relaunch; the slice-m4 suite does not run there).
//
// HERMETIC (s484 r1 F4): the tests may run under the big stack the docs recommend for a whole test run
// (`ulimit -S -s 1048576; BUN_JSC_maxPerThreadStackUsage=…`), so every spawn strips the relaunch's
// variables, and a "default stack" leg sets an explicit 8 MiB soft limit instead of inheriting one.

import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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
// a ring of N marked render declarations, each rendering the next twice: seconds of synchronous analysis
// (the analyze-unfold ring, docs/known-gaps.md). On the 1 GiB relaunch, unloaded (s484 r3, n=2 each):
// ring1000 6.0 s, ring1200 8.8–9.2 s, ring1400 12.5 s
function ring(n) {
  let s = "<program>\n";
  for (let i = 0; i < n; i++) {
    const nx = `r${(i + 1) % n}`;
    s += `<r${i} d:int=3>\n</> renders <g><b>x${i}</b><math><${nx} d=(d - 1) if=(d > 0)/></math><annotation-xml><svg><${nx} d=(d - 1) if=(d > 0)/></svg></annotation-xml></g>\n`;
  }
  return s + '<main id="o"><svg><r0/></svg></main>\n</program>\n';
}

/** Whether something accepts a TCP connection on 127.0.0.1:port (raw TCP: a shard may have happy-dom's global fetch). */
function listening(port) {
  return new Promise((res) => {
    const s = tcpConnect(port, "127.0.0.1", () => { s.destroy(); res(true); });
    s.on("error", () => res(false));
  });
}

/** A process's state letter from /proc (null when there is no such process). */
function procState(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[0];
  } catch { return null; }
}

/** A process's thread count from /proc (0 when there is no such process). */
function procThreads(pid) {
  try {
    const m = /^Threads:\s*(\d+)/m.exec(readFileSync(`/proc/${pid}/status`, "utf8"));
    return m ? Number(m[1]) : 0;
  } catch { return 0; }
}

/**
 * Whether a process still runs. A zombie ("Z") counts as gone only once it is its thread group's last thread:
 * a SIGKILLed multithreaded process's leader shows "Z" while its other threads still exit, and they hold the
 * fd table — a listening socket stays open for that 5–15 ms (s484 r3 N1, the r2 review's zprobe).
 */
const alive = (pid) => {
  const s = procState(pid);
  if (s === null || s === "X") return false;
  return s !== "Z" || procThreads(pid) > 1;
};

/** Whether the port stops accepting connections within `ms` (polled: the property a user sees). */
async function closedWithin(port, ms) {
  const end = Date.now() + ms;
  while (await listening(port)) {
    if (Date.now() > end) return false;
    await Bun.sleep(50);
  }
  return true;
}

/** The pids whose parent is `pid`, from /proc (no procps needed; s484 r2 R7). */
function childrenOf(pid) {
  const kids = [];
  for (const d of readdirSync("/proc")) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const stat = readFileSync(`/proc/${d}/stat`, "utf8");
      if (Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]) === pid) kids.push(Number(d));
    } catch { /* gone */ }
  }
  return kids;
}

let tmp;
beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "scrml-boot-stack-s484-"));
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** The env a spawned scrml-boot gets: the relaunch's variables stripped unless the test sets them. */
function bootEnv(env) {
  const e = { ...process.env, NO_COLOR: "1", ...env };
  // the test's own process must not look like a user who turned it off / set JSC / runs a debugger
  for (const k of ["SCRML_BOOT_STACK_CHILD", "SCRML_BOOT_STACK_OWNS_JSC", "SCRML_BOOT_STACK_MB", "BUN_JSC_maxPerThreadStackUsage", "BUN_INSPECT"]) {
    if (!(k in env)) delete e[k];
  }
  return e;
}

function boot(args, env = {}, { defaultStack = false, sh = null } = {}) {
  const cmd = sh && posix ? ["/bin/sh", "-c", sh, "sh", "bun", CLI, ...args]
    : defaultStack && posix ? ["/bin/sh", "-c", DEFAULT_STACK_SH, "sh", "bun", CLI, ...args] : ["bun", CLI, ...args];
  const p = Bun.spawnSync(cmd, { cwd: ROOT, env: bootEnv(env), stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode, signal: p.signalCode ?? null, out: p.stdout.toString(), err: p.stderr.toString() };
}

function source(name, text) {
  const f = join(tmp, name);
  writeFileSync(f, text);
  return f;
}

/** Start `scrml-boot dev` (via `/bin/sh -c sh` when given); resolves once it serves, with the relaunched child's pid. */
async function devUp(name, sh = null) {
  const f = source(name + ".scrml", HELLO);
  const args = ["dev", f, "-o", join(tmp, name + "-out"), "--port", "0"];
  const p = Bun.spawn(sh ? ["/bin/sh", "-c", sh, "sh", "bun", CLI, ...args] : ["bun", CLI, ...args], {
    cwd: ROOT, env: bootEnv({}), stdout: "pipe", stderr: "pipe",
  });
  const reader = p.stderr.getReader();
  let log = "";
  const end = Date.now() + 120000;
  while (!/http:\/\/127\.0\.0\.1:\d+\//.test(log)) {
    if (Date.now() > end) { p.kill("SIGKILL"); throw new Error("dev server: timed out\n" + log); }
    const { value, done } = await reader.read();
    if (done) throw new Error("dev server exited:\n" + log);
    log += new TextDecoder().decode(value);
  }
  reader.releaseLock();
  const port = Number(/http:\/\/127\.0\.0\.1:(\d+)\//.exec(log)[1]);
  const kids = childrenOf(p.pid);
  return { p, port, kids, child: kids.length === 1 ? kids[0] : 0 };
}

async function waitGone(pid, ms) {
  const end = Date.now() + ms;
  while (alive(pid) && Date.now() < end) await Bun.sleep(50);
  return !alive(pid);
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

describe("S3 — bootStackMb: when and how big; stackChildParent: who is the child", () => {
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

  test("never on Windows, never under a debugger (--inspect*, BUN_INSPECT); an env marker is not a role", async () => {
    const { bootStackMb } = await import(CLI);
    expect(bootStackMb({}, "win32", [])).toBe(null);
    expect(bootStackMb({ SCRML_BOOT_STACK_MB: "512" }, "win32", [])).toBe(null);
    for (const a of ["--inspect", "--inspect=127.0.0.1:9229", "--inspect-brk", "--inspect-wait"]) {
      expect([a, bootStackMb({}, "linux", [a])]).toEqual([a, null]);
    }
    expect(bootStackMb({ BUN_INSPECT: "127.0.0.1:39565" }, "linux", [])).toBe(null);
    expect(bootStackMb({ BUN_INSPECT: "ws://localhost:6499/x" }, "linux", [])).toBe(null);
    expect(bootStackMb({ BUN_INSPECT: "" }, "linux", [])).toBe(1024);
    // r1's env marker leaked through Bun.spawn's start-time environment (s484 r2 R2): it no longer means anything
    expect(bootStackMb({ SCRML_BOOT_STACK_CHILD: "4242" }, "linux", [])).toBe(1024);
  });

  test("the child role is the hidden first argument --scrml-boot-stack-child=<pid>, and nothing else", async () => {
    const { stackChildParent, STACK_CHILD_ARG } = await import(CLI);
    expect(STACK_CHILD_ARG).toBe("--scrml-boot-stack-child=");
    expect(stackChildParent(["--scrml-boot-stack-child=4242", "compile", "x.scrml"])).toBe(4242);
    expect(stackChildParent(["--scrml-boot-stack-child=1", "compile"])).toBe(1);
    // only a positive decimal integer is a pid (s484 r3 N4): anything else is not a child's marker
    for (const v of ["junk", "", "0", "-5", "1e3", "0x10", "007", " 42", "42 ", "4.2", "99999999999999999999"]) {
      expect([v, stackChildParent([STACK_CHILD_ARG + v, "compile"])]).toEqual([v, null]);
    }
    expect(stackChildParent(["compile", "--scrml-boot-stack-child=4242"])).toBe(null);
    expect(stackChildParent(["compile", "x.scrml"])).toBe(null);
    expect(stackChildParent([])).toBe(null);
  });
});

describe.if(posix)("S3b — a malformed child marker is stripped and ignored", () => {
  test("--scrml-boot-stack-child=<not a pid> --help: the help, exit 0 (a launcher, not a child; not an unknown argument)", () => {
    for (const v of ["junk", "-5", "0x10"]) {
      const r = boot(["--scrml-boot-stack-child=" + v, "--help"]);
      expect({ v, code: r.code }).toEqual({ v, code: 0 });
      expect(r.out + r.err).toContain("SCRML_BOOT_STACK_MB");
    }
  }, 120000);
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
    const { p, port, kids, child } = await devUp("dev");
    try {
      expect(kids.length).toBe(1);
      expect(await listening(port)).toBe(true);
      process.kill(p.pid, "SIGKILL");
      await p.exited;
      expect(await waitGone(child, 5000)).toBe(true);
      // polled, not read once: under load a socket can outlive its process's /proc state by milliseconds
      expect(await closedWithin(port, 5000)).toBe(true);
    } finally {
      try { p.kill("SIGKILL"); } catch { /* gone */ }
      if (child) try { process.kill(child, "SIGKILL"); } catch { /* gone */ }
    }
  }, 180000);

  test("S5b: SIGKILL to a parent whose child is in a long synchronous compile: the child exits within a few seconds", async () => {
    // a ring of 1200 marked declarations: ~9 s of analysis on the main thread (it ends in errors), 6× the
    // kill delay below, so a runner twice as fast still kills it mid-compile (s484 r3 N5)
    const f = source("ring.scrml", ring(1200));
    const p = Bun.spawn(["bun", CLI, "compile", f, "-o", join(tmp, "ring-out")], { cwd: ROOT, env: bootEnv({}), stdout: "pipe", stderr: "pipe" });
    let child = 0;
    try {
      const end = Date.now() + 60000;
      while (!child && Date.now() < end) { await Bun.sleep(50); child = childrenOf(p.pid)[0] ?? 0; }
      expect(child).toBeGreaterThan(0);
      await Bun.sleep(1500); // well into the compile
      expect(alive(child)).toBe(true);
      process.kill(p.pid, "SIGKILL");
      await p.exited;
      const t0 = Date.now();
      expect(await waitGone(child, 5000)).toBe(true);
      const err = await new Response(p.stderr).text();
      // cut short by the watchdog, not finished: no summary line
      expect({ ms: Date.now() - t0 < 5000, err: err.trim() }).toEqual({ ms: true, err: "scrml-boot: the launching process is gone; exiting" });
    } finally {
      try { p.kill("SIGKILL"); } catch { /* gone */ }
      if (child) try { process.kill(child, "SIGKILL"); } catch { /* gone */ }
    }
  }, 180000);
});

describe("S6 — the relaunch's environment, and a scrml-boot spawned from inside a relaunched child", () => {
  test("dropRelaunchEnv: the JSC option goes only when a scrml-boot set it", async () => {
    const { dropRelaunchEnv } = await import(CLI);
    const owned = { SCRML_BOOT_STACK_OWNS_JSC: "1", BUN_JSC_maxPerThreadStackUsage: "1073741824", KEEP: "x" };
    dropRelaunchEnv(owned);
    expect(owned).toEqual({ KEEP: "x" });
    const users = { BUN_JSC_maxPerThreadStackUsage: "60000000" };
    dropRelaunchEnv(users);
    expect(users).toEqual({ BUN_JSC_maxPerThreadStackUsage: "60000000" });
  });

  test.if(posix)("user code in a relaunched child Bun.spawns scrml-boot with the default env: it compiles (exit 0)", () => {
    // the environment a relaunched child starts with (plus r1's leaked pid marker), on an 8 MiB stack; the
    // user code does what the child does (dropRelaunchEnv), then spawns with Bun.spawnSync's default env —
    // which in bun is the START-TIME environment, so the relaunch's variables still reach the nested process
    const inner = source("inner.js", `
      const { dropRelaunchEnv } = await import(${JSON.stringify(CLI)});
      dropRelaunchEnv();
      delete process.env.SCRML_BOOT_STACK_CHILD;
      const seen = Bun.spawnSync(["/bin/sh", "-c", "echo $SCRML_BOOT_STACK_OWNS_JSC/$BUN_JSC_maxPerThreadStackUsage/$SCRML_BOOT_STACK_CHILD"], { stdout: "pipe" });
      const r = Bun.spawnSync([process.execPath, ${JSON.stringify(CLI)}, "compile", ${JSON.stringify(source("nested.scrml", DEEP))}, "-o", ${JSON.stringify(join(tmp, "nested-out"))}], { stdout: "pipe", stderr: "pipe" });
      console.log(JSON.stringify({ seen: seen.stdout.toString().trim(), code: r.exitCode, err: r.stderr.toString(), out: r.stdout.toString() }));
    `);
    const env = bootEnv({ SCRML_BOOT_STACK_CHILD: String(process.pid), SCRML_BOOT_STACK_OWNS_JSC: "1", BUN_JSC_maxPerThreadStackUsage: "8388608" });
    const p = Bun.spawnSync(["/bin/sh", "-c", DEFAULT_STACK_SH, "sh", "bun", inner], { cwd: tmp, env, stdout: "pipe", stderr: "pipe" });
    const r = JSON.parse(p.stdout.toString().trim().split("\n").pop());
    // the premise: the deletes did not reach Bun.spawn's default env
    expect(r.seen).toBe(`1/8388608/${process.pid}`);
    // the nested scrml-boot is a fresh launcher (not a "child" of a parent it does not have: no exit 129),
    // and replaces the leaked 8 MiB option with its own 1 GiB, so 20,000 parentheses compile
    expect({ code: r.code, err: r.err }).toEqual({ code: 0, err: "" });
    expect(r.out).toContain("✓ compiled");
  }, 120000);
});

describe.if(posix)("S7 — a child killed by a signal: re-raised when it terminates, 128+n when it dumps core", () => {
  for (const [sig, n, raised] of [["SIGQUIT", 3, false], ["SIGTERM", 15, true]]) {
    test(`${sig} to the child alone: the parent ${raised ? "dies of it" : `exits ${128 + n} and is not killed by it`}`, async () => {
      const { p, kids, child } = await devUp("sig-" + sig, 'ulimit -c 0 2>/dev/null; exec "$@"');
      try {
        expect(kids.length).toBe(1);
        process.kill(child, sig);
        await p.exited;
        expect({ code: p.exitCode, signal: p.signalCode ?? null }).toEqual(raised ? { code: null, signal: sig } : { code: 128 + n, signal: null });
      } finally {
        try { p.kill("SIGKILL"); } catch { /* gone */ }
        if (child) try { process.kill(child, "SIGKILL"); } catch { /* gone */ }
      }
    }, 180000);
  }
});

describe.if(posix)("S8 — under a finite address-space limit the stack is raised only at max(16 GiB, 8 × size + 8 GiB)", () => {
  // with RLIMIT_AS too small, the raised stack's growth hits it before JSC's budget: a segfault (s484 r2 R3)
  const AS = (kib) => `ulimit -c 0 2>/dev/null; ulimit -S -s 8192 2>/dev/null; ulimit -v ${kib} || exit 99; exec "$@"`;
  const GiB = 1024 * 1024; // KiB

  test("ulimit -v 4 GiB: hello compiles; 20,000 parentheses end in the RangeError (exit 2), not a SIGSEGV", () => {
    const hello = boot(["compile", source("as-hello.scrml", HELLO), "-o", join(tmp, "as-hello")], {}, { sh: AS(4 * GiB) });
    expect({ code: hello.code, err: hello.err }).toEqual({ code: 0, err: "" });
    const deep = boot(["compile", source("as-deep.scrml", DEEP), "-o", join(tmp, "as-deep")], {}, { sh: AS(4 * GiB) });
    expect({ code: deep.code, signal: deep.signal }).toEqual({ code: 2, signal: null });
    expect(deep.err).toContain("Maximum call stack size exceeded");
  }, 120000);

  test("at the threshold the stack is raised; 1 KiB below it, it is not (s484 r3 N2)", () => {
    const f = source("as-deep-t.scrml", DEEP);
    const run = (kib, env, out) => boot(["compile", f, "-o", join(tmp, out)], env, { sh: AS(kib) });
    // the default 1 GiB: the threshold is the 16 GiB floor
    const at16 = run(16 * GiB, {}, "as-t16");
    expect({ code: at16.code, signal: at16.signal, err: at16.err }).toEqual({ code: 0, signal: null, err: "" });
    const below16 = run(16 * GiB - 1, {}, "as-t16b");
    expect({ code: below16.code, signal: below16.signal }).toEqual({ code: 2, signal: null });
    expect(below16.err).toContain("Maximum call stack size exceeded");
    // 2 GiB: 8 × 2 + 8 = 24 GiB, so 16 GiB is below it
    const big16 = run(16 * GiB, { SCRML_BOOT_STACK_MB: "2048" }, "as-b16");
    expect({ code: big16.code, signal: big16.signal }).toEqual({ code: 2, signal: null });
    const big24 = run(24 * GiB, { SCRML_BOOT_STACK_MB: "2048" }, "as-b24");
    expect({ code: big24.code, signal: big24.signal, err: big24.err }).toEqual({ code: 0, signal: null, err: "" });
  }, 180000);
});
