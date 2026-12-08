// seed-land.runtime.test.js — lane s487-runtime-seed (gap g-boot-engine-seed-not-held-dropped-s487).
//
// A write that lands on a cell whose seed is still owed settles that seed first, exactly once —
// whether the seed is HELD for its place in the program body's run (§7.6 rule (b) S482) or merely
// OWED until the construction ends (L12 (b)). "Every seed runs, once" (§7.6 S482). Before the fix
// only a held seed was settled; an owed one was dropped (`pending = null`) without `settle()`, so
// an engine watch parked on that seed (`seedWatches`, §51.12.7 "The initial-value assignment …
// SHALL arm a timer for the initial variant") never started: no timer armed, no hook fired.
//
// The engine below: Idle → Loading → Idle, with Error reachable from both. Idle's own timer
// (500 ms → Error) is the SEED's timer: the write to Loading leaves Idle at once, so it is
// cleared on exit (§51.0.M) and must never fire. Loading's timer (1000 ms → Idle) is the
// written variant's and must fire.

import { describe, test, expect } from "bun:test";
import * as rt from "./runtime/runtime.js";
import { FakeClock } from "../../../conformance/fake-clock.ts";

const TABLE = { Idle: ["Loading", "Error"], Loading: ["Idle", "Error"], Error: ["Idle"] };
const TIMERS = {
  Idle: [{ ms: 500, to: "Error" }],
  Loading: [{ ms: 1000, to: "Idle" }],
};

async function withClock(body) {
  const clock = new FakeClock();
  clock.install();
  try { await body(clock); } finally { clock.restore(); }
}

// Builds the engine inside a construction. `held` marks the seed HELD (the program body's place);
// `write` runs inside the construction after the watch is installed (null: no write there).
function build({ held, seedTo = "Idle", write }) {
  const scope = new rt.Scope(null);
  const log = { inits: 0, moves: [] };
  const hooks = [
    { from: "Idle", to: "Loading", run: () => log.moves.push("Idle>Loading") },
    { from: "Loading", to: "Idle", run: () => log.moves.push("Loading>Idle") },
    { from: "Idle", to: "Error", run: () => log.moves.push("Idle>Error") },
    { from: "Loading", to: "Error", run: () => log.moves.push("Loading>Error") },
  ];
  let c;
  rt.construct({}, () => {
    c = rt.seeded(() => { log.inits++; return seedTo; });
    if (held) rt.hold(c);
    rt.engineHooks(scope, c, TABLE, TIMERS, hooks);
    if (write !== null) c.set(write);
  });
  return { c, log, scope };
}

describe("a write before an owed seed settles it first, once (§7.6 S482, §51.12.7)", () => {
  test("owed (not held): the seed runs once, the written variant's timer arms and fires (RED before the fix)", async () => {
    await withClock(async (clock) => {
      const { c, log } = build({ held: false, write: "Loading" });
      expect(c.peek()).toBe("Loading");
      expect(log.inits).toBe(1);                       // the seed ran — once
      expect(log.moves).toEqual(["Idle>Loading"]);     // the write is a move from the seed's variant
      await clock.advance(600);
      expect(c.peek()).toBe("Loading");                // the seed's own Idle timer was cleared on exit
      await clock.advance(500);
      expect(c.peek()).toBe("Idle");                   // Loading's 1000 ms timer armed and fired
      expect(log.moves).toEqual(["Idle>Loading", "Loading>Idle"]);
      expect(log.inits).toBe(1);                       // the construction's end did not run it again
    });
  });

  test("held control: the same write before the seed's place behaves identically", async () => {
    await withClock(async (clock) => {
      const { c, log } = build({ held: true, write: "Loading" });
      expect(c.peek()).toBe("Loading");
      expect(log.inits).toBe(1);
      expect(log.moves).toEqual(["Idle>Loading"]);
      rt.seed(c);                                      // its place: already ran, runs nothing
      expect(log.inits).toBe(1);
      await clock.advance(600);
      expect(c.peek()).toBe("Loading");
      await clock.advance(500);
      expect(c.peek()).toBe("Idle");
      expect(log.moves).toEqual(["Idle>Loading", "Loading>Idle"]);
    });
  });

  test("owed: a write of the seed's own value is no move — nothing fires, and the seed's timer arms once", async () => {
    await withClock(async (clock) => {
      const { c, log } = build({ held: false, write: "Idle" });
      expect(log.inits).toBe(1);
      expect(log.moves).toEqual([]);                   // §51.0.F.1: a self-write fires nothing
      await clock.advance(499);
      expect(c.peek()).toBe("Idle");
      await clock.advance(1);
      expect(c.peek()).toBe("Error");                  // Idle's timer: armed at the settle, once
      expect(log.moves).toEqual(["Idle>Error"]);       // once — a double start would arm two timers
    });
  });

  test("no write: the owed seed settles at the construction's end and arms its variant's timer (unchanged)", async () => {
    await withClock(async (clock) => {
      const { c, log } = build({ held: false, seedTo: "Loading", write: null });
      expect(log.inits).toBe(1);
      expect(log.moves).toEqual([]);
      await clock.advance(1000);
      expect(c.peek()).toBe("Idle");
      expect(log.moves).toEqual(["Loading>Idle"]);
    });
  });

  test("held, no write: the construction's end leaves it owed; its place runs it once and starts the watch then", async () => {
    await withClock(async (clock) => {
      const { c, log } = build({ held: true, seedTo: "Loading", write: null });
      expect(log.inits).toBe(0);                       // still owed after the construction (§7.6 S482)
      await clock.advance(1500);
      expect(log.inits).toBe(0);                       // no timer armed while the seed waits for its place
      rt.seed(c);
      rt.seed(c);
      expect(log.inits).toBe(1);
      await clock.advance(1000);
      expect(c.peek()).toBe("Idle");
      expect(log.moves).toEqual(["Loading>Idle"]);
    });
  });

  test("a disposed engine's parked watch starts nothing when a later write settles the seed", async () => {
    await withClock(async (clock) => {
      const scope = new rt.Scope(null);
      const moves = [];
      let c;
      rt.construct({}, () => {
        c = rt.seeded(() => "Idle");
        rt.hold(c);
        rt.engineHooks(scope, c, TABLE, TIMERS, [{ from: "Idle", to: "Loading", run: () => moves.push("x") }]);
      });
      scope.dispose();
      c.set("Loading");
      await clock.advance(2000);
      expect(c.peek()).toBe("Loading");                // no timer of the disposed engine fired
      expect(moves).toEqual([]);
    });
  });

  test("a plain owed cell (no engine) written during construction: its seed still runs once, the write wins", () => {
    let inits = 0;
    let c;
    rt.construct({}, () => {
      c = rt.seeded(() => { inits++; return 1; });
      c.set(2);
    });
    expect(inits).toBe(1);
    expect(c.peek()).toBe(2);
  });
});
