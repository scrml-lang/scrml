// prewarm-bundles.js — build a bootstrap bundle into the disk cache BEFORE a test step runs (s492-m1-build-budget).
//
// WHY. A slice test loads its bundle inside a hook with a budget: `beforeAll(loadSuite, { timeout: 120000 })`.
// On a cold cache that hook IS the impl#1 build (the slice-m2 bundle: ~55 s / ~2.2 GB locally, past 120 s on a
// slow CI runner). When the budget runs out, bun test kills the build process ("killed 1 dangling process");
// a killed build stores nothing (bundle-cache.js: "the build process died" is never recorded), so the NEXT
// file of the step starts the same build from zero and is killed at 120 s too — every file that loads the
// bundle fails, and the step with them (run 52761233562: 5 kills, slice-m1 SLICE_CORE=lowered, 643 s, FAIL;
// slice-m2's front.test.js the same in runs 52535552933 / 52533145535 / 51989716287).
// So scripts/ci-slices.ts runs THIS first, in a plain process with no test budget: the build happens once
// per leg, is stored, and every test file of the leg evaluates the stored chunks (~70 ms) instead.
//
// FAIL LOUD. Exit 1 when the build throws (the error — impl#1's diagnostics, the collision lint's refusal,
// a killed build — is printed), and also when the build succeeded but was NOT stored (the cache refused it:
// an untrusted directory, an input edited during the build, a chunk outside the key): then every test file
// would build it again under its own budget, which is the failure this exists to prevent.
// With the cache switched off (SCRML_BUNDLE_CACHE=0 / SCRML_TEST_BUNDLE_CACHE=0) every file builds by the
// caller's choice; there is nothing to prewarm, and this says so and exits 0.
//
//   bun compiler/self-host-v2/slice-m1/prewarm-bundles.js <name>...     names: see BUNDLES
// Exit 0 = every named bundle is in the cache · 1 = a build failed or was not stored · 2 = bad invocation.

import { join } from "node:path";
import { bundleChunks, MODULES, SELF_HOST_V2 } from "./harness.js";
import { cacheEnabled } from "./bundle-cache.js";

/**
 * Every bootstrap bundle a slice suite loads: name → its `entry` (relative to compiler/self-host-v2/) and
 * its module list, read from the module that loads it (never a copy). slice-m1/prewarm-bundles.test.js
 * fails when a `loadBundle` call in compiler/self-host-v2 names an entry this table lacks; which STEP needs
 * which bundle is scripts/ci-slices.ts STEP_BUNDLES. slice-m3's two lists live in modules that load their
 * bundle when imported: importing them is that build (through the cache), and `prewarm` reads it back.
 */
export const BUNDLES = {
  m1: { entry: "slice-m1/bundle.scrml", modules: async () => MODULES },
  m2: { entry: "slice-m2/bundle.scrml", modules: async () => (await import("../slice-m2/harness.js")).M2_MODULES },
  codec: { entry: "slice-codec/bundle.scrml", modules: async () => (await import("../slice-codec/harness.js")).CODEC_MODULES },
  m3: { entry: "slice-m3/bundle.scrml", modules: async () => (await import("../slice-m3/substitute.js")).M3_MODULES },
  "m3-css": { entry: "slice-m3/css-bundle.scrml", modules: async () => (await import("../slice-m3/css-substitute.js")).CSS_MODULES },
};

/** Build `name` into the cache (or find it there). Returns null on success, else the reason it failed. */
export async function prewarm(name, say = (s) => console.log(s)) {
  const t0 = performance.now();
  const secs = () => ((performance.now() - t0) / 1000).toFixed(1);
  try {
    const bundle = join(SELF_HOST_V2, BUNDLES[name].entry);
    const modules = await BUNDLES[name].modules();
    bundleChunks(bundle, modules);
    // read back: a build the cache refused to store reports cached:false here too
    const again = bundleChunks(bundle, modules);
    if (!again.cached) {
      return `the bundle built but was NOT stored in the cache (see the "bundle cache:" warning above) — every test file would build it again under its own hook budget`;
    }
    say(`prewarm ${name}: in the cache after ${secs()} s (key ${again.key})`);
    return null;
  } catch (e) {
    return `the build failed after ${secs()} s:\n${e && e.stack ? e.stack : String(e)}`;
  }
}

if (import.meta.main) {
  const names = process.argv.slice(2);
  const unknown = names.filter((n) => !Object.hasOwn(BUNDLES, n));
  // (a typo must not pass as "nothing to prewarm": exit 2, which scripts/ci-slices.ts reports as a failure)
  if (names.length === 0 || unknown.length > 0) {
    console.error(`usage: bun compiler/self-host-v2/slice-m1/prewarm-bundles.js <name>...  (names: ${Object.keys(BUNDLES).join(", ")})${unknown.length ? `\nunknown: ${unknown.join(", ")}` : ""}`);
    process.exit(2);
  }
  if (!cacheEnabled() || process.env.SCRML_TEST_BUNDLE_CACHE === "0") {
    console.log(`prewarm ${names.join(", ")}: skipped — the bundle cache is switched off (SCRML_BUNDLE_CACHE=0 / SCRML_TEST_BUNDLE_CACHE=0), so every test file builds its bundle itself`);
    process.exit(0);
  }
  let failed = 0;
  for (const n of names) {
    const why = await prewarm(n);
    if (why) {
      failed++;
      console.error(`prewarm ${n}: FAILED — ${why}`);
    }
  }
  process.exit(failed ? 1 : 0);
}
