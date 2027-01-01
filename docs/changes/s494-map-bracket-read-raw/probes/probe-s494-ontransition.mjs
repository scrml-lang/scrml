// Run from the REPO ROOT: `bun docs/changes/s494-map-bracket-read-raw/probes/probe-s494-ontransition.mjs [filter]`
//
// S494 round 2 — `<onTransition>` BY PLACEMENT. The round-1 probe only built the
// deprecated `<onTransition machine=@m>` markup form, which was already correct on
// base; the brief's RAW row was the §51.0.H hook placed INSIDE an `<engine>` (at a
// state-child body and at engine root), which is lowered by a different emitter.
import { compileScrml } from "../../../../compiler/src/api.js";
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, mkdirSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

const TMP = mkdtempSync(join(tmpdir(), "s494-ontrans-"));
const cases = [];
const C = (name, src) => cases.push({ name, src });

// ── the coordinator's verbatim repro: the hook INLINE in a state-child body ──
C(
  "engine state-child body, bare cell write",
  `<program>
<bans>: [string: string] = ["u1": "spam"]
<hit> = false
type Ph:enum = { Idle, Busy }
<engine for=Ph initial=.Idle>
<Idle rule=.Busy>i<onTransition to=.Busy>\${ @hit = @bans["u1"] is not }</></>
<Busy>b</>
</>
</program>
`,
);
C(
  "engine state-child body, read NESTED in if",
  `<program>
<bans>: [string: string] = ["u1": "spam"]
<hit> = false
type Ph:enum = { Idle, Busy }
<engine for=Ph initial=.Idle>
<Idle rule=.Busy>i<onTransition to=.Busy>\${ if (@bans["u1"] is not) { @hit = true } }</></>
<Busy>b</>
</>
</program>
`,
);
C(
  "engine state-child body, TWO reads",
  `<program>
<bans>: [string: string] = ["u1": "spam"]
<hit> = false
type Ph:enum = { Idle, Busy }
<engine for=Ph initial=.Idle>
<Idle rule=.Busy>i<onTransition to=.Busy>\${ const m = @bans["u1"] is not
  @hit = m && @bans["u1"] != "spam" }</></>
<Busy>b</>
</>
</program>
`,
);
C(
  "engine state-child body, NESTED map chain",
  `<program>
<deep>: [string: [string: string]] = ["a": ["b": "c"]]
<hit> = false
type Ph:enum = { Idle, Busy }
<engine for=Ph initial=.Idle>
<Idle rule=.Busy>i<onTransition to=.Busy>\${ @hit = @deep["a"]["b"] is not }</></>
<Busy>b</>
</>
</program>
`,
);

// ── the same hook at ENGINE ROOT (a direct child of <engine>, not of a state) ──
C(
  "engine ROOT, bare cell write",
  `<program>
<bans>: [string: string] = ["u1": "spam"]
<hit> = false
type Ph:enum = { Idle, Busy }
<engine for=Ph initial=.Idle>
<onTransition to=.Busy>\${ @hit = @bans["u1"] is not }</>
<Idle rule=.Busy>i</>
<Busy>b</>
</>
</program>
`,
);
C(
  "engine ROOT, read NESTED in if",
  `<program>
<bans>: [string: string] = ["u1": "spam"]
<hit> = false
type Ph:enum = { Idle, Busy }
<engine for=Ph initial=.Idle>
<onTransition to=.Busy>\${ if (@bans["u1"] is not) { @hit = true } }</>
<Idle rule=.Busy>i</>
<Busy>b</>
</>
</program>
`,
);

// ── the round-1 (deprecated) markup form, kept as the control that was already ok ──
C(
  "machine= markup form (round-1 control)",
  `<div>
\${
        <bans>: [string: string] = ["u1": "spam"]
        <hit>: bool = false
        <machine>: machine = machine { state idle { on go -> busy } state busy { } }
}
<onTransition machine=@machine>
    \${ @hit = @bans["u1"] is not }
  </onTransition>
</div>
`,
);

