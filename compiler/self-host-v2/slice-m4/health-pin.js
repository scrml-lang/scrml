// health-pin.js — lane s488-rulings-a r1 (#2319 review NIT): one pin for a `/_scrml/health` answer.
//
// SPEC §47.14 "Health route." (Amendment S488): `200` with `status: "ok"` while the server serves;
// `503` with `status: "unavailable"` and `missing` / `refused`, "each a non-negative integer"; "The
// body MAY carry other members … It SHALL NOT name a path, a database or a relation, in any member,
// because the route is public." So the pin is `toMatchObject` (other members allowed), plus the
// integer rule and an explicit no-leak check: no member's text holds a path separator, a database
// file name, a driver or connection string, or one of the test's own relation / file names
// (`secrets`).

import { expect } from "bun:test";

const LEAK = /[\/\\]|\.db\b|\.sqlite\b|\.scrml\b|sqlite|postgres|mysql|:memory:|tenant_id/i;

// `got` is `[status, body]` (each test file's `health(srv)`); `secrets` the names that test made.
export function expectHealth(got, status, want, secrets = []) {
  const [st, body] = got;
  expect(st).toBe(status);
  expect(body).toMatchObject(want);
  if (status === 503) {
    for (const k of ["missing", "refused"]) {
      expect(Number.isInteger(body[k]) && body[k] >= 0, k).toBe(true);
    }
  }
  const raw = JSON.stringify(body);
  expect(raw).not.toMatch(LEAK);
  for (const s of secrets) expect(raw).not.toContain(s);
}
