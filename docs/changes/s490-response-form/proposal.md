# s490-response-form — design pass: the scrml response form (HTTP status / headers without `new Response`)

**Lane:** s490-response-form · **Date:** 2026-12-21 · **Base:** origin/main `84a95a864` · **Kind:** design proposal
(read-only research + probes; no `compiler/src`, no `self-host-v2`, no SPEC edits in this change).
**Probes:** `~/.cache/scrml/review/s490-response-form/probes/` (this lane) and
`~/.cache/scrml/review/s490-spec-rulings/probes/` (lane s490-spec-rulings, PR #2398). impl#1 = this worktree's
`compiler/src/api.js` (`c1.mjs`); bootstrap = `scripts/scrml-boot.ts`; runtime = Bun 1.4.3 (the CI pin,
`.github/workflows/ci.yml:173`).

## The rulings (verbatim, not widened)

`user-voice-scrml.md` §S490:

- **ruling:user-voice-scrml.md-S490-response-form** — "→ RULED (6): HTTP status / headers come from a scrml response
  form (a returned value carrying status / headers as data; the compiler builds the envelope) — PERMANENT, design
  owed; INTERIM `new Response(…)` inside a `<host>` binding. Regex likewise: INTERIM `<host>`, PERMANENT a regex
  form." Owner verbatim: **"all per your rec"**. PA sequencing note (not part of the ruling): "E-NEW-NOT-IN-SCRML is
  not switched on for `new Response` until the E-PROTECT-005 / W-PROTECT-005 text and cases name the interim
  `<host>` form."
- **ruling:user-voice-scrml.md-S490-response-stdlib-binding** — "→ RULED (Q1): HTTP status / headers come from a
  compiler-bundled stdlib response binding (the first cut of the PERMANENT scrml response form, ruling
  -S490-response-form); the §14.8.9 compile-time gate recognises it as an author-built response. Supersedes ruling
  6's `<host>` INTERIM. Form design owed (a design pass names the module, the call, null-body / redirect shape)."
  The PA's put: *"(b) ship the response form as a compiler-bundled stdlib binding — e.g. `respond(status, headers,
  body?)` — rule 10 already allows bundled modules server-side; the compile-time protect gate recognises the call as
  an author response."* Owner verbatim: **"go"**.

This document is that design pass. It names the module, the calls, and the null-body / redirect shape, and states
the owner questions that the rulings leave open. Nothing below is ruled until the owner answers.

---

## 0. Owner questions (each with a recommendation)

**OQ1 — What "stdlib response binding" is made of.** (a) A `<host>` binding in a stdlib module (§21.3.3 rule 10);
(b) an `import:host` wrapper over a host `.js` file (§21.3.1.1, the `scrml:math` pattern); (c) a stdlib export
written in scrml that reaches no host code at all, whose call the compiler types and whose value the compiler's own
envelope turns into the HTTP response.
**Rec: (c). PERMANENT.** The reply never needs host reach: the compiler's envelope already builds the `Response`
(`emit-server.ts` `_opaqueResultGuard` and the line after it; bootstrap `server-runtime.js` `respond(host, status,
headers, body)`, line 1738). (a) does not build: the bootstrap refuses "a `<host>` in a stdlib module file (rule 10's
server side)" (§21.3.3 Implementation status) and impl#1 has no `<host>` (probe p2, E-MARKUP-001). (a) and (b) also
put a host-built `Response` back in front of limb 3, and host code is opaque to the analysis: a row handed to a
`.js` function is E-PROTECT-006 (probe **p6**), while the same row handed to a scrml function is stripped at the sink
(probe **p5**). The S471 note "intrinsics REJECTED" (§21.3.1.1) is about *host reach*; (c) reaches no host.
*Lane reading for veto:* the ruling's word "binding" is read as "a stdlib export", not "a `<host>` binding".

**OQ2 — Module and names.** Rec: a new module **`scrml:reply`** exporting `respond`, `redirect`, `noContent`,
`type Header:struct` and the compiler-known type `Reply`. **PERMANENT** (the names are the owner's to change).
Not `scrml:http`: it is the outbound fetch client ("HTTP client utilities", its header comment), and the inbound
answer is the other direction. Not a type named `Response`: that is the host's constructor, which §14.8.9 limb 3
tests by `instanceof`.

**OQ3 — Value form, not markup.** (A) `Reply` is a value that flows through `return` into a route sink; (B) only a
literal `return respond(…)` / arm `: respond(…)` (no helper may return one); (C) a markup form (`<respond
status=302 …/>`) as an arm body. **Rec: (A), with a non-data restriction.** (B) breaks the canonical §61.2 arm
shape, which is a call (`<Deny : deny()>`); (C) adds a second arm-body grammar for what is a value. The
restriction: a `Reply` may be held in a local and returned, and may reach the sinks of OQ4; it may not be stored
in a cell, put in a struct / tape / map, passed as an argument, compared, or sent anywhere else (the rule-15 shape
of `E-HOST-HANDLE-NOT-DATA`, §21.3.3). **The restriction is INTERIM**; the capable form, if a
use is witnessed, is a `Reply` that is data (its body type carried by the compiler, §53.14 type-as-argument family).

**OQ4 — Where a `Reply` is accepted.** The surfaces whose client is not the compiler's own stub are the `<endpoint>`
arm (§61), the `handle()` return (§40.3) and a `server function*` with `route=` (§12.3 carve-out). A server function
called by the compiler's own client stub is the fourth. Measured (probe **r1**): a stub-called route that answers
`302` makes `fetch` follow the redirect and the stub's `.json()` throw `SyntaxError`; a non-2xx answer is thrown
as `"HTTP " + status` (impl#1 stub, `p1-direct-null/out.txt` line 915). **Rec:** accept a `Reply` as an `<endpoint>`
arm value and a `handle()` return (**PERMANENT**); on a stub-called server function accept it with a **2xx status
only** (headers such as `Set-Cookie` / `Cache-Control` still mean something there — a browser applies `Set-Cookie`
from a same-origin `fetch` response by default; not probed here), and refuse 3xx / 4xx / 5xx
there with a new code (working name `E-REPLY-STATUS-INTERNAL-ROUTE`) whose message names the capable forms:
`fail` with `httpStatus` for an error status (§19.9.2), `navigate()` for a redirect (§20.8). **INTERIM.** Not in a
`server function*` (a stream has one status, sent before the first frame; a `yield` is frame data) — **INTERIM**.

**OQ5 — Can the body be author-serialized text?** First cut: **no**. The body is a scrml value; the compiler
serializes it (JSON, `Content-Type: application/json`) and, in a `protect=` file, redacts it at the same sink a
returned value passes today. **INTERIM** for "no text / bytes body at all". **PERMANENT** for the part that is
already ruled: in a file that declares `protect=` columns, a body the author serialized (a text body) stays
E-PROTECT-005 — the S405 contract (§34 E-PROTECT-005: "a `protect=` app keeps full control of STATUS and HEADERS
and gives up authoring the BODY"). Widening that is the owner's call, not this lane's.

**OQ6 — Headers.** Rec: `headers` is a tape of `Header` (`{ name: string, value: string }`), not a map — a map
cannot carry two `Set-Cookie` headers (probe **r1**: `getSetCookie()` returns both only from the pairs form). The
compiler refuses the header names it owns: `Content-Type`, `Content-Length`, `Transfer-Encoding`, `Connection`
(it serializes the body), and a `Set-Cookie` whose cookie name is one the compiler mints (the CSRF cookie,
`scrml_csrf`; the §20.5 session cookie). **PERMANENT** (the compiler owns body framing and its own cookies — a
semantic impossibility, not a taste). A CR or LF in a literal header is a compile error; a computed one is refused
at run time (the platform throws `TypeError`, probe r1) as a logged 500.

**OQ7 — impl#1.** impl#1 is frozen (S435 / S471), and it is the only implementation that compiles `protect=`
(the bootstrap refuses it, E-BOOTSTRAP-UNSUPPORTED, §14.8.9 "ROWS WHOSE COLUMNS…"). If `scrml:reply` ships as a plain
scrml module and impl#1 compiles it as ordinary code, `return respond(302, …)` is served as **HTTP 200 with the
record as JSON** (probe **p2**: a user struct `{ status, location }` returned from a `protect=` server function is
emitted through the 200 JSON envelope, `out.txt` line 804). Options: (a) a narrow carve-out — impl#1 builds the
envelope branch, the protect-flow model and the module; (b) a narrow carve-out — impl#1 only refuses `scrml:reply`
with `E-IMPL1-RULED-FORM-UNSUPPORTED` (fails closed; an existing code for exactly this, `impl1-ruled-form-refusal.ts`);
(c) nothing. **Rec: (b) now (INTERIM), (a) only if `protect=` apps must redirect in SPEC-legal source before the
bootstrap builds the protect floor.** (c) is not acceptable: it is a silent status loss.

**OQ8 — Regex (ledger IN-15).** Rec: **not the same path.** IN-15's condition is "a ruled regex type"; a regex is a
value authors hold and pass, so it needs a type ruling first. **INTERIM** unchanged (§6 below).

---

## 1. What is known (SPEC lines at `84a95a864`, probes)

### 1.1 SPEC

| Where | What it says (quoted or exact) |
|---|---|
| §14.8.9 limb 2 (l.15237) | E-PROTECT-005: a server function, `<endpoint>` arm or `server function*` "in a scope that declares `protect=` columns and which **serializes its own response BODY** SHALL be a compile error… There is NO escape hatch, and `reveal("col")` deliberately does NOT discharge it… It is **file-scoped, not query-scoped**." |
| §14.8.9 limb 3 (l.15248) | "a value that is a `Response` **carrying a body** SHALL be **refused**… `instanceof Response` is an exact test… THE GUARANTEE." |
| §14.8.9 (l.15259) | "THE LIMBS SHALL DECIDE ON THE SAME BASIS — PROVENANCE, NOT SHAPE… SHALL carry provenance to the sink (e.g. a non-serializing mark applied where the compiler constructs the response)". |
| §14.8.9 (l.15271) | "THE UNIT OF ALL THREE LIMBS IS THE BODY… **a `protect=` app keeps full control of STATUS and HEADERS, and gives up authoring the BODY.**" |
| §14.8.9 (l.15279) | W-PROTECT-005 seam: "`Response.redirect(...)` and `Response.error()`, which materialize a zero-length stream rather than a null body". |
| §14.8.9 Sinks (l.15160) | "every argument of an author-built `Response` — its body AND its `init` (a `Location` or `Set-Cookie` header built from the column is egress even on a null-body response) — `Response.redirect`, `Response.json`". |
| §14.8.9 First-party helpers (l.15155) | "`scrml:data` `pick(obj, keys)` / `omit(obj, keys)` with a literal key list are modelled exactly". |
| §14.8.9 Amendment S489 (l.14650) | the rules "stay BINDING on an implementation that still compiles the construct (impl#1 today)… (S489-b) The same holds for `new`". |
| §34 E-PROTECT-005 / W-PROTECT-005 rows (l.32612–32613) | resolution text names `new Response(not, { status: 302, headers: { Location: "/where" } })` and `new Response(not, { status: 204 })`. |
| §21.3.3 rule 10 (l.28326) | "Server-side `<host>` bindings SHALL be allowed only in a compiler-bundled stdlib module file". Implementation status: the bootstrap "refuses by name (`E-BOOTSTRAP-UNSUPPORTED`) … a `<host>` in a stdlib module file (rule 10's server side)". |
| §21.3.1.1 (l.27963) | "stdlib host reach is `import:host`; intrinsics REJECTED" (S471 option A). |
| §12.5.3 (l.12474) | "The developer SHALL NOT write `JSON.stringify`, `JSON.parse`, or `fetch` to consume server function return values. These are compiler responsibilities." |
| §12.3 (l.12292) | the foreign-facing carve-out: `route=` on a `server function*` and `handle()`. |
| §19.9.2 (l.24113) | a `fail`'s HTTP status: default mapping, overridable per variant with `httpStatus(…)`. |
| §40.3.5 (l.36627) | `return new Response("Forbidden", { status: 403 });` with the S489 note: "No section names a scrml form that makes a `Response`… reported as owed". |
| §61.5 (l.52726) | "no per-arm header control beyond the content type"; a self-closing `<Variant/>` arm is 204. |
| §61.7 | auth is "author-in-arm (the author reads the request authorization inside the handler and fails the arm on a bad token)". |
| Appendix D (l.26177) | `Response` is in none of the IN / OUT / ⚑ OPEN lists; "`new X(…)` is `E-NEW-NOT-IN-SCRML` for every `X`". |
| scrml has no type parameters | SPEC l.13835 (the map type): "not a generic — scrml has no type parameters". |

### 1.2 Probes

| Probe | Source shape | Result | Bears on |
|---|---|---|---|
| **r1** (Bun 1.4.3) | `new Response(null,{302})`, `Response.redirect`, `Response.error()`, `new Response("s3cret",{302})` | `.body === null`: **true, true, true**, false | **W-PROTECT-005's premise does not hold on the CI-pinned Bun** (§5.3) |
| r1 | `new Headers([["Set-Cookie","a=1"],["Set-Cookie","b=2"]]).getSetCookie()` | `["a=1","b=2"]` | OQ6 tape of pairs |
| r1 | status 199 / 600; redirect status 200; `new Response("x",{status:204})`; CR/LF in a header | RangeError; RangeError; **accepted** (WHATWG throws); TypeError | compile-time checks the compiler must own |
| r1 | a stub-shaped `fetch` POST to a route answering 302 → an HTML page | `status 200, redirected true`; `.json()` → `SyntaxError` | OQ4 |
| **p2** (impl#1) | `protect=` server fn `return respondLike(302, "/home")`, a scrml helper returning a struct | compiles; emitted through the 200 JSON envelope | OQ7: a plain-scrml `respond` on impl#1 loses the status silently |
| **p3** (impl#1) | `<Deny : { status: 403, body: { error: "no" } }>` | compiles; 200 JSON (`out.txt` l.1031–1043) | same, arm side |
| **p4** (impl#1) | protected column in a returned struct field (`"/x?h=" + u.passwordHash`) | **E-PROTECT-006** | header values are already egress when they are data |
| **p5** (impl#1) | row `u` passed to a scrml helper `replyWith(200, u)` that returns `{ status, headers, body: u }` | compiles; **I-PROTECT-STRIP-001** (stripped at the sink) | OQ1: a scrml binding keeps the floor |
| **p6** (impl#1) | same row passed to a `.js` helper of the same shape | **E-PROTECT-006** "code the compiler cannot see into" | OQ1: a host binding fails closed on the safest shape |
| **p7** (impl#1) | `const r = fetch(…); r[Symbol.for("scrml.protect.mediated")] = true; return r;` in a `protect=` file | compiles (warnings only: E-ROUTE-001 as warning, W-TYPE-031-UNPROVEN); the emitted guard reads the same registry key (l.795–806) | §5.4 side finding: limb 3's provenance mark is forgeable on impl#1 |
| **b1** (bootstrap) | `<Deny : deny()>`, `deny() -> Reply` (a user struct) | compiles; per-arm result descriptor `{ k: "struct", name: "Reply", … }`, encoded as a 200 | the bootstrap already carries the arm's static result type to the runtime |
| **b2** (bootstrap) | server fn calling `scrml:math` `floor` | compiles; `_scrml/math/host.js` imported by `program.server.js` | a stdlib module works server-side on the bootstrap |
| s490-spec-rulings **p2/p3/p7** | `<host>` binding called from a server fn | impl#1 E-MARKUP-001; bootstrap E-ROUTE-005 | the retired INTERIM |
| s490-spec-rulings **p9/p11** | `.js` glue returning a `Response` | p9 E-PROTECT-006, **no E-PROTECT-005**; p11 clean, runtime 500 | a host-built response blinds limb 2 |

---

## 2. Q1 — module, calls, and how it reads

### 2.1 The module (`stdlib/reply/index.scrml`, scrml only, no host file)

```scrml
// scrml:reply — the server's answer: status and headers as data (SPEC §61.5, §40.3, §14.8.9).
// The compiler builds the HTTP response; the body is a value it serializes (and, in a
// `protect=` file, redacts). Nothing here reaches host code.
export type Header:struct = { name: string, value: string }

