// prewarm-bundles.test.js — the bundle prewarm table cannot drift from the bundles the slices load
// (s492-m1-build-budget; slice-m1/prewarm-bundles.js, scripts/ci-slices.ts THE BUNDLE PREWARM).
//
// CI builds every bundle a leg's steps load BEFORE the steps run, so no test file builds one under its own
// hook budget. A bundle entry missing from BUNDLES would quietly go back to being built inside the first
// test file's `beforeAll` — and on a slow runner, killed there, file after file. So every bundle-loading
// call in compiler/self-host-v2 (and scrml-boot's) must name an entry the table has.
// Static: reads sources only, builds nothing.

import { describe, test, expect } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { BUNDLES } from "./prewarm-bundles.js";

const SHV2 = join(import.meta.dir, "..");
const REPO = join(SHV2, "..", "..");

function sources(dir, out = []) {
  for (const e of readdirSync(dir)) {
    if (e === "node_modules") continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.(js|ts)$/.test(e)) out.push(p);
  }
  return out;
}

// A bundle-loading call whose entry is a literal `join(<root>, "<dir>", "<file>.scrml")`.
const LITERAL = /\b(?:loadBundle|bundleChunks)\(\s*join\(\s*(?:SELF_HOST_V2|SHV2)\s*,\s*"([^"]+)"\s*,\s*"([^"]+\.scrml)"\s*\)/g;
// Every call (not the definitions): those the literal form does not match are listed, never skipped.
const ANY = /\b(?:loadBundle|bundleChunks)\(/g;
// Calls that forward a caller's entry (the harness's own plumbing; the prewarm's).
const FORWARDING = /\b(?:loadBundle|bundleChunks)\(\s*bundle\s*,\s*modules\s*\)/g;

describe("the bundle prewarm table covers every bundle the slices load", () => {
  const files = [...sources(SHV2), join(REPO, "scripts", "scrml-boot.ts")].filter((f) => !f.endsWith("bundle-cache.test.js"));
  const entries = new Set(Object.values(BUNDLES).map((b) => b.entry));

  test("every literal bundle entry is in BUNDLES", () => {
    const missing = [];
    for (const f of files) {
      for (const m of readFileSync(f, "utf8").matchAll(LITERAL)) {
        const entry = `${m[1]}/${m[2]}`;
        if (!entries.has(entry)) missing.push(`${relative(REPO, f)}: ${entry}`);
      }
    }
    expect(missing).toEqual([]);
  });

  test("no bundle-loading call has an entry this test cannot read", () => {
    const unread = [];
    for (const f of files) {
      const src = readFileSync(f, "utf8").replace(/\bfunction\s+(?:loadBundle|bundleChunks)\(/g, "");
      const all = [...src.matchAll(ANY)].length;
      const known = [...src.matchAll(LITERAL)].length + [...src.matchAll(FORWARDING)].length;
      if (all !== known) unread.push(`${relative(REPO, f)}: ${all - known} call(s)`);
    }
    expect(unread).toEqual([]);
  });

  test("scrml-boot's bundle (the slice-m2 entry) is in BUNDLES", () => {
    const src = readFileSync(join(REPO, "scripts", "scrml-boot.ts"), "utf8");
    const m = /const bundle = join\(SHV2, "([^"]+)", "([^"]+\.scrml)"\)/.exec(src);
    expect(m).not.toBeNull();
    expect(entries.has(`${m[1]}/${m[2]}`)).toBe(true);
  });

  test("every BUNDLES entry exists", () => {
    for (const b of Object.values(BUNDLES)) expect(statSync(join(SHV2, b.entry)).isFile()).toBe(true);
  });
});
