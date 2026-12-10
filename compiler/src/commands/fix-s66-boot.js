// fix-s66-boot.js — SPIKE (s488-fix-s66-reads-spike): the bootstrap's PARSER, loaded in-process for
// `scrml fix --s66`, so a §66 declaration's text can be read (s66DeclReads in fix-s66.js).
//
// impl#1 holds a §66 declaration as a markup element and cannot show what it reads; the bootstrap
// (compiler/self-host-v2, scrml compiled by impl#1) parses §66 text natively. The bundle is the slice-m2
// one (loadM2: lex → parse → analyze → lower), built by impl#1 and kept in the content-keyed disk cache
// (slice-m1/bundle-cache.js; `$SCRML_BOOT_CACHE_DIR`, else `$XDG_CACHE_HOME/scrml/boot-bundle`, else
// `~/.cache/scrml/boot-bundle`). Measured S488: a cache MISS builds in a child process (~50 s, ~2.4 GB
// peak RSS); a hit evaluates the stored chunks (~90 ms, ~170 MB).
//
// Fail closed: any failure to load (the bootstrap sources absent — the published `files` list does not
// carry compiler/self-host-v2 — a build refused, a throw) answers `null`, and the caller keeps S486's
// half-migrated refusal. `SCRML_FIX_S66_BOOT=0` switches it off (the refusal, as before).

import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { join } from "node:path";

const HARNESS = join(import.meta.dir, "..", "..", "self-host-v2", "slice-m2", "harness.js");

let cached; // undefined: not tried; null: unavailable; else { parseFile, why }
let failure = "";

/**
 * The bootstrap's `parse.parseFile(path, src, firstId)` — or null when it cannot be loaded (`bootWhy()`
 * says why). Loaded once per process, synchronously (fixS66 is synchronous).
 */
export function bootParseFile() {
  if (cached !== undefined) return cached;
  cached = null;
  if (process.env.SCRML_FIX_S66_BOOT === "0") { failure = "SCRML_FIX_S66_BOOT=0"; return null; }
  if (!existsSync(HARNESS)) { failure = "the bootstrap sources are not present"; return null; }
  try {
    const req = createRequire(import.meta.url);
    const { loadM2 } = req(HARNESS);
    const { mods } = loadM2();
    if (!mods || !mods.parse || typeof mods.parse.parseFile !== "function") { failure = "the bootstrap bundle has no parser"; return null; }
    cached = mods.parse.parseFile;
  } catch (e) {
    failure = `the bootstrap could not be loaded (${String(e && e.message ? e.message : e).split("\n")[0]})`;
    cached = null;
  }
  return cached;
}

/** Why `bootParseFile()` answered null ("" when it did not). */
export function bootWhy() {
  return failure;
}