// respond(status, headers, body) — body omitted means no body.
// redirect(to, status)            — 303 when status is omitted; 301 / 302 / 303 / 307 / 308 only.
// noContent(headers)              — 204, no body.
```

The three functions are declared in the module so that imports resolve, E-IMPORT-004 has something to check and
documentation has a home, but their meaning is the compiler's (OQ1 (c)): a call types to the compiler-known
`Reply` and is lowered by the compiler, as `parseVariant` (§41.13) types its result from its type argument. scrml
has no type parameters, so a library signature cannot carry the body's type; the compiler does.

### 2.2 In a server function

```scrml
${ import { respond, redirect, noContent } from 'scrml:reply'; }

function saveDraft(d: Draft) -> Reply {
    const row = ?{`INSERT INTO drafts (title) VALUES (${d.title}) RETURNING id, title`}.get();
    return respond(201, [{ name: "Cache-Control", value: "no-store" }], row);
}
```

`saveDraft` is stub-called, so under OQ4 only a 2xx status is admitted here; the client stub decodes the body
by its type (the row's), as it would `return row`. The import line is `import { respond, Reply } from 'scrml:reply'`
when the return type is written.

### 2.3 In an `<endpoint>` arm

```scrml
${
    import { respond, noContent, Reply } from 'scrml:reply';
    type Op:enum = { Fetch(id: int), Deny, Ping }

    function loadUser(id: int) {
        return ?{`SELECT id, name FROM users WHERE id = ${id}`}.get();
    }

    function deny() -> Reply {
        return respond(403, [], { error: "no" });
    }
}

