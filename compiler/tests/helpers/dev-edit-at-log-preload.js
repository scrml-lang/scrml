/**
 * `bun --preload` helper for the `scrml dev` missed-edit tests (issue #2333).
 *
 * `SCRML_TEST_DEV_EDITS` is a JSON array of `{ when, nth, write }`: when the
 * `nth` console line containing `when` is printed, write each `[path, content]`
 * of `write` synchronously (content `null` deletes). `scrml dev` prints from the
 * same thread that compiles, so an edit lands at one exact point in its sequence;
 * no timing is involved.
 */
import { writeFileSync, rmSync } from "node:fs";

const edits = JSON.parse(process.env.SCRML_TEST_DEV_EDITS || "[]").map((e) => ({ nth: 1, ...e, seen: 0 }));

for (const method of ["log", "error"]) {
  const original = console[method];
  console[method] = (...args) => {
    original.apply(console, args);
    const line = args.join(" ");
    for (const e of edits) {
      if (!line.includes(e.when) || ++e.seen !== e.nth) continue;
      for (const [path, content] of e.write) {
        if (content === null) rmSync(path);
        else writeFileSync(path, content);
      }
    }
  };
}
