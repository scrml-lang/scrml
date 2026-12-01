// bundle-build-child.js — run ONE bootstrap bundle build in a fresh process (s484-test-bundle-cache-r2).
//
// bundle-cache.js stores a build under a key hashed from DISK. A build made inside a long-lived process may
// have been made by code that process loaded earlier — bun test shares one module registry across every
// file of a shard, so an earlier file that imported compiler/src/api.js hands its (possibly since-edited)
// impl#1 to a later file's build (#2179 r1 review R1-HIGH-1). So a build that is to be STORED runs here,
// in a process of its own, in this order:
//   1. snapshot every key file's stat (mtime, ctime, size), then hash the key from disk (`pre`) — nothing
//      of impl#1 is loaded yet (this file imports only bundle-cache.js, which imports no impl#1 code);
//   2. import the builder module (which loads impl#1 from disk) and run the build;
//   3. hash the key again (`post`), and stat every key file again: any file whose mtime, ctime or size
//      differs from step 1 (or that appeared / disappeared) was written during the build.
// What this process built is then a function of what `pre` hashed, unless a key file changed during steps
// 1-3 — which `post` (content) and the stat comparison report. The ctime is set by the kernel on every
// write and cannot be restored by `touch -r` / `cp -p` / `rsync -t`, so an edit REVERTED before the build
// ended — even with its old mtime put back — is caught (#2179 r2 review NIT-F); and since the comparison is
// equality with the snapshot, not "newer than the build start", a key file with a FUTURE mtime (a skewed
// clock, `touch -d`) does not refuse every build. Residual: an edit and its revert whose final ctime lands
// in the same kernel timestamp tick as the snapshot's (the file was written within one tick before step 1).
// The parent (cachedBundleChunks) stores or records the result only when pre == post == its key and
// nothing was modified.
//
// A failed build reports the error's name, message and STACK (#2179 r2 review LOW-A): the parent's error
// carries the frame inside impl#1 that threw. This process's stdout / stderr (impl#1's debug logging) are
// forwarded by the parent to its stderr.
//
// argv[2]: a request file (JSON { root, identity, inputFiles, module, fn, args, out }); the result is
// written to `out` (JSON { pre, post, modified, ok, chunks, warnings } or { …, ok: false, name, message,
// stack }; `modified`: null, or { file, why }).

import { readFileSync, statSync, writeFileSync } from "node:fs";
import { bundleKey, keyFiles } from "./bundle-cache.js";

const req = JSON.parse(readFileSync(process.argv[2], "utf8"));

/** Every key file's { mtimeMs, ctimeMs, size } (null: not stat-able). */
function snapshot() {
  const snap = new Map();
  for (const f of keyFiles(req.inputFiles, req.root)) {
    try { const st = statSync(f); snap.set(f, { mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, size: st.size }); } catch { snap.set(f, null); }
  }
  return snap;
}

const before = snapshot();
const pre = bundleKey(req.inputFiles, req.identity, req.root);

let result;
try {
  const mod = await import(req.module);
  const built = mod[req.fn](...req.args);
  result = { ok: true, chunks: built.chunks, warnings: JSON.parse(JSON.stringify(built.warnings ?? [])) };
} catch (e) {
  const message = e && typeof e.message === "string" ? e.message : String(e);
  const name = e && typeof e.name === "string" ? e.name : "Error";
  const stack = e && typeof e.stack === "string" && e.stack ? e.stack : message;
  result = { ok: false, name, message, stack };
}

const post = bundleKey(req.inputFiles, req.identity, req.root);
const after = snapshot();
/** The first key file written during the build (perhaps reverted since), with what changed — or null. */
function modifiedFile() {
  const what = (st) => st === null ? "absent" : `mtime ${new Date(st.mtimeMs).toISOString()}, ctime ${new Date(st.ctimeMs).toISOString()}, ${st.size} bytes`;
  for (const [f, a] of after) {
    if (!before.has(f)) return { file: f, why: "it appeared during the build" };
    const b = before.get(f);
    const same = a === null || b === null ? a === b : a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs && a.size === b.size;
    if (!same) return { file: f, why: `its stat changed (${what(b)} -> ${what(a)})` };
  }
  for (const f of before.keys()) if (!after.has(f)) return { file: f, why: "it disappeared during the build" };
  return null;
}
writeFileSync(req.out, JSON.stringify({ pre, post, modified: modifiedFile(), ...result }), { mode: 0o600, flag: "wx" });