<endpoint path="/gate" method="POST" accepts=Op>
    <Fetch(id) : loadUser(id)>
    <Deny : deny()>
    <Ping : noContent([])>
</endpoint>
```

`<Ping/>` (self-closing) already answers 204 (§61.5); `noContent(headers)` is the form that also sets headers.

### 2.4 In `handle()` (§40.3.5 respelled)

```scrml
${ function handle(request: Request, resolve: (req: Request) => Response) {
    if (!isAllowedIP(request)) {
        return respond(403, [], { error: "Forbidden" });
    }
    return resolve(request);
} }
```

`handle()`'s §40.3.2 return type `Response` admits a `Reply` (the compiler builds it); the post-middleware
`response.headers.set(…)` is out of this design's scope (a host-object method; flagged in §7).

---

## 3. Q2 — shapes

| Shape | Call | Wire | Compile-time checks |
|---|---|---|---|
| status only | `respond(404, [])` | 404, no body | status a literal int: 200–599 (r1: 199 and 600 are RangeError); a computed status is checked at run time (refusal: logged 500) |
| status + headers | `respond(200, [{ name: "Cache-Control", value: "no-store" }], v)` | 200, JSON of `v` | OQ6 names; CR/LF in literal values |
| redirect | `redirect("/home")` / `redirect("/home", 307)` | 303 (default) / 307 + `Location`, no body | status ∈ {301, 302, 303, 307, 308} (r1: `Response.redirect("/x", 200)` → RangeError) |
| null body | `noContent([])` | 204, no body | — |
| body | `respond(200, [], v)` | JSON of `v`, `Content-Type: application/json` | `v` passes the §12.5.3 serializability gate (E-ROUTE-003); a body with status 204 / 205 / 304 is a compile error (Bun accepts it, r1; WHATWG refuses it) |

**The body is a scrml value the compiler serializes.** This keeps the E-PROTECT-005 contract word for word: the
compiler, not the author, serializes the body, so E-PROTECT-005's trigger ("serializes its own response BODY")
is not met, and in a `protect=` file the body passes the same redact a returned value passes. A row body is
stripped (p5 is the measured analogue); an extracted protected scalar in the body is E-PROTECT-006, as in
`return u.passwordHash` today.

**Can the body ever be author-serialized text?** Not in the first cut (OQ5). If a text form is added later
(`respondText(status, headers, text, mediaType)` — a sketch, not proposed), `protect=` keeps S405: in a
`protect=` file it is E-PROTECT-005, file-scoped, whatever the text's provenance; outside one it is sent verbatim.
A text body built from a protected value would also be E-PROTECT-006 (p9: `JSON.stringify` of a protected value
→ E-PROTECT-006), but the contract does not rest on that.

---

## 4. Q3 — header values carrying protected data

Ruling -S490-response-stdlib-binding: "the §14.8.9 compile-time gate recognises it as an author-built response".
Lane reading (for veto): the **status and headers** are author-built, so each is an egress sink; the **body** is
compiler-serialized, so it is the existing compiler-owned sink. Concretely, the provenance analysis
(`protect-flow.ts`) models `scrml:reply` as it models `pick` / `omit` (§14.8.9 "First-party helpers are modelled,
not trusted"):

- `status` — a sink. A protected value in it is E-PROTECT-006 ("Arithmetic stays protected", so `u.pin * 1` is too).
- every `Header.name` and `Header.value`, and `redirect`'s `to` — sinks. `redirect("/x?h=" + u.passwordHash)` is
  E-PROTECT-006 (the sink list's "a `Location` or `Set-Cookie` header built from the column is egress even on a
  null-body response"); `reveal("passwordHash")` discharges it for that column, as anywhere.
- `body` — the compiler-emitted client-egress serializer of §14.8.9: rows strip by origin, extracted scalars are
  E-PROTECT-006.

Because `Reply` is not data (OQ3), the analysis never has to follow a reply through a container or a parameter: it
meets a `respond` call at a `return` (or an arm), and a function whose result is `Reply` hands it to its caller
by `return` only. Today's sink entries for `new Response` / `Response.json` / `Response.redirect` stay for impl#1
(Amendment S489: binding on an implementation that still compiles the construct).

---

## 5. Q4 — runtime

### 5.1 The emitted envelope

impl#1 today (every route-handler exit, `emit-server.ts` `_opaqueResultGuard`, and an `<endpoint>` arm, p3
`out.txt` l.1031–1043):

```js
if (_scrml_result instanceof _scrml_g.Response) {
  if (_scrml_result[_scrml_g.Symbol.for("scrml.protect.mediated")]) return _scrml_result;
  if (_scrml_result.body === null) return _scrml_result;
  return _scrml_protect_opaque_refusal();
}
return new _scrml_g.Response(_scrml_g.JSON.stringify(_scrml_protect_redact(_scrml_result) ?? null), {
  status: 200, headers: { "Content-Type": "application/json" } });
