# s490-reply-followup — design pass: `scrml:reply`'s open edges (handle() header mutation, open redirects, reply idempotency)

**Lane:** s490-reply-followup · **Date:** 2026-12-23 · **Base:** origin/main `60a4af32c` · **Kind:** design proposal
(probes + SPEC reading; no `compiler/src`, no `self-host-v2`, no SPEC edit for this part).
**Probes:** `~/.cache/scrml/review/s490-reply-followup/probes/` — `headers-probe.js` (+`.log`), `url-probe.js`
(+`.log`), `b1/` (impl#1 compile of a `handle()` that mutates headers). Runtime: Bun 1.4.3 (the CI pin). impl#1 =
`bun compiler/src/cli.js compile`; bootstrap = `bun scripts/scrml-boot.ts compile`. SPEC line numbers are at
`60a4af32c`.

## The ruling (verbatim, not widened)

`scrml-support/user-voice-scrml.md` "⭐ RULED — three ⚑ OPEN items left by PR #2416 (S490, 2026-12-23)", item 3:
the PA's put *"Not covered by the response-form design: `handle()` post-middleware `response.headers.set`, open
redirects, the §19.9.6 idempotency limit for a reply. Rec: a short follow-up design pass before the bootstrap builds
`scrml:reply`."*; owner verbatim **"your recs. go"**; → RULED (3): *"a follow-up design pass on `handle()` header
mutation, open redirects and reply idempotency runs before the bootstrap builds `scrml:reply`."* Cite
`ruling:user-voice-scrml.md-S490-reply-followup-design`.

This document is that pass. It decides nothing; each question below carries options and a recommendation tagged
**INTERIM** or **PERMANENT** (a PERMANENT limit names its capable alternative).

---

## 0. Owner questions (each with a recommendation)

**OQ-A — `handle()` post-middleware header mutation.** `response.headers.set(…)` on the `Response` that `resolve`
returns (§40.3.1, §40.4) DOES bypass §41.23's owned-header refusals, and silently: measured, a
`set("Set-Cookie", …)` deletes the compiler's session and CSRF cookies, and a `set("Content-Type", "text/html")`
re-types a JSON body as HTML (§A.2). The CR / LF check is not bypassed in effect — the host refuses — but as an
uncaught `TypeError`, not §41.23's logged 500. Options: (a1) the same rule on the host surface — compile-time
for literal names / values, a run-time guard on the resolved `Headers`; (a2) a different surface — a `scrml:reply`
member that appends author headers to the resolved response and returns a reply, with the host `.headers` mutation
refused once it exists; (a3) refuse post-middleware header writes outright.
**Rec: (a2), PERMANENT** — name `addHeaders(response, headers: Header[]) -> Reply` (append-only, the §41.23 owned
and CR / LF rules, the result is a `handle()` return); the host spelling `response.headers.set/append/delete` in a
`handle()` body is a compile error once `addHeaders` exists (code lane-chosen, e.g. `E-MW-HEADERS-MUTATION`), and
the §40.3.1 / §40.4 examples are respelled. The bootstrap builds `handle()` and `scrml:reply` together (it has
neither today), so it needs no interim. **impl#1: carry the live hole as a gap (INTERIM)** — impl#1 is frozen
and refuses `scrml:reply`; a run-time `Headers` guard there is an S471-style carve-out the owner may grant (the
hole is live on impl#1 today, `g-impl1-handle-post-headers-overwrite-owned-s490`). (a3) is not recommended: the
SPEC's own examples (`X-Response-Time`, `X-Request-Id`) are legitimate post-middleware writes.

**OQ-B — open redirects.** A `redirect(to)` whose `to` is request-derived (`?next=`) sends the user wherever the
request says. Options: (b1) refuse a non-literal target at compile time; (b2) an origin allowlist on `<program>`;
(b3) same-origin by default for a computed target, checked at run time; (b4) a typed target — `redirect` takes a
`LocalPath` / `ExternalUrl` produced by a parse function returning `T | not`.
**Rec: (b3) + (b2), PERMANENT.** A computed target SHALL resolve, under the WHATWG URL parser against the request's
own origin, to that origin — and the compiler SHALL send the resolved absolute URL, not the author's string
(§B.2: a prefix check is bypassed by `/\evil`, `/\t/evil`, and a normalised `/..//evil` re-reads as `//evil`). A
computed cross-origin target is admitted only for an origin in `<program redirect-origins="https://a.example …">`
(the capable alternative). A literal target is the author's and is not checked beyond §41.23's CR / LF. A refused
target is answered **400** with no body, logged without the target (sub-question: §41.23's other run-time refusals
are a logged 500; a 400 is recommended here because the input is the client's, and a crafted link should not page
an operator). (b1) refuses `redirect("/items/" + id)`; (b4) is a sound later DX layer but needs a type whose only
consumer is `redirect`, and the run-time floor is needed regardless. **E-PROTECT-006 is orthogonal and stacks**:
it is a compile-time confidentiality check (a protected column must not leave in `Location`); the origin check is a
run-time integrity check (the destination). Neither discharges the other (§B.3).

**OQ-C — reply idempotency vs §19.9.6.** The only path where a reply meets the idempotency store is rule 3 of §41.23
— a stub-called server function (2xx only) on a non-monotone batch. The §14.8.9 KNOWN LIMIT's cause (an author
`Response` is a stream the store cannot read) does not apply to a reply: the compiler holds its status, headers and
body as values before it serialises them. The store already holds `response_status` and `response_body`; it lacks
headers. Options: (c1) store the author headers too and replay the reply exactly; (c2) store status + body, drop
headers on replay; (c3) refuse a header-bearing reply on a non-monotone batch; (c4) keep the KNOWN LIMIT (a retry
re-executes the body).
**Rec: (c1), PERMANENT** — add `response_headers` (the reply's author headers, JSON) to the §19.9.6 store; replay
reproduces status, author headers and the stored body; compiler-owned headers (the session re-stamp, the CSRF
cookie — exactly the ones §41.23 refuses in a reply) are computed fresh for the retry and never stored; in a
`protect=` scope the stored body is the redacted serialisation. A reply with no headers replays exactly under
today's schema. **INTERIM (c3)** only if `scrml:reply` ships before the store learns headers: a reply with a
non-empty `headers` on a non-monotone batch is a compile error naming `.idempotent()` (§19.9.7) and the store
change. (c2) silently drops a `Set-Cookie` on exactly the retry that needed it; (c4) double-writes.

**OQ-D (side finding, not one of the three) — the §40.3.1 / §40.4 examples do not compile.** The canonical
`function handle(request: Request, resolve: (req: Request) => Response)` is `E-TYPE-UNKNOWN-NAME` on impl#1
(measured, probe `b1` first run: *"'request' is annotated with an unrecognized type name 'Request'"*) and
`E-SCOPE-001` on the bootstrap (spec-coverage §40.3 row, gap `g-boot-handle-reserved-name-unchecked-s473`). The
examples only run with the annotations removed. **Rec:** respell them when OQ-A lands (INTERIM: a note that the
annotations are not yet accepted); what `Request` / `Response` are as scrml types is a separate question, not
decided here.

---

## A. `handle()` post-middleware header mutation

### A.1 What the SPEC says

- §40.3.1 (`:36700`) and §40.4 (`:36782`) show `response.headers.set("X-Response-Time", …)` /
  `response.headers.set("X-Request-Id", reqId)` on the value `resolve(request)` returns.
- §40.3.3 (`:36732`): `… → [route dispatch] → handle() POST → [security headers] → [logging]`. The route's
  compiler-owned effects — the session cookie *"at the return seam"* (§20.5.1 step 3) and the CSRF cookie — are on
  the `Response` before `handle()` POST sees it.
- §41.23 (`:38698`) refuses `Content-Type`, `Content-Length`, `Transfer-Encoding`, `Connection` and the compiler's
  `Set-Cookie` names in a reply, and CR / LF in a header; its "Not decided here" paragraph (`:38740`) names this
  surface as *"a host-object method call with no scrml form"*.

### A.2 Measured

- **Host semantics** (`probes/headers-probe.log`, Bun 1.4.3): a `Response` carrying the two compiler cookies, then
  `headers.set("Set-Cookie", "theme=dark")` → `getSetCookie()` is `["theme=dark"]` — **both compiler cookies gone**.
  `set("Content-Type", "text/html")` on a JSON response → `text/html`. `append("Set-Cookie",
  "__Host-scrml_sid=attacker; …")` → a second session cookie line. A CR or LF in a value → `TypeError: Header 'X-T'
  has invalid value` (refused, by a throw). `Response.redirect(…)`'s headers are mutable in Bun.
- **impl#1** (`probes/b1/`): a `handle()` doing `response.headers.set("Set-Cookie", "theme=dark")` and
  `set("Content-Type", "text/html")`, beside a `login()` that calls `session.set`, compiles with no diagnostic. The
  emitted server appends the session cookie inside the route handler (`_resp.headers.append('Set-Cookie', _ck)`,
  `b1/out/app.server.js:152`, the `_scrml_session_cookie_wrap` around the login route, `:264`) and runs the `handle()` body afterwards, around the whole route dispatch (`_scrml_mw_wrap(_scrml_route_dispatch)`, `:283`; the body at `:201`–`:216`), so on every response that
  passes through it — the login included — the session cookie is deleted: the login does not stick, and §20.5.1's
  sliding re-stamp is lost on every request. The `text/html` re-typing serves a JSON body (author data, possibly a
  user-written string) as a document.
- **Bootstrap:** builds no `handle()` (spec-coverage §40.3 SILENT-ACCEPT; `g-boot-handle-reserved-name-unchecked-s473`).

So the post-middleware surface reaches every header §41.23 refuses, with no compile-time or run-time check. Who
pays: the adopter whose logins silently fail after adding a cookie in `handle()` (a confusing, unreported
failure), and their users if a re-typed JSON response renders an attacker-supplied string as HTML.

### A.3 Options

| | What | Cost | Verdict |
|---|---|---|---|
| a1 | Same rule, host surface: the compiler recognises `<x>.headers.set/append/delete` on the resolved response; literal owned name → `E-REPLY-HEADER-OWNED`, literal CR / LF → `E-REPLY-HEADER-CRLF`; a run-time guard wraps the resolved `Headers` (owned names, a wholesale `set` / `delete` of `Set-Cookie`, CR / LF → the §41.23 logged 500) | the compile-time half must follow a host object through aliases (`const h = r.headers; h.set(…)`, a helper taking `h`) — only the run-time guard is total; keeps a host-object API in scrml | INTERIM only (impl#1, if granted) |
| a2 | A scrml form: `addHeaders(response, headers: Header[]) -> Reply` in `scrml:reply` — appends, never replaces; §41.23's owned / CR-LF rules; the result is a `handle()` return. The resolved response is a non-data host value (the §21.3.3 rule-15 shape) that may only be returned or passed to `addHeaders` | one more member; the host `.headers` spelling is retired (a compile error once `addHeaders` exists) | **PERMANENT — rec** |
| a3 | Refuse post-middleware header writes | loses `X-Response-Time` / `X-Request-Id` (the SPEC's own examples) with no replacement | not recommended (a limitation with no capable alternative) |

Why a2: it keeps status / headers as data, which is what ruling -S490-response-form chose over host `Response`
construction; append-only removes the cookie-deletion hole by construction rather than by guard; and it removes a
host-object method from the language at the same point S489 removed `new Response` (§7.2.1 Amendment S489-b).

```scrml
// a2 — the §40.4 example, respelled
${ import { addHeaders } from 'scrml:reply'; }

${ function handle(request, resolve) {
    const reqId = crypto.randomUUID();
    const response = resolve(request);
    return addHeaders(response, [{ name: "X-Request-Id", value: reqId }]);
} }
```

Detail for the SPEC lane, if ruled: `addHeaders` on a response the route built from a reply appends after the
reply's own headers; on a compiler-built response (a plain return, a static file, the no-match 404) it appends after
the compiler's. `[security headers]` still runs after `handle()` POST (§40.3.3) and still wins for the headers it
sets — the order is unchanged.

## B. Open redirects

### B.1 What the SPEC says

- §41.23 (`:38634`): `redirect(to: string, status)` → `Location: to`; status 301 / 302 / 303 / 307 / 308; a
  CR / LF in a literal target is `E-REPLY-HEADER-CRLF`, a computed one a logged 500 (`:38708`).
- §41.23 rule 3 (`:38666`): a `redirect` on the stub path is `E-REPLY-STATUS-INTERNAL-ROUTE` — so an open redirect
  can arise only at an `<endpoint>` arm or a `handle()` return, the two places a request reaches the server as a
  navigation or an external API call.
- §41.23 "Protected columns" (`:38721`) / §14.8.9: `redirect`'s target is an egress sink — a protected value in it
  is `E-PROTECT-006` (`redirect("/x?h=" + u.passwordHash)`). That is confidentiality, by provenance, in a
  `protect=` scope; it says nothing about who chose the destination.
- Nothing in the SPEC constrains the target's origin.

### B.2 Measured — why a prefix check is wrong (`probes/url-probe.log`, Bun 1.4.3, base `https://app.example/account`)

| target | resolves to |
|---|---|
| `/home`, `/items/42?tab=a`, `./x`, `x`, `?next=1`, `#frag` | same origin |
| `//evil.example/x`, `/\evil.example/x`, `\\evil.example/x`, `/\t/evil.example/x` | **off-origin** `https://evil.example/x` |
| `https://evil.example/`, `javascript:alert(1)` | off-origin |
| `/..//evil.example` | same origin, **pathname `//evil.example`** — re-emitting the pathname as `Location` would read as off-origin |
| `/%2F%2Fevil.example` | same origin (encoded) |

A check of the form "starts with `/` and not `//`" admits `/\…` and `/\t/…`. The only sound check parses the target
the way the browser will (WHATWG URL against the request origin), compares origins, and sends something the browser
cannot re-read differently — the resolved absolute URL.

### B.3 Options

| | What | Cost | Verdict |
|---|---|---|---|
| b1 | Refuse a non-literal target (compile time) | refuses `redirect("/items/" + id)`, the common case | not recommended |
| b2 | `<program redirect-origins="…">` — computed cross-origin targets admitted for listed origins only | one attribute; nothing for same-origin | **PERMANENT — rec, as the capable alternative to b3** |
| b3 | Computed targets same-origin by default, checked at run time (WHATWG parse against the request origin; send the resolved absolute URL); a refusal answers 400, no body, logged without the target | a parse per computed redirect | **PERMANENT — rec** |
| b4 | Typed target: `localPath(s) -> LocalPath \| not`, `externalUrl(s, allow) -> ExternalUrl \| not`; `redirect` takes those or a literal | two types whose only consumer is `redirect`; still needs b3's parse inside `localPath` | later DX layer, not now |

**E-PROTECT-006 interaction (both apply; neither discharges the other).** A same-origin target can still carry a
protected value (`/x?h=` + a hash) — E-PROTECT-006, compile time, `reveal("col")` discharges it as anywhere. An
allowlisted origin does not discharge E-PROTECT-006, and `reveal` does not admit an off-origin target. The origin
refusal's log line omits the target (it is attacker text; CR / LF are already refused, but a log is not the place to
copy it), so the refusal itself is not an egress.

Out of scope, recorded: a client-side open redirect through `navigate(param)` (§20.1) — the same property on the
client; worth the same rule, not this ruling's surface.

## C. Reply idempotency vs §19.9.6

### C.1 What the SPEC says

- §19.9.6 (`:24381`): non-monotone batches get `Idempotency-Key`; on a hit the stub returns the stored result. The
  store's columns are `key`, `response_body`, `response_status`, `created_at`, `expires_at` — **no headers**.
  S473 D24: the obligation binds any compiler-emitted retry of a call whose body may have run.
- §14.8.9 KNOWN LIMIT (`:15378`): an author `Response` exits ahead of the store — a retry re-executes; capturing it
  would mean reading a stream, and would replay *"under the wrong status and without its headers"*; *"Closing it
  needs a store that can hold status + headers + a buffered body, which is a §19.9.6 change."*
- §41.23 rule 3: a reply on the stub path is 2xx only; its headers are sent.

### C.2 Analysis

The intersection is narrow: a stub-called server function, on a non-monotone batch, returning `respond(2xx,
headers, body)`. `<endpoint>` arms and `handle()` are not compiler-retried calls. For that path the KNOWN LIMIT's
cause is gone: the compiler builds the envelope from values it holds, so it can store them before serialising. What
the store lacks is the headers. Replaying author headers is correct — the client retried because it may never have
seen the first answer, so a `Set-Cookie` the author set must arrive on the retry. Replaying **compiler-owned**
headers would not be: the session re-stamp and the CSRF cookie belong to the retry's own request. §41.23 already
keeps those out of a reply (`E-REPLY-HEADER-OWNED`), so "store the reply's headers" and "recompute the owned ones"
fall out of the existing split with no new rule.

### C.3 Options

| | What | Cost | Verdict |
|---|---|---|---|
| c1 | Add `response_headers` (JSON) to the store; replay status + author headers + body; owned headers recomputed; `protect=` stores the redacted body | a column (an `ALTER TABLE … ADD COLUMN` on existing deployments, nullable) | **PERMANENT — rec** |
| c2 | Store status + body; drop headers on replay | silent loss of a `Set-Cookie` on the retry that needed it | not recommended |
| c3 | Refuse a reply with non-empty `headers` on a non-monotone batch unless `.idempotent()` | a compile-time limit | **INTERIM, only if the reply ships before c1** |
| c4 | Leave it outside the store (today's KNOWN LIMIT) | a retry double-writes | not recommended |

A header-free reply already replays exactly under today's schema (status + body), so c3, if needed, is narrow.

---

## D. What this implies (if ruled as recommended)

- **SPEC lane:** §41.23 gains `addHeaders` (OQ-A), the redirect-origin rule and `redirect-origins=` (OQ-B), and the
  idempotency paragraph (OQ-C); §40.3.1 / §40.4 respelled and the host `.headers` mutation refused; §19.9.6's
  schema gains `response_headers`; the §14.8.9 KNOWN LIMIT narrows to an author `Response` (which E-NEW-NOT-IN-SCRML
  retires). New §34 rows for the `handle()` mutation code and the redirect-origin refusal (run-time; RUNTIME-SURFACED).
  Conformance: an `<endpoint>` arm redirect with a `?next=//evil` input (expect 400) and a `/next` input (expect a
  303 to the absolute same-origin URL); a `handle()` using `addHeaders` beside a login (expect the session cookie
  present); a `handle()` with `response.headers.set` (expect the new code).
- **Bootstrap (`g-boot-reply-unbuilt-s490`):** build `handle()` with `addHeaders` from the start, the run-time origin
  check in the reply branch, and c1 when U1d builds the store.
- **impl#1:** `g-impl1-handle-post-headers-overwrite-owned-s490` (filed by this lane) carries the live hole; a
  run-time guard there is an owner carve-out call.

## E. Prior art

| Framework | Post-middleware headers | Redirect targets |
|---|---|---|
| SvelteKit | `handle` returns `resolve(event)`; headers via `setHeaders` (throws on `set-cookie`, which must go through `cookies.set`) | `redirect(status, location)` — no origin check |
| Next.js middleware | `NextResponse.next()` then `res.headers.set`, `res.cookies.set` | `NextResponse.redirect(url)` takes an absolute `URL` |
| Rails | `after_action` | `redirect_to` refuses an off-host target unless `allow_other_host: true` (7.0+, `raise_on_open_redirects`) |

Rails' default is OQ-B's rec (same-origin unless explicitly allowed); SvelteKit refusing `set-cookie` through its
header setter is OQ-A's owned-header split.

## PA action requested

1. Put OQ-A, OQ-B, OQ-C (and OQ-D's respelling) to the owner.
2. After the answers: a SPEC lane (§D), then the bootstrap builds `scrml:reply` with them
   (`g-boot-reply-unbuilt-s490`).
3. Triage `g-impl1-handle-post-headers-overwrite-owned-s490` (filed here, MED): carry, or an impl#1 carve-out for the
   run-time guard.

## Tags

`#s490` `#scrml-reply` `#handle` `#middleware` `#open-redirect` `#idempotency` `#E-PROTECT-006` `#design-pass`

## Links

- Ruling: `scrml-support/user-voice-scrml.md` (-S490-reply-followup-design; context -S490-reply-form)
- SPEC: §41.23, §40.3, §40.4, §19.9.6, §19.9.7, §14.8.9, §20.5.1, §21.3.3 rule 15, §7.2.1 Amendment S489-b
- Prior design: `docs/changes/s490-response-form/proposal.md` §7
- Gaps: `g-boot-reply-unbuilt-s490`, `g-impl1-reply-refusal-s490`, `g-boot-handle-reserved-name-unchecked-s473`,
  `g-impl1-handle-post-headers-overwrite-owned-s490`
