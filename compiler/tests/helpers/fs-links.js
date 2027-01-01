/**
 * Test-only filesystem LINK helpers (S494, change-id s494-local-gate-classes).
 *
 * ⛑ WINDOWS symlinks. A test that needs "a second path string that resolves elsewhere" reaches for
 * `symlinkSync`. On win32 `symlinkSync(target, path)` with no `type` defaults to a FILE symlink, and
 * a file (or `"dir"`) symlink needs SeCreateSymbolicLinkPrivilege — elevation, or Developer Mode. On
 * an ordinary Windows clone it throws EPERM, so the case fails for a reason that has nothing to do
 * with what it asserts. 25 call sites across 8 files did this; measured S493/S494, 24 named failures
 * in the pre-push subset came from it.
 *
 * TWO kinds of link are used by those tests and only one of them is free on win32:
 *
 *   - A DIRECTORY link uses `"junction"` on win32 (`dirLink`). A junction is a directory reparse
 *     point, needs NO privilege, and gives exactly the property wanted — a distinct path string
 *     resolving elsewhere. Measured on win32 (bun 1.4.x and node, this repo): a junction reports
 *     `lstat().isSymbolicLink() === true`, `readlink()` returns the target, a RELATIVE target is
 *     resolved against the LINK's own directory (same rule as a symlink), a DANGLING junction can be
 *     created and `realpath` gives ENOENT, a SELF-REFERENTIAL junction gives ELOOP, and
 *     `unlink`/`rmdir`/`rm -r` remove the link without touching the target. So it is a drop-in for
 *     every directory-link shape these tests build, including the dangling and looping ones.
 *     On POSIX the `type` argument is ignored, so the one expression is correct on both platforms.
 *
 *   - A FILE link has NO junction equivalent (junctions are directory-only, and a junction aimed at
 *     a file cannot be traversed — measured: `existsSync` through it is false). It genuinely needs
 *     the privilege, so `CAN_FILE_SYMLINK` PROBES for it once instead of skipping by platform: a
 *     Windows box with Developer Mode on still runs those cases, and CI (Linux) always does.
 *
 * ⛔ A blanket `process.platform === "win32"` skip is the WRONG remedy and is deliberately not
 * offered here. It silently drops the assertion on every Windows box — including ones where it would
 * in fact run — which is the coverage-removal blind spot (pa-base §8): the differential comes back
 * clean precisely because nobody has yet written the input that would trip the deleted check. Pick
 * per site: a DIRECTORY link becomes a junction and keeps running everywhere; only a FILE link may be
 * gated, and then by the capability probe.
 *
 * The original of `dirLink` + `CAN_FILE_SYMLINK` lived in `integration/import-host.test.js` (S493);
 * this module is where it moved when the 7th copy was about to be written.
 */
import { copyFileSync, lstatSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

const IS_WIN = process.platform === "win32";

/**
 * Create a DIRECTORY link at `path` pointing at `target` (relative targets resolve against `path`'s
 * own directory on both platforms). Needs no privilege anywhere. `target` may be dangling, or may be
 * `path` itself — both are supported, see the header.
 */
export const dirLink = (target, path) => symlinkSync(target, path, IS_WIN ? "junction" : "dir");

/**
 * True when this OS/process can create a FILE symlink. Probed once, in a throwaway temp dir, rather
 * than inferred from `process.platform` — see the ⛔ note in the header.
 */
export const CAN_FILE_SYMLINK = (() => {
  let probe;
  try {
    probe = mkdtempSync(join(tmpdir(), "scrml-symlink-probe-"));
    writeFileSync(join(probe, "t"), "x");
    symlinkSync(join(probe, "t"), join(probe, "l"));
    return true;
  } catch {
    return false;
  } finally {
    if (probe) { try { rmSync(probe, { recursive: true, force: true }); } catch { /* best effort */ } }
  }
})();

/**
 * Mirror one filesystem entry into a throwaway tree: `path` becomes a stand-in for `target`.
 *
 * For a DIRECTORY this is `dirLink` — a link, so the mirror never copies (these mirrors stand in for
 * whole repo subtrees such as `compiler/`, and copying them would be minutes per case).
 *
 * For a FILE on win32, where a symlink needs a privilege, this COPIES instead. That is sound for the
 * mirror use only, where the link is incidental plumbing and nothing asserts on its link-ness: every
 * reader of the mirror — `facts.ts`, `state.ts`, `gen-bootstrap-severity.ts` — opens the path and
 * reads bytes, and a copy answers identically. It is NOT a general substitute for a file symlink; a
 * test that asserts on link-ness (a dangling link, a git type change, opening a db THROUGH a link)
 * must use `CAN_FILE_SYMLINK` instead. On POSIX a symlink is still used, so the green side is
 * byte-for-byte what it was.
 *
 * Mirrors are read-only stand-ins; a test that WRITES through `path` would write into the real tree
 * on POSIX (a symlink) but only into the copy on win32. Mirror callers write by replacing the entry
 * (`writeFileSync` over a non-mirrored path), never through it.
 */
export function mirrorEntry(target, path) {
  if (IS_WIN && !lstatSync(target).isDirectory()) {
    copyFileSync(target, path);
    return;
  }
  dirLink(target, path);
}