```

Proposed: a `Reply` lowers to a plain record tagged with a **module-private** symbol (`const _SCRML_REPLY =
Symbol("scrml.reply")`, not `Symbol.for`), and one branch is added **before** the `instanceof Response` test:

```js
if (_scrml_result !== null && typeof _scrml_result === "object" && _scrml_result[_SCRML_REPLY] === true) {
  return _scrml_reply_envelope(_scrml_result);   // status + checked headers + JSON(redact(body)) or null body
}
```

`_scrml_reply_envelope` builds the `Response` itself, so the body reaches the wire only through the redact. The
tag is a dispatch tag, not a trust token: forging it yields a reply whose body is still redacted, so it grants
nothing `respond` does not. On the bootstrap the same branch goes in `server-runtime.js` — `handleEndpoint` (l.3245
`return jsonResponse(host, 200, out.wire)`) and the route handler (l.3303) — as `respond(host, status, headers,
encode(bodyType, body))`, where the body's type descriptor comes from the arm / function result descriptor the
bootstrap already emits (b1: `result: { defs: [...], root: … }`). The body is encoded by its static type, so the
bootstrap's typed codec owns it by construction.

### 5.2 Limb 3

Unchanged, and no longer on the author's path. A `Reply` is not a `Response`, so it never meets the `instanceof`
test; the `Response` the envelope builds is compiler-owned. Limb 3 keeps catching what it exists for: a `Response`
from `fetch`, a `.clone()`, a callee the compile does not contain.

### 5.3 W-PROTECT-005's null-body seam

It disappears from scrml source, for two reasons, one of them measured now:

1. The author writes `redirect(…)` / `noContent(…)`; the compiler builds a null-body response and knows it. There is
   no construction the compiler proves payload-free that the runtime cannot recognise.
2. On the CI-pinned Bun 1.4.3, `Response.redirect(...)` and `Response.error()` **have `.body === null`** (probe r1).
   The W-PROTECT-005 row's measurement ("MEASURED on Bun 1.3.14 … a 0-byte ReadableStream") does not reproduce on
   1.4.3, so the impl#1 guard's `.body === null` test now passes them and W-PROTECT-005's message ("the runtime egress
   floor will still refuse it with a 500") is false on the pinned runtime. `package.json` still admits
   `"bun": ">=1.3.13"`, where it may be true. W-PROTECT-005 stays an impl#1-only row (Amendment S489) and its text
   needs that correction either way (PA action, §9).

### 5.4 Side finding — the mediated mark is forgeable (impl#1)

The "provenance mark" limb 3 consults is `Symbol.for("scrml.protect.mediated")` — the global registry, readable by
any program. Probe **p7**: a `protect=` server function that sets it on a `fetch` result and returns it compiles
(warnings only), and the emitted guard passes any value carrying it. §14.8.9 l.15259 asks for "a non-serializing
mark applied where the compiler constructs the response"; a registry symbol is non-serializing but not
unforgeable. Fix direction: a module-private `Symbol()` (or a `WeakSet` of compiler-built responses). The body that
escapes this way is whatever `fetch` returned (a protected value put into the fetch call is already E-PROTECT-006,
the call being host code), so the measured reach is a limb-3 bypass, not a demonstrated column leak. Not fixed
here (impl#1 frozen); PA action, §9. The `Reply` tag of §5.1 is safe to forge for the reason given there.

---

## 6. Q5 — migration

### 6.1 The cases

The ruling's count is "11 protect conformance cases". The tree at `84a95a864` has **16** `conformance/cases/protect/`
cases that construct or call `Response` (10 with `new …Response`/`new R`, 5 with a static, 1 clean `handle()`
case); a `\bnew [A-Z]` grep over the same directory gives 11, the eleventh being `nested-container-write-e006`
(`new Map`, not a response). Every one of the 16 is listed.

Of the 16, 12 are `xfail impl1-ts` on `g-impl1-db-item-body-s489` (all but `endpoint-multikey-arm-response`,
`e-protect-005-neg`, `handle-globalthis-response-clean`, `null-body-response-clean`), and the bootstrap refuses
`protect=` (E-BOOTSTRAP-UNSUPPORTED). Proposal: keep each existing case as the **impl#1 floor pin** the
Amendment S489 note requires ("BINDING on an implementation that still compiles the construct"), and add one
scrml-source twin per behaviour:

| Case (today) | Pins | After: scrml twin (new case) | Twin expects |
|---|---|---|---|
| `e-protect-005-pos` — `return new Response(JSON.stringify(u))` | E-PROTECT-005 | `reply-row-body-strip`: `return respond(200, [], u)` | no E-PROTECT-005; I-PROTECT-STRIP-001 |
| `e-protect-005-neg` — same, no `protect=` | clean | `reply-row-body-noprotect`: same twin, no `protect=` | clean |
| `null-body-response-clean` — `new Response(not, {302, Location:"/home"})` | clean | `reply-redirect-clean`: `return redirect("/home", 302)` | clean; no W-PROTECT-005 |
| `w-protect-005-null-body-static` — `Response.redirect("/home", 302)` | W-PROTECT-005 | covered by `reply-redirect-clean` | — (W-PROTECT-005 stays impl#1-only) |
| `response-header-e006` — `Location: "/x?h=" + u.passwordHash` | E-PROTECT-006 | `reply-header-e006`: `return redirect("/x?h=" + u.passwordHash, 302)` | E-PROTECT-006 |
| `endpoint-multikey-arm-response` — `<Deny : { jsonrpc, result: Response.json(…, {403}) }>` | E-PROTECT-005 (scanner framing) | `reply-endpoint-arm-clean`: `<Deny : respond(403, [], { jsonrpc: "2.0", error: "no" })>` | clean |
| `handle-alias-response-e006`, `handle-alias-response-json-e006`, `handle-bound-json-exit-e006`, `handle-computed-global-response-e006`, `handle-destructure-response-e006`, `handle-destructure-response-json-e006`, `handle-globalthis-response-e006`, `handle-globalthis-response-json-e006`, `handle-self-response-e006` | E-PROTECT-006 on nine spellings of the platform `Response` in `handle()` | `reply-handle-row-strip`: `return respond(200, [], u)` in `handle()` | clean; strip at the `handle()` exit sink |
| `handle-globalthis-response-clean` | clean | `reply-handle-clean`: `if (u is not) { return respond(404, []); } return respond(200, [], { id: u.id, name: u.name });` | clean |
| (new) | — | `reply-status-internal-route`: stub-called fn `return redirect("/home")` | `E-REPLY-STATUS-INTERNAL-ROUTE` (OQ4) |
| (new) | — | `reply-not-data`: `let r = respond(200, [], 1); return [r];` | the OQ3 non-data code |
| (new) | — | `reply-owned-header`: `respond(200, [{ name: "Content-Type", value: "text/html" }], v)` | the OQ6 code |

A bootstrap-facing `notin` expectation (E-NEW-NOT-IN-SCRML on `new Response`) belongs with the S489 `new` cases,
not here; it is switched on only after the text below lands (the PA sequencing note of ruling 6).

### 6.2 SPEC text, before → after

| Site | Before | After (proposed) |
|---|---|---|
| §34 E-PROTECT-005, resolution | "return the VALUE …; or move the function… STATUS AND HEADERS ARE NOT RESTRICTED — `new Response(not, { status, headers })` carries no body" (message, `emit-server.ts`) | "return the value, or `respond(status, headers, value)` (`scrml:reply`) to set status and headers — the compiler serializes and redacts the body; `redirect(to)` / `noContent(headers)` for a null body." Trigger unchanged; add: "a `Reply` body is compiler-serialized and does not trigger this code." |
| §34 W-PROTECT-005 | "Resolution: write the equivalent explicit null-body form … `new Response(not, { status: 302, … })`" | "impl#1-only (Amendment S489). Resolution: `redirect(to, status)` / `noContent(headers)` (`scrml:reply`)." + the r1 correction (§5.3). |
| §14.8.9 Sinks | "every argument of an author-built `Response` …" | add: "the status, every header name and value, and `redirect`'s target of a `scrml:reply` call (§61.5)". |
| §14.8.9 ⚑ unit paragraph | contract sentence | unchanged; add a pointer: "the form is `scrml:reply` (§61.5)". |
| §40.3.5 | `return new Response("Forbidden", { status: 403 });` + S489 "owed" note | `return respond(403, [], { error: "Forbidden" });`; the owed note resolved. |
| §61.5 | "no per-arm header control beyond the content type" | an arm's value MAY be a `Reply` (status, headers, body); the compiler still owns `Content-Type` and the 400 / 415 decode envelope. |
| §12.5.3 | — | a `Reply` from a stub-called server function: 2xx only (OQ4). |
| new §41.x `scrml:reply` | — | the module, the three calls, `Header`, `Reply`, the non-data rule, the codes. |

### 6.3 Compiler work this implies

**Bootstrap (the target; owes it):**

1. `stdlib/reply/index.scrml` (scrml only).
2. `analyze.scrml`: type `respond` / `redirect` / `noContent` to `Reply` carrying the body's static type; the OQ3
   non-data rule; OQ4 placement (and the internal-route 2xx rule); literal status / redirect-status / null-body
   checks; OQ6 header-name and CR/LF checks; E-ROUTE-003 on the body.
3. `print-server.scrml` + `server-runtime.js`: the route, `<endpoint>` arm and `handle()` result branch of §5.1,
   with the body descriptor; the runtime status / header refusal (logged 500).
4. The protect interplay (§4) lands when the bootstrap builds the protect floor (it refuses `protect=` today; the
   S452 static option applies).
5. Codes: the OQ3, OQ4 and OQ6 codes; §34 rows per §34.0.

**impl#1 (frozen; OQ7):** under (b) one refusal — `scrml:reply` imported → `E-IMPL1-RULED-FORM-UNSUPPORTED`
(`impl1-ruled-form-refusal.ts`) — needs a **ruled carve-out**. Under (a), a carve-out covering: the envelope branch
at each `_opaqueResultGuard` site and the `<endpoint>` arm emitter (`emit-server.ts`), the `scrml:reply` model in
`protect-flow.ts` (§4), the checks of §6.3 item 2, and the module. Without a carve-out the module must not be
importable on impl#1 (probe p2 is the silent-200 failure).

**SPEC + conformance:** §6.1 and §6.2 (a spec lane, after the owner answers).

---

## 7. Out of scope, recorded

- `handle()` post-middleware (`response.headers.set(…)`, §40.3.1 / §40.4) mutates the host `Response` that
  `resolve` returns; it is a host-object method call with no scrml form. Not addressed by the rulings.
- Open redirects (`redirect(request-derived)`) — a different property from §14.8.9's.
- The §19.9.6 idempotency limit (§14.8.9 "a KNOWN LIMIT") applies to a `Reply` on a non-monotone batch as it does
  to an author `Response` today, unless the store learns status + headers.

## 8. Q6 — regex (ledger IN-15), scoped only

The response form works as a compiler-typed stdlib export because a `Reply` is consumed at one place — the egress —
and never needs to exist as data. A regex is the opposite: a value authors build once and pass to `test` / `match` /
`replace` (`scrml:regex` already exports a `patterns` catalog of them), and IN-15's own condition is "no regex until
regex has a ruled type" (capability ledger IN-15; Appendix D.1 "`match` / `search` wait on a ruled regex type"; the
bootstrap has no regex-literal expression, known-gaps `giti-016` note). A `<host>` handle would not do either:
§21.3.3 rule 15 makes a host handle non-data (no cell, no struct field, no wire), and a JS `RegExp` carries
`lastIndex` state, which §45.6 value semantics do not admit. **Rec:** not the same path. A regex form needs its own
design pass on the *type* first (value semantics, flags as a unit enum, the literal's grammar on the bootstrap); a
stdlib module can then carry the construction and the operations. **INTERIM** unchanged.

## 9. Prior art

| Framework | Form | Notes |
|---|---|---|
| React Router v7 / Remix | `return data(value, { status, headers })` | replaced `json()`; plain return serializes automatically — the same split as §2 ([docs](https://reactrouter.com/api/utils/data)) |
| SvelteKit | `redirect(status, location)` (300–308), `error(status, body)` | status-range checks at the call ([docs](https://svelte.dev/docs/kit/errors)) |
| axum (Rust) | `(StatusCode, HeaderMap, Json(body))` via `IntoResponse` | the framework serializes `Json`; response parts may add headers but cannot change status or body ([docs](https://docs.rs/axum/latest/axum/response/index.html)) |

Each keeps the body a value the framework serializes and makes status / headers data — what ruling 6 states.

## PA action requested

1. Put OQ1–OQ8 to the owner.
2. File a gap: **the §14.8.9 limb-3 provenance mark is a registry symbol and forgeable** (probe p7, impl#1) — fix
   direction §5.4; severity for the PA (measured reach is a limb-3 bypass; no column leak demonstrated).
3. File a gap: **W-PROTECT-005's measured premise does not hold on Bun 1.4.3** (probe r1) — the row's text and
   message claim a 500 the pinned runtime does not produce.
4. After the owner answers: a SPEC lane (§6.2, §6.1 cases), then a bootstrap lane (§6.3), and the impl#1 carve-out if
   ruled.

## Tags

`#s490` `#response-form` `#scrml-reply` `#protect` `#E-PROTECT-005` `#W-PROTECT-005` `#E-PROTECT-006` `#endpoint`
`#handle` `#stdlib` `#design-pass` `#regex-IN-15`

## Links

- Rulings: `scrml-support/user-voice-scrml.md` §S490 (-S490-response-form, -S490-response-stdlib-binding)
- SPEC: `compiler/SPEC.md` §14.8.9, §34 (E-PROTECT-004/005/006, W-PROTECT-005), §21.3.3, §21.3.1.1, §12.5, §19.9.2,
  §40.3.5, §61.5, Appendix D
- Code: `compiler/src/codegen/emit-server.ts` (`_protectResponseGate`, `_opaqueResultGuard`),
  `compiler/src/codegen/protect-egress.ts` (`findAuthoredResponseConstruction`, `_scrml_protect_mediated`),
  `compiler/src/codegen/protect-flow.ts` (Response sinks), `compiler/self-host-v2/slice-m1/runtime/server-runtime.js`
  (`respond`, `handleEndpoint`)
- Probes: `~/.cache/scrml/review/s490-response-form/probes/`, `~/.cache/scrml/review/s490-spec-rulings/probes/`
- Prior lane: PR #2398 (s490-spec-rulings, item 6a)
- Capability ledger: `scrml-support/capability-ledger.md` IN-15