// ── the SIBLING engine statement bodies that share the same emit-opts assembly ──
C(
  "engine OPENER effect=",
  `<program>
<bans>: [string: string] = ["u1": "spam"]
<hit> = false
type Ph:enum = { Idle, Busy }
<engine for=Ph initial=.Idle effect=\${ @hit = @bans["u1"] is not }>
<Idle rule=.Busy>i</>
<Busy>b</>
</>
</program>
`,
);
C(
  "state-child effect=",
  `<program>
<bans>: [string: string] = ["u1": "spam"]
<hit> = false
type Ph:enum = { Idle, Busy }
<engine for=Ph initial=.Idle>
<Idle rule=.Busy effect=\${ @hit = @bans["u1"] is not }>i</>
<Busy>b</>
</>
</program>
`,
);
C(
  "message-arm body",
  `<program>
<bans>: [string: string] = ["u1": "spam"]
<hit> = false
type Ph:enum = { Idle, Busy }
type Msg:enum = { Go }
<engine for=Ph initial=.Idle accepts=Msg>
<Idle rule=.Busy>
    | .Go :> { @hit = @bans["u1"] is not
      .Busy }
    | _   :> @ph
</>
<Busy>b</>
</>
</program>
`,
);

// ── other READ positions on the same elements (guards / derived), which do NOT go
// ── through emitLogicBody and so exercise a different limb of the fix ──
C(
  "onTransition if= guard",
  `<program>
<bans>: [string: string] = ["u1": "spam"]
<hit> = false
type Ph:enum = { Idle, Busy }
<engine for=Ph initial=.Idle>
<Idle rule=.Busy>i<onTransition to=.Busy if=(@bans["u1"] is not)>\${ @hit = true }</></>
<Busy>b</>
</>
</program>
`,
);
C(
  "state-child rule= guard if=",
  `<program>
<bans>: [string: string] = ["u1": "spam"]
<hit> = false
type Ph:enum = { Idle, Busy }
<engine for=Ph initial=.Idle>
<Idle rule=.Busy>i<onTransition to=.Busy if=(@bans["u1"] == "spam")>\${ @hit = true }</></>
<Busy>b</>
</>
</program>
`,
);
C(
  "derived engine expression",
  `<program>
<bans>: [string: string] = ["u1": "spam"]
type Ph:enum = { Idle, Busy }
<engine for=Ph derived=if (@bans["u1"] is not) then .Idle else .Busy>
<Idle>i</>
<Busy>b</>
</>
</program>
`,
);

const filter = process.argv[2] || "";
let i = 0;
for (const c of cases) {
  if (filter && !c.name.includes(filter)) continue;
  const dir = join(TMP, "c" + ++i);
  mkdirSync(dir, { recursive: true });
  const f = join(dir, "app.scrml");
  writeFileSync(f, c.src, "utf8");
  const out = join(dir, "out");
  let r = null, crash = null;
  try { r = compileScrml({ inputFiles: [f], outputDir: out, write: true, log: () => {} }); }
  catch (e) { crash = String((e && e.message) || e).slice(0, 120); }
  const codes = (r && r.errors ? r.errors : [])
    .filter((e) => e.severity == null || e.severity === "error")
    .map((e) => e.code || "?");
  let js = "";
  try {
    for (const fn of readdirSync(out)) {
      if (fn.endsWith(".js") && !fn.startsWith("scrml-runtime")) js += readFileSync(join(out, fn), "utf8") + "\n";
    }
  } catch { /* no artifact */ }
  const raw = (js.match(/_scrml_(?:cs_)?(?:reactive|derived)_get\(\s*["'](?:bans|deep)["']\s*\)\s*\[/g) || []).length;
  const gets = (js.match(/_scrml_map_get\(/g) || []).length;
  const expected = (c.src.match(/@(?:bans|deep)\s*\[/g) || []).length;
  console.log(
    c.name.padEnd(42),
    "exp=" + expected,
    "raw=" + String(raw).padStart(2),
    "get=" + String(gets).padStart(2),
    (crash ? "CRASH " + crash : codes.length ? "DIAG:" + codes.join(",") : raw > 0 ? "RAW" : gets > 0 ? "ok" : "NO-READ-EMITTED"),
    "| " + dir,
  );
}
