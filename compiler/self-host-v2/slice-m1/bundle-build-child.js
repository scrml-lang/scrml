// bundle-build-child.js — run ONE bootstrap bundle build in a fresh process (s484-test-bundle-cache-r2).
//
// bundle-cache.js stores a build under a key hashed from DISK. A build made inside a long-lived process may
// have been made by code that process loaded earlier — bun test shares one module registry across every
// file of a shard, so an earlier file that imported compiler/src/api.js hands its (possibly since-edited)
// impl#1 to a later file's build (#2179 r1 review R1-HIGH-1). So a build that is to be STORED runs here,
// in a process of its own, in this order:
//   1. hash the key from disk (`pre`) — nothing of impl#1 is loaded yet (this file imports only
//      bundle-cache.js, which imports no impl#1 code);
//   2. import the builder module (which loads impl#1 from disk) and run the build;
//   3. hash the key again (`post`), and look for any key file modified since step 1.
// What this process built is then a function of what `pre` hashed, unless a key file changed during steps
// 1-3 — which `post` (content) and the mtime check (an edit reverted within the build) report. The parent
// (cachedBundleChunks) stores or records the result only when pre == post == its key and nothing was
// modified.
//
// argv[2]: a request file (JSON { root, identity, inputFiles, module, fn, args, out }); the result is
// written to `out` (JSON { pre, post, modified, ok, chunks, warnings } or { …, ok: false, message }).

import { readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { bundleKey, keyFiles } from "./bundle-cache.js";

const req = JSON.parse(readFileSync(process.argv[2], "utf8"));
// `started` is compared with file mtimes, which the kernel stamps from its COARSE clock — it can read up to a
// clock tick behind Date.now(). A key file written right after this line could then carry an mtime BELOW a
// Date.now() taken here, and the edit would go unseen (s484: the revert case failed under the pre-commit
// hook's load — the whole build ran inside one millisecond). So the start is taken from the file clock too:
// a stamp written now carries the mtime any later write will be at or after; the earlier of the two wins.
const started = (() => {
  const now = Date.now();
  const stamp = req.out + ".start.tmp";
  try {
    writeFileSync(stamp, "", { mode: 0o600, flag: "wx" });
    return Math.min(now, statSync(stamp).mtimeMs);
  } catch {
    return now;
  } finally {
    rmSync(stamp, { force: true });
  }
})();
const pre = bundleKey(req.inputFiles, req.identity, req.root);

let result;
try {
  const mod = await import(req.module);
  const built = mod[req.fn](...req.args);
  result = { ok: true, chunks: built.chunks, warnings: JSON.parse(JSON.stringify(built.warnings ?? [])) };
} catch (e) {
  result = { ok: false, message: e && typeof e.message === "string" ? e.message : String(e) };
}

const post = bundleKey(req.inputFiles, req.identity, req.root);
// a key file whose mtime is at or after the pre hash: written during the build (perhaps reverted since)
let modified = null;
for (const f of keyFiles(req.inputFiles, req.root)) {
  try { if (statSync(f).mtimeMs >= started) { modified = f; break; } } catch { modified = f; break; }
}
writeFileSync(req.out, JSON.stringify({ pre, post, modified, ...result }), { mode: 0o600, flag: "wx" });
