/**
 * @module commands/dev
 * scrml dev subcommand.
 *
 * Compile + watch + serve, default port 3000.
 *
 * ARCHITECTURE (issue #724). The parent process compiles and watches; the actual
 * app runs in a CHILD process (`runDevChildServer`) behind a STABLE reverse proxy
 * the parent owns. On every successful recompile the parent respawns the child.
 * The reason is Bun's module cache: within one process Bun never re-evaluates a
 * recompiled `*.server.js` (a `?t=` query on a `file://` URL is ignored), so an
 * in-process reload served the STALE handler; copying the bundle to a fresh path
 * defeats the cache but relocates the `import.meta.dir`-anchored session store. A
 * fresh child process re-evaluates the whole server graph AND keeps
 * `import.meta.dir` at the real output dir, so state beside the bundle survives.
 *
 * Server function routes / WebSocket channels: inside the child, after each
 * compilation pass, `*.server.js` files are scanned and imported — exports shaped
 * `{ path, method, handler }` become live routes; `_scrml_ws_handlers` exports are
 * merged into the Bun.serve() `websocket:` option (see `loadServerRoutes`). The
 * parent reverse-proxies HTTP and WebSocket upgrades to the child, and serves the
 * dev-infra endpoints (`/_scrml/live-reload` SSE, the hot-reload client) itself so
 * the reload stream is stable across child respawns.
 */

import { statSync, existsSync, readdirSync, watch, writeFileSync, rmSync, readFileSync, realpathSync } from "fs";
import { tmpdir } from "os";
import { resolve, dirname, join, basename, relative } from "path";
import { compileScrml, scanDirectory, findOutputFiles, toPosixSpecifier } from "../api.js";
import { resolveModulePathNative } from "../module-resolver.js";
import { moduleFormatNotices } from "./module-format-notice.js";
import { stripRedundantCode } from "./diagnostic-format.js";
import { selectRequestOnion, formatOnionConflict } from "./select-request-onion.js";
import { createTenantGate, tenantHealthReason, TENANT_REFUSED_STATUS_TEXT } from "../codegen/tenant-startup-check.ts";
import { listen, listenOrExit, parseHostFlag, networkNotice, displayUrl, DEFAULT_HOST } from "./listen.js";
import {
  _scrml_static_request_path,
  _scrml_static_servable,
  readClientAssetManifest,
  relFromRoot,
  CLIENT_ASSET_MANIFEST,
} from "../static-serve-policy.js";

// ---------------------------------------------------------------------------
// Help text
// ---------------------------------------------------------------------------

function printHelp() {
  console.log(`scrml dev <file.scrml|directory> [options]

Compile scrml source, start a dev server, and watch for changes.
The browser reloads automatically when files change.

Arguments:
  <file.scrml>            A single .scrml file
  <directory>             A directory — all .scrml files inside are compiled

Options:
  --output, -o <dir>      Output directory (default: dist/ next to input)
  --port, -p <n>          HTTP port for dev server (default: 3000)
  --host [addr]           Address to listen on (default: 127.0.0.1 + ::1 — this
                          machine only). Bare --host listens on every interface
                          (0.0.0.0 + ::), e.g. to open the app from a phone on
                          your LAN; the dev server and its compile-error page are
                          then reachable by anyone on the network. --host=<addr>
                          for a specific one; 127.0.0.1 / 0.0.0.0 also open ::1 / ::.
  --idle-timeout <n>      Bun.serve idleTimeout in seconds (default: 120; raises
                          the 10s default so long data-layer routes finish)
  --verbose, -v           Show per-stage timing and counts
  --module-format=<fmt>   Client runtime module format: classic (default) or esm
                          (esm emits ES modules + type="module" tags and runs in a
                          browser, but is experimental/opt-in; classic is the only
                          conformance-tested path)
  --embed-runtime         Embed runtime inline instead of writing a separate file
  --convert-legacy-css    Convert <style> blocks to #{...}
  --validate-emit         Parse every emitted JS artifact (E-CODEGEN-INVALID-LOGIC); abort on malformed output
  --no-validate-emit      Opt out of the emitted-JS parse gate (dev/CI escape hatch)
  --help, -h              Show this message

Examples:
  scrml dev src/app.scrml
  scrml dev src/ --port 8080
  scrml dev src/app.scrml --host        # reachable from your LAN
`);
}

/**
 * Parse dev-command arguments.
 *
 * @param {string[]} args
 * @returns {{ inputFiles: string[], outputDir: string|null, verbose: boolean,
 *             convertLegacyCss: boolean, embedRuntime: boolean, port: number,
 *             host: string, idleTimeout: number }}
 */
export function parseArgs(args) {
  const inputFiles = [];
  let outputDir = null;
  let verbose = false;
  let convertLegacyCss = false;
  let embedRuntime = false;
  let port = 3000;
  // g-dev-server-binds-all-interfaces: loopback by default; `--host` opts in to
  // the network (see ./listen.js for why 127.0.0.1 rather than "localhost").
  let host = DEFAULT_HOST;
  // ss33 item 3 (g-dev-server-idletimeout-not-configurable): the S221 raise to
  // 120s (so legitimate >10s data-layer routes are not truncated mid-flight) is
  // now an overridable knob, mirroring `--port`. Default stays 120 so unset
  // callers are byte-unchanged.
  let idleTimeout = 120;
  // W2 §21.7: auto-gather defaults ON. `--no-gather` opts out.
  let gather = true;
  // S142 — emitted-JS parse gate. undefined = compileScrml default; `true`
  // forces on; `false` (--no-validate-emit) is the dev opt-out.
  let validateEmit = undefined;
  // ESM chunks arc (Unit 1) — client runtime module format (classic|esm).
  // Default `classic` is byte-identical to pre-arc output.
  let moduleFormat = "classic";

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--output" || arg === "-o") {
      outputDir = args[++i];
    } else if (arg === "--module-format" || arg.startsWith("--module-format=")) {
      // ESM chunks arc (Unit 1) — `--module-format=classic|esm`. Both `=value`
      // and space-separated shapes accepted; unknown value errors.
      let raw;
      if (arg === "--module-format") {
        raw = args[++i];
        if (!raw) {
          console.error(`--module-format requires a value: classic|esm`);
          process.exit(1);
        }
      } else {
        raw = arg.substring("--module-format=".length);
      }
      if (raw !== "classic" && raw !== "esm") {
        console.error(`Unknown --module-format value: "${raw}". Valid values: classic, esm`);
        process.exit(1);
      }
      moduleFormat = raw;
    } else if (arg === "--verbose" || arg === "-v") {
      verbose = true;
    } else if (arg === "--convert-legacy-css") {
      convertLegacyCss = true;
    } else if (arg === "--embed-runtime") {
      embedRuntime = true;
    } else if (arg === "--validate-emit") {
      validateEmit = true;
    } else if (arg === "--no-validate-emit") {
      validateEmit = false;
    } else if (arg === "--no-gather") {
      // W2 §21.7: opt out of transitive .scrml import closure pre-pass.
      gather = false;
    } else if (arg === "--port" || arg === "-p") {
      port = parseInt(args[++i], 10);
      if (isNaN(port)) {
        console.error(`Invalid port: ${args[i]}`);
        process.exit(1);
      }
    } else if (arg === "--host" || arg.startsWith("--host=")) {
      const parsed = parseHostFlag(args, i, isDevPositional);
      if (parsed.error) {
        console.error(parsed.error);
        process.exit(1);
      }
      host = parsed.host;
      i = parsed.next;
    } else if (arg === "--idle-timeout") {
      idleTimeout = parseInt(args[++i], 10);
      if (isNaN(idleTimeout) || idleTimeout < 0) {
        console.error(`Invalid idle-timeout (expected non-negative seconds): ${args[i]}`);
        process.exit(1);
      }
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else if (arg.endsWith(".scrml")) {
      inputFiles.push(resolve(arg));
    } else {
      // Directory?
      try {
        const stat = statSync(arg);
        if (stat.isDirectory()) {
          const dirFiles = scanDirectory(arg);
          inputFiles.push(...dirFiles);
          continue;
        }
      } catch { /* not a directory */ }
      console.error(`Unknown argument: ${arg}`);
      process.exit(1);
    }
  }

  return { inputFiles, outputDir, verbose, convertLegacyCss, embedRuntime, port, host, idleTimeout, gather, validateEmit, moduleFormat };
}

/**
 * Whether a token after a bare `--host` is a `scrml dev` positional input (a
 * `.scrml` file or an existing path) rather than an address — so
 * `scrml dev --host src/` means "every interface, serve src/".
 *
 * @param {string} token
 * @returns {boolean}
 */
function isDevPositional(token) {
  if (token.endsWith(".scrml")) return true;
  try { statSync(token); return true; } catch { return false; }
}

// ---------------------------------------------------------------------------
// Server-route and WebSocket handler registry
//
// registeredRoutes: flat array of { path, method, handler, isWebSocket? } from all
// *.server.js files in the output directory after each compilation pass.
//
// registeredWsHandlers: merged { open, message, close } from all _scrml_ws_handlers
// exports. Used as the Bun.serve() websocket: option.
//
// Both are cleared and rebuilt on every recompile so that watch-mode changes are
// picked up without restarting the dev server.
// ---------------------------------------------------------------------------

/** @type {Array<{ path: string, method: string, handler: Function, isWebSocket?: boolean }>} */
let registeredRoutes = [];


/** @type {{ open: Function, message: Function, close: Function } | null} */
let registeredWsHandlers = null;

// §40.3/§40.8 — THE `handle()` onion, exported by the one compiled module that
// declares it (`_scrml_mw_pipeline`), rebuilt on every recompile alongside the
// routes.
//
// `handle()` is a literal onion: SPEC §40.3.4 says it "applies to all HTTP
// requests handled by the compiled server — including statically-served assets".
// `scrml dev` is the dispatcher the adopter actually hits while developing, so
// it mounts the same onion the built server does — otherwise a custom-path
// interception would work under `scrml build` and 404 under `scrml dev`.
//
// EXACTLY ONE runs per request. The onion is application-scope (§40.8 makes the
// <program> middleware attributes app-scope and declares the top-level <program>
// once per application, in the entry file), so composing several by module load
// order — which is filename-sorted — would let a RENAME decide which handle()
// wins a contested path, and would run every module's PRE on every other
// module's page. More than one candidate is E-MW-007, surfaced through the same
// compile-failure channel `scrml build` fails on (dev/prod parity).
/** @type {Array<(downstream: Function) => Function>} */
let registeredOnions = [];

// §52.13 — served documents whose scope is `auth="required"`, mapping the
// SERVE_DIR-relative .html path (LOWERCASED — see build.js for the case-insensitive
// rationale) to its module's auth guard. Gated in the dev static-serving path so
// `scrml dev` matches the production `_server.js`
// (g-auth-required-does-not-protect-the-served-html-document).
/** @type {Map<string, (req: Request) => (Response | null)>} */
let registeredProtectedDocs = new Map();

// §52.8 / §39.2.3 — request-time COMPOSE handlers (`_scrml_route___ssr`: the SSR seed
// and the `<meta name="csrf-token">` fill), keyed like `registeredProtectedDocs` by
// the SERVE_DIR-relative .html they compose (lowercased). The compose route serves a
// DOCUMENT, so dev does NOT dispatch it by request path: it is used only when the
// static loop has resolved a request to that exact .html on disk. Path dispatch made
// it a second document decider — a `.server.js` that outlived its `.html` (dev never
// cleans its output dir) kept a compose route at `/` and 302'd a request resolution
// would have served from a DIFFERENT, public document (S441 review round 3).
/** @type {Map<string, (req: Request) => Promise<Response>>} */
let registeredComposeDocs = new Map();

// §14.8.10 (S456; s457 for dev) — the undeclared-tenant-table refusal gate over every
// loaded module's `_scrml_tenant_startup_check`, or null when no module opens a
// database. The SAME gate text `scrml build`'s `_server.js` runs
// (codegen/tenant-startup-check.ts `createTenantGate`): the ruling ("b, startup check
// lands with it") makes the check part of the tenant floor, not of one command, and an
// undeclared tenant table fails open — its rows would reach every request unscoped —
// under `scrml dev` exactly as under a built server.
/** @type {import("../codegen/tenant-startup-check.ts").TenantGate | null} */
let registeredTenantGate = null;

/**
 * Test/introspection accessor for the currently mounted §40.3 onion. Still an
 * ARRAY (of length 0 or 1) so a caller can ask "is one mounted?" without a
 * null check; the one-per-server invariant is enforced in `loadServerRoutes`.
 */
export function getRegisteredOnions() {
  return registeredOnions;
}

/**
 * Test/introspection accessor for the currently registered routes. Returns the
 * LIVE array `loadServerRoutes` populates and the fetch handler dispatches over.
 */
export function getRegisteredRoutes() {
  return registeredRoutes;
}

/** Test/introspection accessor for the undeclared-tenant-table gate (null when none). */
export function getRegisteredTenantGate() {
  return registeredTenantGate;
}

/**
 * §14.8.10 — answer a request the way `_server.js` does while the undeclared-tenant-table
 * gate refuses: `/_scrml/health` re-checks at once and answers 200 / 503 naming only a
 * COUNT (the route is public); every other request answers a plain 503 while any finding
 * stands (an ordinary request re-checks in the background under the gate's backoff).
 * Returns null when the request may be served. Each finding is printed once to the log
 * as `E-DEPLOY-DB-TENANT-UNDECLARED` by the gate itself.
 *
 * Exported for the dev-server unit tests.
 *
 * @param {import("../codegen/tenant-startup-check.ts").TenantGate} gate
 * @param {string} pathname
 * @returns {Promise<Response|null>}
 */
export async function devTenantGateResponse(gate, pathname) {
  if (pathname === "/_scrml/health") {
    const undeclared = await gate.refusals(true);
    return new Response(JSON.stringify(undeclared === 0
      ? { status: "ok", uptime: process.uptime() }
      : { status: "unavailable", reason: `${tenantHealthReason(undeclared)} — see the server log` }), {
      status: undeclared === 0 ? 200 : 503,
      headers: { "Content-Type": "application/json" },
    });
  }
  if ((await gate.refusals(false)) > 0) {
    return new Response(TENANT_REFUSED_STATUS_TEXT, { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  return null;
}

/**
 * §40.3 — run `downstream` (the remainder of the dev dispatch: route match →
 * static file → 404) through every mounted `handle()` onion. Returns
 * `downstream(req)` unchanged when the program defines no `handle()` and no
 * `<program>` middleware attribute, so a non-middleware dev session behaves
 * exactly as it did pre-§40.3.
 *
 * Exported for the dev-server unit tests.
 *
 * @param {Request} req
 * @param {(request: Request) => Promise<Response>} downstream
 * @returns {Promise<Response>}
 */
export function runThroughOnions(req, downstream) {
  if (registeredOnions.length === 0) return downstream(req);
  // §40.8 — one application, one onion. `loadServerRoutes` never mounts more
  // than one, so this is a single wrap, not a fold.
  return registeredOnions[0](downstream)(req);
}

// ---------------------------------------------------------------------------
// Compile-failure state (adopter-#517)
//
// When a recompile fails, `scrml dev` used to leave the last-good IN-MEMORY
// routes registered (never reloaded on failure) while a PARTIAL bundle was
// written to disk — so a route call ran either a partial handler (helper
// dropped → `X is not defined`) or a silently-stale last-good handler. Either
// way the adopter saw a MISLEADING runtime error instead of the real compile
// error. We now record the last compile's diagnostics and, while it is
// failing, short-circuit every non-infra request in the fetch handler to serve
// the REAL compile error at the request (issue #517 ask (b)). The last-good
// output on disk is never served while broken, so the partial write is inert.
//
// `null` means the last compile succeeded (normal serving). A non-null value
// carries the fatal errors (and warnings) to render at the request.
/** @type {{ errors: object[], warnings: object[] } | null} */
let compileFailure = null;

/**
 * Record the outcome of a compilation pass. `errors` non-empty ⇒ the build is
 * failing and the fetch handler serves the compile error at every request;
 * empty ⇒ clear the failure state and resume normal serving.
 *
 * Exported so the unit tests can drive the fetch handler through both states
 * without starting a real compile.
 *
 * @param {{ errors?: object[], warnings?: object[] }} result
 */
export function noteCompileResult(result) {
  const errors = (result && result.errors) || [];
  compileFailure = errors.length > 0
    ? { errors, warnings: (result && result.warnings) || [] }
    : null;
}

/** Test/introspection accessor for the current compile-failure state. */
export function getCompileFailure() {
  return compileFailure;
}

/**
 * Scan `outputDir` for `*.server.js` files, dynamically import each, and
 * collect every export that looks like a route object or WebSocket handlers.
 *
 * Route object shape (as emitted by emit-server.ts):
 *   export const _scrml_route_foo = { path, method, handler }
 *   export const _scrml_route_ws_<name> = { path, method: "GET", isWebSocket: true, handler }
 *
 * WebSocket handlers shape (as emitted by emit-channel.ts):
 *   export const _scrml_ws_handlers = { open(ws), message(ws, raw), close(ws, code, reason) }
 *
 * §40.3 handle() onion shape (as emitted by emit-server.ts):
 *   export const _scrml_mw_pipeline = _scrml_mw_wrap   // wrap(downstream) -> handler
 *
 * FRESHNESS (issue #724): Bun caches ES modules by resolved path and never
 * re-evaluates a recompiled `*.server.js` in the same process — a `?t=` query on a
 * `file://` URL is ignored, and copying the bundle to a fresh path relocates the
 * `import.meta.dir`-anchored session store. The dev server therefore loads routes
 * in a CHILD process (`runDevChildServer`) that is respawned on every recompile;
 * this function runs ONCE per process, so a plain import is always fresh here.
 *
 * Exported so the unit tests can mount a REAL compiled module's exports without
 * starting a dev server (same reason as `noteCompileResult`).
 *
 * @param {string} outputDir
 * @returns {Promise<void>}
 */
export async function loadServerRoutes(outputDir, serverModules = null) {
  registeredRoutes = [];
  registeredWsHandlers = null;
  registeredOnions = [];
  registeredProtectedDocs = new Map();
  registeredComposeDocs = new Map();
  registeredTenantGate = null;
  /** @type {import("../codegen/tenant-startup-check.ts").TenantStartupCheck[]} */
  const tenantChecks = [];

  // F-COMPILE-001 Option A: outputDir may be a tree when sources have nested
  // subdirectories. Walk recursively for *.server.js entries.
  let serverFiles = findOutputFiles(outputDir, ".server.js");
  // S445 review F3 — mount ONLY the modules the current compile wrote. An output
  // dir accumulates `.server.js` files from earlier compiles (a different input
  // set, a renamed source, an older compiler); importing one ran its module init —
  // under an older compiler, a CWD-relative `new SQL("sqlite:…")` that CREATED an
  // empty database where the next compile's schema read looked (flogence S49/S51).
  // Leftovers are reported and left on disk, never imported. `serverModules` null
  // (a caller that does not know the compile's output — unit tests) keeps loading all.
  if (Array.isArray(serverModules)) {
    const current = new Set(serverModules.map((p) => p.replace(/\\/g, "/")));
    const stale = serverFiles.filter(({ relPath }) => !current.has(relPath.replace(/\\/g, "/")));
    if (stale.length > 0) {
      console.error(
        `[dev] Not loading ${stale.length} .server.js file${stale.length === 1 ? "" : "s"} this compile did not ` +
        `produce (left by an earlier compile): ${stale.map((s) => s.relPath).join(", ")}`,
      );
    }
    serverFiles = serverFiles.filter(({ relPath }) => current.has(relPath.replace(/\\/g, "/")));
  }
  if (serverFiles.length === 0) return;

  const allWsHandlers = [];
  // §40.3/§40.8 — every module that hosts a request onion, with the `.scrml`
  // source that DECLARES it (emit-server stamps `_scrml_mw_declared_in`). One is
  // mounted; more than one is E-MW-007, reported against every competing source.
  const onionCandidates = [];

  for (const { absPath, relPath } of serverFiles) {
    // First (and only) import of this path in this process — always fresh.
    let mod;
    try {
      mod = await import(`file://${absPath}`);
    } catch (err) {
      console.error(`[dev] Failed to import ${relPath}: ${err.message}`);
      // S445 review F7 — the module's routes are not mounted, so a request to one
      // used to fall through to a bare 404. Mount each route path the module
      // DECLARES as a 500 that carries the import error (e.g. the missing
      // database's path), so the browser sees why, not "not found".
      registeredRoutes.push(...failedModuleRoutes(absPath, relPath, err));
      continue;
    }

    for (const exportName of Object.keys(mod)) {
      const value = mod[exportName];

      // §40.3 — the handle() onion mount point. A FUNCTION, so it would fall
      // through the object-shape guard below and never be seen; collect it first.
      if (exportName === "_scrml_mw_pipeline" && typeof value === "function") {
        onionCandidates.push({
          filename: relPath,
          middlewareNames: [exportName],
          middlewareDeclaredIn: typeof mod._scrml_mw_declared_in === "string"
            ? mod._scrml_mw_declared_in
            : null,
          pipeline: value,
        });
        continue;
      }

      if (!value || typeof value !== "object") continue;

      // §14.8.10 — the module's undeclared-tenant-table check `{ undeclared }`, NOT a
      // route. Every one runs in the gate built after the loop.
      if (exportName === "_scrml_tenant_startup_check" && typeof value.undeclared === "function") {
        tenantChecks.push(value);
        continue;
      }

      // WebSocket handlers export — collect separately, NOT as a route.
      // _scrml_ws_handlers has shape { open, message, close }, not { path, method, handler }.
      if (exportName === "_scrml_ws_handlers") {
        allWsHandlers.push(value);
        continue;
      }

      // §52.13 — the served-document auth guard `{ guard }`. Register it against
      // this module's .html (derived from the filename, lowercased) so the dev
      // static path gates the document exactly like the production server.
      if (exportName === "_scrml_protected_document" && typeof value.guard === "function") {
        const htmlRel = relPath.replace(/\\/g, "/").replace(/\.server\.js$/, ".html").toLowerCase();
        registeredProtectedDocs.set(htmlRel, value.guard);
        continue;
      }

      // §52.8 / §39.2.3 — the document COMPOSE route. Registered against this
      // module's .html, NOT as a path route (see registeredComposeDocs).
      if (exportName === "_scrml_route___ssr" && typeof value.handler === "function") {
        const htmlRel = relPath.replace(/\\/g, "/").replace(/\.server\.js$/, ".html").toLowerCase();
        registeredComposeDocs.set(htmlRel, value.handler);
        continue;
      }

      // Regular route or WS upgrade route: { path, method, handler }
      if (
        typeof value.path === "string" &&
        typeof value.method === "string" &&
        typeof value.handler === "function"
      ) {
        registeredRoutes.push(value);
      }
    }
  }

  // §14.8.10 — start the undeclared-tenant-table gate (its first check runs now, as it
  // does when `_server.js` loads). The app process is respawned on every recompile, so
  // each compile is checked afresh.
  if (tenantChecks.length > 0) registeredTenantGate = createTenantGate(tenantChecks);

  // §40.3/§40.8 — mount THE application onion. `scrml build` fails on a second
  // one; dev surfaces the identical diagnostic through the compile-failure
  // channel (which serves the real error at every request) instead of silently
  // guessing — a dev/prod split here is exactly what the onion work set out to
  // remove.
  {
    const { onion, error } = selectRequestOnion(onionCandidates);
    if (error) {
      const diag = {
        stage: "BUILD",
        filePath: error.sources[0],
        code: error.code,
        message: error.message,
        severity: "error",
      };
      noteCompileResult({ errors: [diag], warnings: [] });
      console.error(`[dev] ${formatOnionConflict(error)}`);
    } else if (onion) {
      registeredOnions = [onion.pipeline];
    }
  }

  // Merge all _scrml_ws_handlers into a single object.
  // Each module already scopes to its own channels via ws.data.__ch.
  if (allWsHandlers.length === 1) {
    registeredWsHandlers = allWsHandlers[0];
  } else if (allWsHandlers.length > 1) {
    registeredWsHandlers = {
      open(ws) {
        for (const h of allWsHandlers) { if (h.open) h.open(ws); }
      },
      message(ws, raw) {
        for (const h of allWsHandlers) { if (h.message) h.message(ws, raw); }
      },
      close(ws, code, reason) {
        for (const h of allWsHandlers) { if (h.close) h.close(ws, code, reason); }
      },
    };
  }

  if (registeredRoutes.length > 0) {
    const wsRoutes = registeredRoutes.filter(r => r.isWebSocket);
    const httpRoutes = registeredRoutes.filter(r => !r.isWebSocket);
    console.log(`[dev] Registered ${httpRoutes.length} HTTP route(s)${wsRoutes.length > 0 ? ` + ${wsRoutes.length} WebSocket upgrade route(s)` : ""}:`);
    for (const r of registeredRoutes) {
      const label = r.isWebSocket ? "WS    " : r.method.padEnd(6);
      console.log(`[dev]   ${label} ${r.path}`);
    }
  }

  if (registeredWsHandlers) {
    console.log(`[dev] WebSocket channel handler registered (§38)`);
  }
}

/**
 * Turn an exception thrown OUT of `compileScrml` into one diagnostic in the
 * shape the fetch handler already renders (`formatDiagnostic` /
 * `buildCompileErrorResponse`): `{ stage, code, message, filePath, line, column }`.
 *
 * Two classes, framed differently for the adopter:
 *
 *  - a FILESYSTEM error on a source (`ENOENT` when an entry was deleted or
 *    renamed under the watcher, `EACCES`, `EISDIR`, …; recognisable by the
 *    Node system-error fields `syscall`/`errno`/`path`) — this is the
 *    adopter's tree, not a compiler bug: keep the OS `code` (`ENOENT`) as the
 *    diagnostic code, name the path, and say how to recover;
 *  - ANYTHING ELSE (a TypeError deep in a stage, an escaped CGError, …) — a
 *    COMPILER DEFECT: the compiler is supposed to RETURN diagnostics, never
 *    throw, so say so plainly (the `validate-emit.ts` "This is a compiler
 *    defect … please report it" framing) and carry the top of the stack so
 *    the report is actionable. The code is deliberately un-prefixed
 *    (`INTERNAL-COMPILER-ERROR`, not `E-…`) so it cannot be mistaken for a
 *    §34-registered diagnostic; an escaped error that already carries a
 *    string `code` keeps it.
 *
 * Exported so the gated unit tier can pin the mapping without a live compile.
 *
 * @param {unknown} err  whatever `compileScrml` threw
 * @returns {{ stage: string, code: string, message: string, filePath: string, line?: number, column?: number }}
 */
export function compileThrowDiagnostic(err) {
  const e = (err && typeof err === "object") ? /** @type {any} */ (err) : { message: String(err) };
  const rawMessage = typeof e.message === "string" && e.message ? e.message : String(err);
  const isFsError = typeof e.code === "string"
    && (typeof e.syscall === "string" || typeof e.errno === "number" || typeof e.path === "string");

  if (isFsError) {
    const path = typeof e.path === "string" ? e.path : "";
    return {
      stage: "DEV",
      code: e.code,
      message:
        `${rawMessage}\n` +
        `  A source file could not be read while scrml dev was watching it (deleted, renamed, or unreadable). ` +
        `Restore it — or restart scrml dev with the new path — and this page reloads automatically. ` +
        `scrml dev is not serving a partial/stale bundle.`,
      filePath: path,
      line: undefined,
      column: undefined,
    };
  }

  const stackLines = typeof e.stack === "string" ? e.stack.split("\n") : [];
  // Drop the leading "Name: message" line (already in the message) and keep
  // the top frames — enough to locate the throw, not the whole event loop.
  const frames = stackLines.filter((l) => /^\s+at\s/.test(l)).slice(0, 8);
  const name = typeof e.name === "string" && e.name ? e.name : "Error";
  return {
    stage: "DEV",
    code: typeof e.code === "string" && e.code ? e.code : "INTERNAL-COMPILER-ERROR",
    message:
      `${name}: ${rawMessage}\n` +
      `  This is a compiler defect (the compiler threw instead of reporting a diagnostic). Please report it. ` +
      `scrml dev is not serving a partial/stale bundle.` +
      (frames.length ? `\n${frames.join("\n")}` : ""),
    filePath: e.filePath || e.file || e.span?.file || "",
    line: e.line ?? e.span?.line,
    column: e.column ?? e.col ?? e.span?.col,
  };
}

/**
 * Stat snapshot of one source. `null` means absent/unreadable — a real
 * state (the deleted half of delete→restore), not an error.
 *
 * `ctimeMs` is in the tuple deliberately (S346 review F1). {mtimeMs,size,ino}
 * alone is EVASIBLE: an in-place same-length write followed by
 * `utimesSync(f, atime, mtime)` restores mtime EXACTLY (measured:
 * 1786895065901.5632 both sides, same size, same inode) and the edit is then
 * served STALE at 200 — the silent class #518 closed, reintroduced. POSIX
 * exposes no API to set ctime, and any content or metadata write moves it
 * (the same probe: ctime 1786895065901.5632 -> 1786895065942.566), so adding
 * it closes the evasion by construction rather than by enumerating writers.
 *
 * @param {string} file absolute path
 * @returns {{ mtimeMs: number, ctimeMs: number, size: number, ino: number } | null}
 */
function snapshotOf(file) {
  try {
    const st = statSync(file);
    return { mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, size: st.size, ino: Number(st.ino) || 0 };
  } catch {
    return null;
  }
}

/**
 * Do two stat snapshots describe different file states? Present<->absent counts
 * (delete AND restore both recompile); so does a new inode with identical
 * mtime/size (atomic save).
 *
 * @param {ReturnType<typeof snapshotOf>} prev
 * @param {ReturnType<typeof snapshotOf>} cur
 * @returns {boolean}
 */
function snapshotsDiffer(prev, cur) {
  if (prev === null || cur === null) return prev !== cur;
  return prev.mtimeMs !== cur.mtimeMs || prev.ctimeMs !== cur.ctimeMs
    || prev.size !== cur.size || prev.ino !== cur.ino;
}

/**
 * The baseline of a watched file whose state before the compile is not known.
 * NaN equals nothing, so the next sweep reports the file changed (once: the
 * sweep then records the real snapshot).
 */
const UNPROVEN_SNAPSHOT = Object.freeze({ mtimeMs: NaN, ctimeMs: NaN, size: NaN, ino: NaN });

/** A quoted relative path: every import form of a `.scrml` or `.js` source has one. */
const RELATIVE_SPECIFIER_RE = /(["'])(\.\.?\/[^"'\r\n]+)\1/g;

/**
 * Snapshot the files a compile is ABOUT to read (issue #2333).
 *
 * The compile is what discovers imports and copied client helpers, so their
 * watch baselines used to be taken after it. An edit saved in between was then
 * part of the baseline but not of the bundle, and no later sweep saw a change.
 * This walks the same files first, taking each snapshot BEFORE reading the file:
 * any later edit differs from the baseline, whatever the clock or the file's
 * mtime says. (Comparing a file's timestamps with the compile's start time would
 * depend on timestamp granularity, on the file server's clock, and on tools that
 * keep an old mtime.)
 *
 * The walk follows every quoted relative path, which is a superset of the real
 * imports: an extra entry costs one stat and is not watched. An import that
 * resolves to nothing yet is recorded as absent under every name the resolver
 * tries, so creating it under any of them is a change. A file the compile
 * reports that is NOT here gets `UNPROVEN_SNAPSHOT`, i.e. one extra compile,
 * never a missed edit.
 *
 * @param {string[]} inputFiles
 * @returns {Map<string, ReturnType<typeof snapshotOf>>} keyed like the watch set
 */
export function snapshotCompileInputs(inputFiles) {
  const baseline = new Map();
  const queue = [...(inputFiles || [])];
  const requested = new Set(); // directory + specifier, each resolved once
  for (let i = 0; i < queue.length; i++) {
    let file = queue[i];
    if (!/\.(?:scrml|js|mjs)$/.test(file)) continue;
    if (!file.endsWith(".scrml")) {
      // The compile reports a copied helper by its real path (api.js
      // createClientHelperRelocator); use the same key.
      try { file = realpathSync.native(file); } catch { /* absent: keep the name */ }
    }
    const key = toPosixSpecifier(file);
    if (baseline.has(key)) continue;
    baseline.set(key, snapshotOf(file));
    let source;
    try { source = readFileSync(file, "utf8"); } catch { continue; }
    for (const m of source.matchAll(RELATIVE_SPECIFIER_RE)) {
      const request = dirname(file) + "\0" + m[2];
      if (requested.has(request)) continue;
      requested.add(request);
      const target = resolveModulePathNative(m[2], file);
      queue.push(target);
      // Nothing exists: add the extension-less fallbacks resolveModulePathNative tried.
      if (!/\.(?:scrml|js)$/.test(target) && !existsSync(target)) {
        queue.push(target + ".scrml", join(target, "index.scrml"));
      }
    }
  }
  return baseline;
}

/**
 * Run a single compilation pass.
 *
 * Contract (S346, g-dev-compile-throw-fail-open): `runOnce` NEVER throws. A
 * throw out of `compileScrml` is a compile FAILURE like any other — it is
 * routed through the SAME `noteCompileResult` / `compileFailure` path #518
 * built for the returns-diagnostics case, so the fetch handler serves the
 * real error at the request. Before this, the throw unwound past
 * `noteCompileResult` into the async debounce callback in `scheduleRecompile`
 * (an unhandled promise rejection that Bun merely logs while cli.js's
 * top-level `await runDev()` is pending), `compileFailure` stayed `null`, and
 * dev kept serving the last-good/partial bundle at HTTP 200 for a tree that no
 * longer compiled — fail-OPEN, the exact class #518 closed, one path over.
 *
 * @param {object} opts
 * @param {object} [gatheredOut]  receives `files`, `helpers` and the pre-compile `baseline`
 * @returns {{ success: boolean, outputDir: string }}
 */
function runOnce(opts, gatheredOut) {
  const { inputFiles, outputDir, verbose, convertLegacyCss, embedRuntime, gather, validateEmit, moduleFormat } = opts;

  // ESM chunks arc — operational heads-up when --module-format=esm is selected
  // (esm now runs in a browser as of Unit 3, but is experimental/opt-in; classic
  // is the only conformance-tested path). Empty for classic. NOT a §34 diagnostic.
  for (const line of moduleFormatNotices(moduleFormat, embedRuntime)) {
    console.error(line);
  }

  // Must precede the compile's first read — see snapshotCompileInputs.
  if (gatheredOut) gatheredOut.baseline = snapshotCompileInputs(inputFiles);

  let result;
  try {
    result = compileScrml({
      inputFiles,
      outputDir,
      verbose,
      convertLegacyCss,
      embedRuntime,
      gather,
      write: true,
      log: console.log,
      // S474 (ruling 2 as amended) — the dev server is a DEV build: a failed query's driver
      // text stays in the error value the client receives (`scrml build` blanks it).
      devBuild: true,
      // S142 — `--validate-emit` / `--no-validate-emit`. undefined = compileScrml default.
      validateEmit,
      // ESM chunks arc (Unit 1) — `--module-format=classic|esm`. Default
      // `classic` keeps the shared runtime byte-identical to pre-arc output.
      moduleFormat,
      // SPEC §2.2.1 (S457 "1a") — a recompile that reports any Error writes
      // nothing (compileScrml decides it before the first byte; see
      // ./refusal-gate.js), so the out dir keeps the last good build. The fetch
      // handler serves the compile error at every request while the build is
      // failing (`noteCompileResult` below), so that build is never served as
      // current; the next green pass replaces it.
    });
  } catch (err) {
    // Fail CLOSED: a throw is a failed compile. Record it exactly like a
    // returned fatal diagnostic so the fetch handler serves THIS error (not a
    // stale bundle) until the next green pass clears it.
    const diag = compileThrowDiagnostic(err);
    noteCompileResult({ errors: [diag], warnings: [] });
    console.error(`[dev] Compile threw — treating it as a compile failure (the error is served at every request; no stale bundle):`);
    const loc = diag.line ? `:${diag.line}${diag.column ? `:${diag.column}` : ""}` : "";
    console.error(`  [${diag.stage}] ${diag.filePath}${loc} ${diag.code}: ${stripRedundantCode(diag.code, diag.message)}`);
    // Mirror compileScrml's own default (api.js: dist/ next to the first
    // input) so the caller's serve-dir resolution is unchanged on this path.
    const fallbackOut = outputDir || (inputFiles.length > 0 ? join(dirname(inputFiles[0]), "dist") : "");
    return { success: false, outputDir: fallbackOut };
  }

  // W2 B5: surface the gathered .scrml file set so the watcher can extend
  // dirsToWatch to include any sibling-directory imports.
  if (gatheredOut && Array.isArray(result.gatheredFiles)) {
    gatheredOut.files = result.gatheredFiles;
  }
  // S440 item 16 — the client helper modules the compile copied into dist:
  // watched like sources, so editing one re-runs the compile (and re-copies it)
  // instead of leaving dev serving the stale copy.
  if (gatheredOut && Array.isArray(result.clientHelperSources)) {
    gatheredOut.helpers = result.clientHelperSources;
  }


  // Ghost-pattern lint diagnostics (W-LINT-NNN) — non-fatal, adopter-facing.
  // Surfaces JSX/Vue/Svelte syntax early so it does not silently compile to
  // broken output and leave a dead UI in the browser.
  const lintDiags = result.lintDiagnostics || [];
  if (lintDiags.length > 0) {
    console.error(`[dev] ${lintDiags.length} ghost-pattern lint${lintDiags.length !== 1 ? "s" : ""}:`);
    for (const d of lintDiags) {
      const rel = d.filePath || d.file || "";
      console.error(`  [${d.code}] ${rel}:${d.line}:${d.column} ${stripRedundantCode(d.code, d.message)}`);
    }
  }

  // Non-fatal warnings
  if (result.warnings && result.warnings.length > 0) {
    console.error(`[dev] ${result.warnings.length} warning${result.warnings.length !== 1 ? "s" : ""}:`);
    for (const w of result.warnings) {
      // Bug 3 fix (S107) — mirror the error-path fallback so BS-stage warnings
      // (W-PROGRAM-* etc.) surface path:line:col now that api.js stamps span.
      const rel = w.filePath || w.span?.file || w.file || "";
      const line = w.line ?? w.span?.line;
      const col = w.column ?? w.col ?? w.span?.col;
      const loc = line ? `:${line}${col ? `:${col}` : ""}` : "";
      console.error(`  ${w.code ? "[" + w.code + "] " : ""}${rel}${loc} ${stripRedundantCode(w.code, w.message)?.slice(0, 120)}`);
    }
  }

  // adopter-#517 — record this pass's outcome so the fetch handler serves the
  // real compile error at the request while the build is failing (and resumes
  // normal serving on success). Set BEFORE the early return below so both the
  // initial compile and every recompile update it.
  noteCompileResult(result);

  if (result.errors.length > 0) {
    console.error(`[dev] Compilation errors: ${result.errors.length}`);
    for (const e of result.errors) {
      // Bug 3 fix (S107) — mirror the [W-LINT-*] formatter shape so adopters
      // with many .scrml files can localize the failing source. CGError-shape
      // diagnostics carry `span.line` / `span.col`; api.js's collectErrors
      // stamps `filePath` (and `span.file`) on per-file stage outputs (BS / TAB)
      // so this formatter can read them. Falls through both shapes — direct
      // `e.line` (used by some later stages) and `e.span.line` (used by BS).
      // #519 — also read the flat `file` field: the emit gate (E-CODEGEN-INVALID-LOGIC)
      // stamps the SOURCE file on `.file` (no `.filePath`, no `.span`), so without this
      // the gate error renders with NO path here — the opposite of #519's intent.
      const rel = e.filePath || e.file || e.span?.file || "";
      const line = e.line ?? e.span?.line;
      const col = e.column ?? e.col ?? e.span?.col;
      const loc = line ? `:${line}${col ? `:${col}` : ""}` : "";
      console.error(`  [${e.stage}] ${rel}${loc} ${e.code}: ${stripRedundantCode(e.code, e.message)?.slice(0, 120)}`);
    }
    return { success: false, outputDir: result.outputDir };
  }

  // S445 review F3 — the `.server.js` modules THIS compile wrote. The app child
  // mounts exactly these (see `loadServerRoutes`); a leftover from an earlier
  // compile under the same output dir is never imported.
  lastCompileServerModules = Array.isArray(result.serverModules) ? result.serverModules : null;
  return { success: true, outputDir: result.outputDir };
}

/**
 * S445 review F7 — stand-in routes for a `.server.js` that failed to import: every
 * `{ path: "…", method: "…" }` route object the module declares answers 500 with
 * the import error, instead of the bare 404 an unmounted route falls through to.
 * Read from the module's TEXT (it cannot be evaluated). Exported for tests.
 *
 * @param {string} absPath
 * @param {string} relPath
 * @param {unknown} err
 * @returns {Array<{ path: string, method: string, handler: Function }>}
 */
export function failedModuleRoutes(absPath, relPath, err) {
  let text = "";
  try { text = readFileSync(absPath, "utf8"); } catch { return []; }
  const message = `scrml dev: ${relPath} failed to load, so this server function is unavailable — ` +
    `${err && err.message ? err.message : String(err)}`;
  const routes = [];
  const re = /export\s+const\s+(?:_scrml_route_\w+|__ri_route_\w+)\s*=\s*\{\s*path:\s*("(?:[^"\\]|\\.)*")\s*,\s*method:\s*("[A-Z]+")/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    let path, method;
    try { path = JSON.parse(m[1]); method = JSON.parse(m[2]); } catch { continue; }
    routes.push({
      path,
      method,
      handler: () => new Response(JSON.stringify({ error: message }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }),
    });
  }
  return routes;
}

/**
 * S445 review F3 — dist-relative POSIX paths of the `.server.js` modules the last
 * successful compile wrote, handed to every app child. `null` = unknown (load all).
 * @type {string[] | null}
 */
let lastCompileServerModules = null;

// ---------------------------------------------------------------------------
// Hot reload — SSE client registry
// ---------------------------------------------------------------------------

/** @type {Set<ReadableStreamDefaultController>} */
export const sseClients = new Set();

/**
 * Create an SSE Response for a new client connection.
 * @returns {Response}
 */
export function createSseResponse() {
  let controller;
  const stream = new ReadableStream({
    start(c) {
      controller = c;
      sseClients.add(controller);
      controller.enqueue(new TextEncoder().encode(": connected\n\n"));
    },
    cancel() {
      sseClients.delete(controller);
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "Connection": "keep-alive",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

// adopter-#82 FIX 1 — `scrml dev` content-hashes ONLY the shared runtime
// (`scrml-runtime.<hash>.js`) and, opt-in, per-route chunks
// (`<seg>/<role>.<tier>.<hash>.js`, tier ∈ initial|tier1|tier2|tierN<n>); it
// never hashes page bundles/CSS. So the dev immutable predicate matches EXACTLY
// those two known forms — no generic `.<hash>.(js|css)` shape guess, which would
// wrongly freeze a dotted-but-unhashed asset like `app.settings.js` (the exact
// silent-stale-asset failure #82 exists to kill).
const _SCRML_DEV_RUNTIME_RE = /(?:^|[\\/])scrml-runtime\.[0-9a-z]{8}\.js$/;
const _SCRML_DEV_CHUNK_RE = /\.(?:initial|tier1|tier2|tierN\d+)\.[0-9a-z]{8}\.js$/;

/**
 * adopter-#82 — cache-header policy for `scrml dev` static responses.
 *
 * The shared runtime + per-route chunks are content-addressed → `immutable`.
 * Every OTHER static asset revalidates via a WEAK validator (ETag = size+mtime,
 * `Last-Modified`) so a conditional request can 304. The HTML entry is handled
 * separately (always `no-cache`). Fixes the #82 report that `scrml dev` sent NO
 * cache headers at all.
 * @param {string} path
 * @param {import("fs").Stats} st
 * @returns {Record<string,string>}
 */
export function devCacheHeaders(path, st) {
  if (_SCRML_DEV_RUNTIME_RE.test(path) || _SCRML_DEV_CHUNK_RE.test(path)) {
    return { "Cache-Control": "public, max-age=31536000, immutable" };
  }
  const etag = 'W/"' + st.size.toString(16) + "-" + Math.floor(st.mtimeMs).toString(16) + '"';
  return {
    "Cache-Control": "no-cache",
    "ETag": etag,
    "Last-Modified": new Date(st.mtimeMs).toUTCString(),
  };
}

/**
 * Send a "reload" SSE event to all connected clients.
 */
export function broadcastReload() {
  const msg = new TextEncoder().encode("event: reload\ndata: {}\n\n");
  for (const controller of sseClients) {
    try {
      controller.enqueue(msg);
    } catch {
      sseClients.delete(controller);
    }
  }
}

/**
 * The URL the hot-reload client is served from. Inside `/_scrml/`, the namespace
 * the dev server already owns (`/_scrml/live-reload`, `/_scrml/log`,
 * `/_scrml/fn/*`), so it cannot collide with an author route.
 */
export const HOT_RELOAD_SRC = "/_scrml/hot-reload.js";

/**
 * The one line the app CHILD process prints to stdout once its server is bound,
 * carrying the ephemeral port it landed on. The parent proxy waits for exactly
 * this line (readiness + port in a single signal); every other child stdout line
 * is forwarded to the parent's terminal verbatim.
 */
export const CHILD_READY_PREFIX = "__SCRML_DEV_CHILD_READY__ ";

// Unique-suffix counter for the per-spawn child config file (avoids a same-ms
// collision between two child spawns in one parent process).
let childCfgSeq = 0;

// Every app child this parent has spawned and that has not yet exited — the one
// STARTING (spawned, not yet ready, so not yet `appChild`), the LIVE one, and an
// old one inside its kill-grace window. The parent's exit/signal reaper kills all
// of them; killing only the current `appChild` orphaned a respawn that was still
// starting when the parent was stopped (s447-dev-child-leak — ~3 orphans per
// commands-suite run, S445 measured 81 ≈ 3 GB).
const spawnedAppChildren = new Set();

/** Kill every app child this parent spawned that is still running. */
function killAllAppChildren() {
  for (const proc of spawnedAppChildren) {
    try { proc.kill(); } catch { /* already gone */ }
  }
}

/**
 * The hot-reload client itself. Served AS A FILE at `HOT_RELOAD_SRC`, not
 * inlined into the page.
 *
 * It used to be an inline `<script>`. Once the §40.3 `handle()` onion was
 * mounted around top-level `scrml dev` dispatch, a `<program headers="strict">`
 * app's own `handle()` began setting `Content-Security-Policy: default-src
 * 'self'` (§39.2.5) on dev's HTML responses too — and a browser refuses an
 * inline script under that policy with no nonce or hash. Hot reload was dead for
 * every strict-headers app in dev: exactly the "compiler-emitted content refused
 * by the compiler-pinned CSP" defect this arc set out to remove.
 *
 * A same-origin `<script src>` satisfies `default-src 'self'` with no nonce, no
 * hash, and no CSP widening — the same resolution §38's transition keyframes
 * took (inline `<style>` injection → an emitted stylesheet).
 */
const HOT_RELOAD_JS = `// scrml dev — hot reload client (served at ${HOT_RELOAD_SRC}).
(function () {
  var RELOAD_URL = "/_scrml/live-reload";
  var RETRY_MS = 2000;
  var es = new EventSource(RELOAD_URL);

  es.addEventListener("reload", function () {
    location.reload();
  });

  // The dev server restarts on a port change and drops the stream; reconnect so
  // the page is not stranded without hot reload.
  es.onerror = function () {
    es.close();
    setTimeout(function () {
      es = new EventSource(RELOAD_URL);
    }, RETRY_MS);
  };
})();
`;

const HOT_RELOAD_SCRIPT = `<script src="${HOT_RELOAD_SRC}"></script>`;

/**
 * The `Response` for `HOT_RELOAD_SRC`. Served BEFORE the compile-failure
 * short-circuit and before the `handle()` onion — it is the dev server, not the
 * compiled one, and the compile-error overlay carries the same tag so the page
 * auto-refreshes the moment the compile succeeds again.
 * @returns {Response}
 */
export function createHotReloadScriptResponse() {
  return new Response(HOT_RELOAD_JS, {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "no-cache",
    },
  });
}

/**
 * Inject the hot-reload `<script src>` tag into HTML before </body> or at end.
 * @param {string} html
 * @returns {string}
 */
export function injectHotReloadScript(html) {
  const idx = html.lastIndexOf("</body>");
  if (idx !== -1) return html.slice(0, idx) + HOT_RELOAD_SCRIPT + html.slice(idx);
  return html + HOT_RELOAD_SCRIPT;
}

/**
 * Format one compile diagnostic the way the terminal formatter does
 * (dev.js runOnce): `[STAGE] file:line:col CODE: message`. Reads the two
 * diagnostic shapes api.js emits — a flat `{filePath,line,column}` and a
 * BS-stage `{span:{file,line,col}}`.
 *
 * @param {object} e
 * @returns {{ stage: string, code: string, message: string, file: string, line: number|undefined, column: number|undefined, text: string }}
 */
function formatDiagnostic(e) {
  const file = e.filePath || e.file || e.span?.file || "";
  const line = e.line ?? e.span?.line;
  const col = e.column ?? e.col ?? e.span?.col;
  const loc = line ? `:${line}${col ? `:${col}` : ""}` : "";
  const stage = e.stage || "CG";
  const code = e.code || "";
  const message = e.message || "";
  return {
    stage, code, message, file, line, column: col,
    text: `[${stage}] ${file}${loc} ${code}${code ? ":" : ""} ${message}`.replace(/\s+/g, " ").trim(),
  };
}

/**
 * adopter-#517 — build the response served at EVERY non-infra request while
 * the last compile is failing, so the adopter sees the REAL compile error at
 * the request instead of a misleading `X is not defined` from a partial or
 * stale bundle.
 *
 * Page navigations (Accept: text/html) get a self-contained HTML overlay that
 * lists the diagnostics and carries the hot-reload script, so it auto-refreshes
 * into the working app the moment the compile succeeds again. Everything else
 * (server-fn route calls, fetch/XHR) gets a JSON body carrying the structured
 * diagnostics. Both respond 500 — the project does not currently compile.
 *
 * @param {Request} req
 * @param {{ errors: object[], warnings: object[] }} failure
 * @returns {Response}
 */
export function buildCompileErrorResponse(req, failure) {
  const diags = (failure.errors || []).map(formatDiagnostic);
  const accept = (req.headers && req.headers.get && req.headers.get("accept")) || "";
  const wantsHtml = accept.includes("text/html");

  if (wantsHtml) {
    const rows = diags.map((d) => {
      const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const locBits = [d.file, d.line ? `:${d.line}` : "", d.column ? `:${d.column}` : ""].join("");
      return `<li><span class="code">${esc(d.code)}</span> <span class="loc">${esc(locBits)}</span><div class="msg">${esc(d.message)}</div></li>`;
    }).join("");
    const body = `<!doctype html><html><head><meta charset="utf-8"><title>scrml — compile failing</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 14px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; margin: 0; padding: 2rem; background: #1e1e1e; color: #eee; }
  h1 { font-size: 1rem; color: #ff6b6b; margin: 0 0 1rem; }
  p.hint { color: #aaa; margin: 0 0 1.5rem; }
  ul { list-style: none; padding: 0; margin: 0; }
  li { background: #2a2a2a; border-left: 3px solid #ff6b6b; padding: .75rem 1rem; margin: 0 0 .75rem; border-radius: 0 4px 4px 0; }
  .code { color: #ffb86c; font-weight: 600; }
  .loc { color: #8be9fd; }
  .msg { margin-top: .35rem; white-space: pre-wrap; }
</style></head><body>
<h1>scrml compile failed — ${diags.length} error${diags.length !== 1 ? "s" : ""}</h1>
<p class="hint">The last edit did not compile. This page is served in place of the app so a partial or stale bundle can't mask the real error. Fix the error below and the page reloads automatically.</p>
<ul>${rows}</ul>
</body></html>`;
    return new Response(injectHotReloadScript(body), {
      status: 500,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" },
    });
  }

  return new Response(
    JSON.stringify({
      error: "scrml compile failed",
      detail: "The last compile did not succeed; scrml dev is not serving a partial/stale bundle. See errors.",
      errors: diags.map((d) => ({ stage: d.stage, code: d.code, message: d.message, file: d.file, line: d.line, column: d.column })),
    }, null, 2),
    { status: 500, headers: { "Content-Type": "application/json", "Cache-Control": "no-cache" } },
  );
}

/**
 * Derive the bounded set of source files to watch for hot-reload.
 *
 * BUG-1 fix (scrml-dev-watcher-and-stale-entry-2026-06-01): the previous
 * implementation watched `dirname(inputFile)` recursively. When `scrml dev`
 * is run from a large parent directory, `fs.watch(dir, {recursive:true})`
 * registers an inotify watch for EVERY file in that tree — `node_modules`,
 * sibling repos, `.git`, `.claude/worktrees` — blowing
 * `fs.inotify.max_user_watches` and crashing the dev server with an
 * unhandled `ENOSPC` error.
 *
 * Instead we watch the bounded set of gathered `.scrml` source files
 * DIRECTLY (one `fs.watch` per real source). This is bounded by source count
 * and never touches `node_modules` or sibling directories. `fs.watch` has no
 * ignore-pattern support, so per-file watching is the robust way to exclude
 * non-source files — a recursive dir-watch cannot exclude subdirs.
 *
 * Documented limitation: a BRAND-NEW top-level `.scrml` file added to a
 * directory is not auto-detected until the next recompile/restart (the
 * recursive dir-watch that the old code used WAS the bug). The re-gather on
 * recompile (see scheduleRecompile) still extends the set when an existing
 * watched source adds a NEW import.
 *
 * @param {{ inputFiles: string[] }} opts
 * @param {string[]} gatheredFiles  Full transitive .scrml closure from compileScrml().gatheredFiles
 * @returns {string[]} de-duped absolute `.scrml` file paths
 */
export function deriveWatchFiles(opts, gatheredFiles) {
  // Cross-OS invariant: the watch set is POSIX-canonical (`/`). Callers pass
  // already-absolute paths (CLI-resolved inputs + scanDirectory-gathered files),
  // so we normalize separators rather than re-root via resolve() — resolve()
  // would inject the current drive on Windows (`/proj/x` → `C:\proj\x`), which
  // both mangles the path and defeats dedup against the un-rooted form.
  const set = new Set();
  for (const f of opts.inputFiles || []) {
    if (typeof f === "string" && f.endsWith(".scrml")) set.add(toPosixSpecifier(f));
  }
  for (const f of gatheredFiles || []) {
    if (typeof f === "string" && f.endsWith(".scrml")) set.add(toPosixSpecifier(f));
  }
  return [...set];
}

/**
 * Resolve the preferred root-`/` entry HTML candidate.
 *
 * BUG-2 fix (scrml-dev-watcher-and-stale-entry-2026-06-01): for root `/`,
 * static resolution looks for `index.html`; when the compiled entry is not
 * `index.html` (e.g. `scrml dev req.scrml` → `req.html`), resolution used to
 * fall through to "first .html file in dist root", which serves a STALE app
 * when `dist/` contains leftover output from a prior `scrml dev` of a
 * DIFFERENT source (`scrml dev` does not clean its output dir).
 *
 * When dev compiles a SINGLE input file, that file's `<basename>.html` is the
 * canonical index. We prefer it ahead of the "first .html" fallback. For
 * multi-input / directory dev mode (>=2 input files) there is no single
 * unambiguous entry, so we return absence and keep the existing fallback.
 *
 * @param {{ inputFiles: string[] }} opts
 * @param {string} serveDir
 * @returns {string} absolute path to `<entryBase>.html`, or "" when there is
 *                   no single unambiguous entry.
 */
export function resolveRootEntryCandidate(opts, serveDir) {
  const inputs = opts.inputFiles || [];
  if (inputs.length !== 1) return "";
  const entry = inputs[0];
  if (typeof entry !== "string" || !entry.endsWith(".scrml")) return "";
  const base = basename(entry, ".scrml");
  return join(serveDir, `${base}.html`);
}

/**
 * §52.13 — the ONE place `scrml dev` consults the protected-document registry.
 *
 * Every path that can return a document must run this; a serving path that does
 * not is fail-open by construction. Keeping it in a single function is what makes
 * "did this path gate?" answerable by grep instead of by reading each branch
 * (g-dev-root-path-fallback-serves-a-protected-document-unauthenticated: a second,
 * ungated root branch served an `auth="required"` document to `GET /`).
 *
 * Protection is decided HERE and only here, against a candidate the loop has already
 * resolved to a real file. An earlier revision also gated on the raw REQUEST path
 * before resolution; that made this a second decider, and it disagreed with the loop
 * three separate ways (answering for documents that no longer exist, overriding a
 * resolution that would have served a different public document, and ignoring
 * candidate priority). Deciding once, on the file actually about to be served, is the
 * same reasoning that deleted the ungated root branch.
 *
 * @param {Request} req
 * @param {string} rel   serve-dir-relative path of the RESOLVED file, e.g. "secure.html"
 * @returns {Response|null} the guard's redirect when the request is unauthenticated
 */
function gateProtectedDoc(req, rel) {
  if (registeredProtectedDocs.size === 0) return null;
  const guard = registeredProtectedDocs.get(rel.split(/[\\/]/).join("/").toLowerCase());
  if (!guard) return null;
  return guard(req) || null;
}

/**
 * The extra files `/` may resolve to, in preference order, as CANDIDATES for the
 * one gated static loop — never served directly.
 *
 * 1. the compiled single-input entry (`<entryBase>.html`) — BUG-2
 *    (scrml-dev-watcher-and-stale-entry-2026-06-01): `scrml dev` does not clean its
 *    output dir, so a leftover `test.html` can sit beside a fresh `req.html`, and a
 *    bare "first .html" scan would serve the STALE app.
 * 2. the first `.html` in the serve dir, sorted — multi-input dev mode, where there
 *    is no single unambiguous entry. Sorted so two machines pick the SAME file
 *    rather than whatever readdir order the filesystem returns
 *    (g-residual-order-bearing-readdir).
 *
 * @param {object} opts       dev options (entry-candidate resolution)
 * @param {string} serveDir
 * @returns {Generator<string>} absolute candidate paths, most-preferred first
 */
function* rootFallbackCandidates(opts, serveDir) {
  const entryCandidate = resolveRootEntryCandidate(opts, serveDir);
  // Yielded BEFORE the directory is read, so single-input dev — the case the
  // docstring below cites — never pays for the scan when the entry resolves.
  if (entryCandidate) yield entryCandidate;
  try {
    const htmlFile = readdirSync(serveDir).sort().find((e) => e.endsWith(".html"));
    if (htmlFile) yield join(serveDir, htmlFile);
  } catch { /* no serve dir yet */ }
}

/**
 * Every file a request may resolve to, in resolution order, yielded LAZILY.
 *
 * Laziness is load-bearing at the tail: `rootFallbackCandidates` does a synchronous
 * `readdirSync`, and `/` is the one URL `scrml dev` prints. Building this list
 * eagerly would pay a blocking directory read on every reload of that URL, even in
 * the common case where `index.html` hits on the FIRST candidate and the fallbacks
 * are never needed.
 *
 * @param {string} pathname        the request path, for the root-only fallbacks
 * @param {string} staticPathname  pathname with `/` folded to `/index.html`
 * @param {string} serveDir
 * @param {object} opts            dev options (entry-candidate resolution)
 * @returns {Generator<string>} absolute candidate paths, most-preferred first
 */
function* staticCandidates(pathname, staticPathname, serveDir, opts) {
  yield join(serveDir, staticPathname);               // exact file
  yield join(serveDir, `${staticPathname}.html`);     // clean URL
  yield join(serveDir, staticPathname, "index.html"); // directory index
  if (pathname === "/") yield* rootFallbackCandidates(opts, serveDir);
}

/**
 * SPEC §47.13 — the client-asset manifest of the serve dir, as `compileScrml` last
 * wrote it (`.scrml-client-assets.json`). Re-read whenever the file's mtime changes,
 * because `scrml dev` rewrites it on every recompile; a missing manifest is an EMPTY
 * set (fail closed — only passive media is served).
 *
 * The manifest also retires stale output: `scrml dev` never cleans its output dir
 * (see `rootFallbackCandidates`), and a leftover `.html` from a prior compile is no
 * longer in the set, so it is no longer served.
 */
const devClientAssetCache = new Map(); // serveDir → { stamp, assets }
function devClientAssets(serveDir) {
  let stamp = "";
  try {
    const st = statSync(join(serveDir, CLIENT_ASSET_MANIFEST));
    stamp = `${st.mtimeMs}:${st.size}`;
  } catch { /* no manifest yet */ }
  const cached = devClientAssetCache.get(serveDir);
  if (cached && cached.stamp === stamp) return cached.assets;
  const assets = stamp === "" ? new Set() : readClientAssetManifest(serveDir);
  devClientAssetCache.set(serveDir, { stamp, assets });
  return assets;
}

/**
 * The fixed, value-free 500 `scrml dev` answers a failing request with (§14.8.9
 * error egress — the detail goes to the server log, never the client).
 * Exported for tests.
 */
export function devInternalErrorResponse() {
  return new Response(
    JSON.stringify({ error: "Internal server error" }),
    { status: 500, headers: { "Content-Type": "application/json" } },
  );
}

/**
 * §40.3 — the remainder of the `scrml dev` request pipeline: registered-route
 * match → static file → 404. This is exactly what `resolve(request)` runs
 * inside an author's `handle()`.
 *
 * Split out of the `fetch` closure so the onion can wrap it (see
 * `runThroughOnions`). Exported for the dev-server unit tests.
 *
 * @param {Request} req
 * @param {object} server        Bun server handle (WS upgrade routes need it)
 * @param {string} serveDir      dist directory served as static files
 * @param {object} opts          dev options (entry-candidate resolution)
 * @returns {Promise<Response>}
 */
export async function devDispatch(req, server, serveDir, opts) {
  const url = new URL(req.url);
  const pathname = url.pathname;

  // ------------------------------------------------------------------
  // Route dispatch — check registered server routes BEFORE static files.
  //
  // Match on path (exact) and method (case-insensitive). The path values
  // emitted by CG look like "/_scrml/fn/functionName" so no prefix strip
  // is needed — they match the raw pathname directly.
  //
  // WebSocket upgrade routes (isWebSocket: true) receive server as the
  // second argument so they can call server.upgrade(req).
  // ------------------------------------------------------------------
  for (const route of registeredRoutes) {
    if (
      route.path === pathname &&
      route.method.toUpperCase() === req.method.toUpperCase()
    ) {
      try {
        // Channel WS upgrade routes need server ref to call server.upgrade()
        if (route.isWebSocket) return await route.handler(req, server);
        return await route.handler(req);
      } catch (err) {
        // §14.8.9 error egress (S447 round 7) — the error's MESSAGE never goes to
        // the client: it is logged here, in full, and the client gets a fixed,
        // value-free 500 — exactly as the compiler-emitted production server
        // answers (build.js `generateServerEntry` `error:`). An error a host API
        // builds can quote server data the compiler cannot see into — measured:
        // SQLite's `json_extract('{}', passwordHash)` fails with "bad JSON path:
        // '<the hash>'", and this handler served it as `detail`. Not only under
        // `protect=`: a message can as well carry a connection string, a file's
        // contents or a path, and `scrml dev` is reachable from the network.
        console.error(`[dev] Route handler error for ${req.method} ${pathname}:`, err);
        return devInternalErrorResponse();
      }
    }
  }

  // ------------------------------------------------------------------
  // Static file fallback
  //
  // mpa-shell-clean-urls (2026-05-17): with the build now stripping
  // `pages/` from dist paths (api.js pathFor), URLs map directly to
  // dist files. Resolution order:
  //   1. exact file (`/foo/bar.js` → `dist/foo/bar.js`)
  //   2. with .html suffix (`/foo` → `dist/foo.html`)
  //   3. as directory index (`/foo` → `dist/foo/index.html`)
  //   4. as trailing-slash directory index (`/foo/` → `dist/foo/index.html`)
  //   5. (root only) any .html file in dist root
  // Step 3 + 4 are new — pre-fix only steps 1 + 2 + 5 existed; with
  // the path strip, nested pages (`pages/foo/index.scrml` →
  // `dist/foo/index.html`) need directory-index resolution for
  // `/foo` to land on the right file.
  // ------------------------------------------------------------------
  // SPEC §47.13 — decode + normalize the request path through the SAME policy the
  // production `_server.js` emits. A traversal, dot-path, backslash or undecodable
  // request is refused here, before any candidate is built. Normalizing also folds
  // `/foo/` into `/foo` for the first probe (the trailing-slash form still resolves
  // via the directory-index candidate below).
  const safePathname = _scrml_static_request_path(pathname);
  if (safePathname === false) return new Response("Not found", { status: 404 });
  const staticPathname = safePathname === "/" ? "/index.html" : safePathname;
  const clientAssets = devClientAssets(serveDir);

  // Try, in order: exact file, with .html, as dir/index.html — plus, for `/`, the
  // compiled entry and the first .html in the serve dir.
  //
  // Root resolution used to live in its OWN branch AFTER this loop, returning HTML
  // from two paths that never consulted the protected-document registry
  // (g-dev-root-path-fallback-serves-a-protected-document-unauthenticated): an
  // `auth="required"` document that was not named `index.html` was served in full to
  // an unauthenticated `GET /`. The fix is not a second gate — it is deleting the
  // second serving path, so `/`'s candidates go through the ONE gated loop.
  for (const candidate of staticCandidates(safePathname, staticPathname, serveDir, opts)) {
    // SPEC §47.13 — the allowlist, decided on the RESOLVED candidate before the
    // filesystem is touched, exactly as `_server.js` does. Every candidate kind —
    // exact, clean-URL, directory index, root fallback — passes through here, so no
    // resolution order can reach a server module, a database or a dotfile.
    if (!_scrml_static_servable(relFromRoot(serveDir, candidate), clientAssets)) continue;

    // Existence probe. A candidate that is not there is the normal case — that is what
    // enumerating candidates means — so this failure is swallowed and we move on.
    let st;
    try {
      st = statSync(candidate); // Bun.file() is lazy, so probe existence directly
    } catch {
      continue; // candidate not present — try the next one
    }
    if (!st.isFile()) continue;

    // §52.13 — gate the RESOLVED document before serving it, so `scrml dev` matches
    // the production `_server.js`: an unauthenticated request redirects to
    // loginRedirect instead of leaking the rendered markup
    // (g-auth-required-does-not-protect-the-served-html-document). Dev and prod decide
    // on the SAME key — `relative(<serveDir>, candidate)` lowercased — see `build.js`
    // `_SCRML_PROTECTED_DOCS.get(rel.toLowerCase())`.
    //
    // This is the ONLY place dev decides protection. An earlier revision of this arc
    // also gated the raw request path before resolution; that second decider was
    // removed, so do NOT assume any gating has happened before this line.
    //
    // Deliberately OUTSIDE both try blocks: a gate that throws must be LOUD. While it
    // sat inside a wide try, a throwing auth guard produced a silent 404 with no log
    // and, with mixed candidates, fell through to serve a DIFFERENT file.
    const resolvedDocGate = gateProtectedDoc(req, relative(serveDir, candidate));
    if (resolvedDocGate) return resolvedDocGate;

    // §52.8 / §39.2.3 — this resolved document has a request-time compose handler
    // (SSR seed / csrf-token meta fill). Run it HERE, on the file resolution chose,
    // never by raw request path. Outside the tolerant try below, for the same reason
    // as the gate: a compose handler that throws must be loud, not fall through to a
    // different file. The handler runs its own §52.13 gate too (a redirect or any
    // non-200 answer is returned as-is).
    let composedHtml = null;
    const composeDoc = candidate.endsWith(".html")
      ? registeredComposeDocs.get(relative(serveDir, candidate).split(/[\\/]/).join("/").toLowerCase())
      : undefined;
    if (composeDoc) {
      const composed = await composeDoc(req);
      if (!composed || composed.status !== 200) return composed;
      composedHtml = await composed.text();
    }

    // Serving IO, and it must stay tolerant. `scrml dev` rewrites `dist/` on every
    // recompile while requests are in flight, so a candidate can be unlinked or
    // replaced between the `statSync` above and the read below. That race has to fall
    // through to the next candidate (ultimately a 404) rather than reject out of
    // `devDispatch`: callers are entitled to a Response, including an author's
    // `handle()` onion calling `resolve(request)`.
    try {
      const file = Bun.file(candidate);
      // Inject hot-reload script into HTML responses
      if (candidate.endsWith(".html")) {
        const html = composedHtml ?? await file.text();
        return new Response(injectHotReloadScript(html), {
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" },
        });
      }
      // adopter-#82 — attach cache headers to static assets + honor
      // conditional requests. FIX 3 (RFC 7232 §6): If-None-Match, when
      // present, is authoritative — a mismatch means CHANGED, so we do NOT
      // fall through to If-Modified-Since (which could 304 a same-second
      // stale edit). Evaluate IMS only when INM is absent.
      const headers = devCacheHeaders(candidate, st);
      const inm = req.headers.get("if-none-match");
      if (headers.ETag && inm) {
        if (inm === headers.ETag) return new Response(null, { status: 304, headers });
      } else if (headers.ETag) {
        const ims = req.headers.get("if-modified-since");
        const since = ims ? Date.parse(ims) : NaN;
        if (!Number.isNaN(since) && Math.floor(st.mtimeMs / 1000) * 1000 <= since) {
          return new Response(null, { status: 304, headers });
        }
      }
      return new Response(file, { headers });
    } catch {
      continue; // file vanished or changed under us mid-serve — try the next candidate
    }
  }

  return new Response("Not found", { status: 404 });
}

/**
 * Build the Bun.serve() config object including WebSocket support when channels exist.
 *
 * Called initially and after each recompile to update routes/ws handlers.
 *
 * @param {{ port: number, idleTimeout?: number }} opts
 * @param {string} serveDir
 * @returns {object} Bun.serve() config
 */
/**
 * The dev-INFRASTRUCTURE endpoints, served identically by the child's
 * `buildServeConfig` and (under #724) the parent proxy — factored to ONE place so
 * the two can never drift. Returns a Response for a dev-infra path, else null.
 *
 *   /_scrml/live-reload  → the SSE hot-reload stream
 *   HOT_RELOAD_SRC       → the same-origin hot-reload client script (§39.2.5-safe)
 *   POST /_scrml/log     → §20.6 client log() forwarding (fire-and-forget 204)
 *
 * @param {string} pathname
 * @param {Request} req
 * @returns {Promise<Response|null>}
 */
export async function serveDevInfra(pathname, req) {
  if (pathname === "/_scrml/live-reload") return createSseResponse();
  if (pathname === HOT_RELOAD_SRC) return createHotReloadScriptResponse();
  if (pathname === "/_scrml/log" && req.method.toUpperCase() === "POST") {
    try {
      const payload = await req.json();
      const side = (payload && typeof payload.side === "string") ? payload.side : "client";
      const msg = (payload && typeof payload.msg === "string") ? payload.msg : "";
      const loc = (payload && typeof payload.loc === "string") ? payload.loc : "";
      console.log(`[${side}] ${msg}${loc ? ` (${loc})` : ""}`);
    } catch {
      // Malformed payload — ignore (a dev convenience must never 500 a page).
    }
    return new Response(null, { status: 204, headers: { "Access-Control-Allow-Origin": "*" } });
  }
  return null;
}

export function buildServeConfig(opts, serveDir) {
  const config = {
    port: opts.port,
    // S221 (g-dev-server-idletimeout-default-10s, flogence S15 Finding B): Bun's
    // default idleTimeout is 10s, which truncates legitimate >10s data-layer routes
    // (a heavy ?{} query, a _{} foreign slice spawning a subprocess, or ~20 mount-time
    // load routes contending) mid-flight → ERR_INCOMPLETE_CHUNKED_ENCODING on the
    // client even though the server work completed. Raise to 120s by default.
    // ss33 item 3 (g-dev-server-idletimeout-not-configurable): overridable via
    // `--idle-timeout <seconds>`; `?? 120` keeps direct callers (and tests that
    // build opts without the flag) byte-unchanged.
    idleTimeout: opts.idleTimeout ?? 120,
    // §14.8.9 error egress (S447 round 7) — anything that throws past the route
    // catch in `devDispatch` (an author `handle()` onion, a WebSocket upgrade
    // route) would otherwise get Bun's development error page — the message and
    // a source excerpt — because `scrml dev` does not run with
    // NODE_ENV=production. Log it; answer the fixed 500 the prod entry answers.
    error(err) {
      console.error("[dev] unhandled server error:", err);
      return devInternalErrorResponse();
    },
    async fetch(req, server) {
      const url = new URL(req.url);
      const pathname = url.pathname;

      // Dev-infra endpoints (SSE hot-reload, the hot-reload client, client log()
      // forwarding) — shared with the parent proxy via serveDevInfra so the two
      // never drift. Served ahead of the compile-failure short-circuit so the
      // error overlay's script tag resolves while the project does not compile.
      const infra = await serveDevInfra(pathname, req);
      if (infra) return infra;

      // ------------------------------------------------------------------
      // adopter-#517 — compile-failure short-circuit. While the last compile
      // is failing, serve the REAL compile error at every request rather than
      // dispatching to a partial (helper-dropped → `X is not defined`) or
      // silently-stale route handler, or serving a partial static bundle. The
      // two dev-infra endpoints above (`/_scrml/live-reload`, `/_scrml/log`)
      // returned earlier and stay live so the browser can reconnect + reload
      // the instant the compile succeeds again.
      // ------------------------------------------------------------------
      if (compileFailure) {
        return buildCompileErrorResponse(req, compileFailure);
      }

      // §14.8.10 (s457) — no app request (a WebSocket upgrade included) is served while
      // a database holds an undeclared tenant table or cannot be checked; the same gate
      // and the same answers as `_server.js`.
      if (registeredTenantGate) {
        const refused = await devTenantGateResponse(registeredTenantGate, pathname);
        if (refused) return refused;
      }

      // ------------------------------------------------------------------
      // §40.3 — everything below this point (route match → static file → 404)
      // is the handle() onion's DOWNSTREAM. `handle()` PRE runs for EVERY app
      // request, so a custom-path interception with no author `route=` works
      // under `scrml dev` exactly as it does under `scrml build`.
      //
      // The dev-infra endpoints above (`/_scrml/live-reload`, `/_scrml/log`,
      // the CORS preflight, the compile-failure short-circuit) returned
      // earlier ON PURPOSE — they are the dev server, not the compiled one,
      // and SPEC §40.3.4 scopes handle() to "the compiled server".
      //
      // WebSocket upgrades are the ONE exclusion: SPEC §40.3.4 says "handle()
      // does NOT apply to WebSocket upgrade requests. WebSocket lifecycle
      // handlers use <channel> (§38)." A successful server.upgrade() signals
      // "do not return a response" by returning undefined, while §40.3.2 types
      // resolve() as returning a Response — routing an upgrade through the onion
      // would manufacture one AFTER the protocol switch. Same as the pre-§40.3
      // behaviour (the `_scrml_route_ws_*` export was never wrapped either).
      // ------------------------------------------------------------------
      for (const route of registeredRoutes) {
        if (
          route.isWebSocket &&
          route.path === pathname &&
          route.method.toUpperCase() === req.method.toUpperCase()
        ) {
          return await route.handler(req, server);
        }
      }

      return runThroughOnions(req, (request) => devDispatch(request, server, serveDir, opts));
    },
  };

  // Add websocket: option when channel handlers are registered (§38)
  if (registeredWsHandlers) {
    config.websocket = registeredWsHandlers;
  }

  return config;
}

/**
 * Parent-death decision for the dev server's orphan guard
 * (g-dev-watcher-tests-leak-server-processes). Returns true when the process
 * that launched this `scrml dev` (its ppid at start, `launchPpid`) is gone, so
 * the server should shut down rather than orphan its fs.watch handles.
 *
 * Two portable signals:
 *   - `process.ppid !== launchPpid` — on Linux a child whose parent dies is
 *     reparented (to init / a subreaper), so ppid changes; a direct, race-free tell.
 *   - `process.kill(launchPpid, 0)` throws when that pid no longer exists — a
 *     zero-signal existence probe that works on Linux AND Windows.
 *
 * @param {number} launchPpid — `process.ppid` captured at server start
 * @returns {boolean}
 */
export function launchingProcessGone(launchPpid) {
  if (process.ppid !== launchPpid) return true;
  try {
    process.kill(launchPpid, 0);
    return false;
  } catch (e) {
    // g-dev-orphan-guard-collapses-on-windows-pid-reuse (S356): only ESRCH ("no
    // such process") means the parent is genuinely gone. EPERM means the process
    // EXISTS but is not signalable from here (different user / integrity level) —
    // treating that as "gone" would FALSE-POSITIVE kill a live-parent dev server.
    // (The PID-reuse under-detection — process.kill succeeding on a recycled pid —
    // is a separate, harder residual tracked on that gap: Windows has no
    // reparent-to-init signal, so there is no cheap backstop here.)
    return e != null && e.code === "ESRCH";
  }
}

/**
 * CHILD-PROCESS app server (issue #724). The parent `scrml dev` compiles and
 * watches; the actual app runs in THIS short-lived child, respawned on every
 * recompile. A fresh process has a fresh module registry, so a recompiled
 * `*.server.js` — and its whole cross-file server graph — is always re-evaluated
 * (Bun never re-imports a changed module within one process), while
 * `import.meta.dir` stays the real output dir so the session store that lives
 * beside the bundle survives across reloads. Binds an EPHEMERAL port and prints
 * `${CHILD_READY_PREFIX}<port>` so the parent learns the port AND that the server
 * is up in one signal. Runs the full `buildServeConfig` dispatch; its own
 * `/_scrml/live-reload` + hot-reload endpoints are simply never reached because
 * the parent proxy serves those from its own stable port.
 *
 * ORPHAN GUARD. The child exits when the `scrml dev` parent that spawned it is
 * gone. It guards against `parentPid` — the parent's own pid, written into the
 * child config by `spawnAppChild` — NOT against whatever `process.ppid` is by
 * the time the server is up: a parent that dies while the child is still
 * loading routes has already been replaced as ppid by init / a subreaper
 * (systemd --user), and a guard keyed to THAT pid never fires (the
 * s447-dev-child-leak orphans: ppid = systemd --user, listening, idle forever).
 * The guard is armed BEFORE route loading, so a child stuck at import also exits.
 *
 * @param {string} serveDir
 * @param {object} opts   parsed dev opts (the port is overridden to 0 here)
 * @param {string[]|null} [serverModules]
 * @param {number} [parentPid]  pid of the spawning `scrml dev`; defaults to the
 *   current `process.ppid` (a caller that is not `spawnAppChild`)
 * @returns {Promise<never>}
 */
export async function runDevChildServer(serveDir, opts, serverModules = null, parentPid = process.ppid) {
  let server = null;
  const shutdownIfOrphaned = () => {
    if (!launchingProcessGone(parentPid)) return;
    try { server?.stop(true); } catch { /* already stopped */ }
    process.exit(0);
  };
  // The parent may already be gone (it died before this process got here).
  shutdownIfOrphaned();
  const guard = setInterval(shutdownIfOrphaned, 2000);
  guard.unref?.();

  await loadServerRoutes(serveDir, serverModules);
  // The child is INTERNAL: only the parent proxy (which dials the 127.0.0.1
  // literal) talks to it, so it binds IPv4 loopback only, regardless of
  // `--host` — the browser-facing parent is the only listener `--host` exposes.
  server = listen(buildServeConfig({ ...opts, port: 0 }, serveDir), "127.0.0.1", { ipv6Twin: false });
  // C18 (§38.6): channel `broadcast()` runs in THIS child; publishing on the
  // child server reaches the parent's upstream proxy socket, which forwards to
  // the browser — so realtime survives the proxy.
  globalThis._scrml_active_server = server;
  console.log(`${CHILD_READY_PREFIX}${server.port}`);
  await new Promise(() => {});
}

/**
 * Spawn a fresh app-child (`runDevChildServer`) and resolve once it reports ready.
 * The child config is handed over via a temp JSON file (robust across however the
 * `scrml` CLI was invoked, unlike reconstructing argv). Child stdout is scanned
 * for the ready marker and otherwise forwarded to this terminal; stderr inherits.
 *
 * @returns {Promise<{ proc: object, port: number }>}
 */
async function spawnAppChild(serveDir, opts) {
  const cfgPath = join(tmpdir(), `scrml-dev-child-${process.pid}-${childCfgSeq++}.json`);
  // `parentPid`: the child's orphan guard follows THIS pid (see runDevChildServer).
  writeFileSync(cfgPath, JSON.stringify({ serveDir, opts, serverModules: lastCompileServerModules, parentPid: process.pid }));

  const proc = Bun.spawn(
    [process.execPath, process.argv[1], "dev", "--__dev-child", cfgPath],
    { stdout: "pipe", stderr: "inherit", stdin: "ignore" },
  );
  // Tracked from the moment it exists — before it is ready, before it becomes
  // `appChild` — so no exit path of this parent can miss it.
  spawnedAppChildren.add(proc);
  proc.exited.then(() => spawnedAppChildren.delete(proc), () => spawnedAppChildren.delete(proc));

  let port;
  try {
    port = await new Promise((resolvePort, rejectPort) => {
      const timer = setTimeout(
        () => rejectPort(new Error("app child did not become ready within 15s")),
        15000,
      );
      (async () => {
        const decoder = new TextDecoder();
        let buf = "";
        for await (const chunk of proc.stdout) {
          buf += decoder.decode(chunk, { stream: true });
          let nl;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            if (line.startsWith(CHILD_READY_PREFIX)) {
              clearTimeout(timer);
              resolvePort(Number(line.slice(CHILD_READY_PREFIX.length).trim()));
            } else {
              console.log(line); // forward the child's own logs (route registration, etc.)
            }
          }
        }
        // stdout closed before the ready marker → the child died starting up.
        clearTimeout(timer);
        rejectPort(new Error("app child exited before reporting ready"));
      })().catch(rejectPort);
    });
  } catch (err) {
    // Never leak the spawned process on a failed/slow start (the #577 orphan class).
    try { proc.kill(); } catch { /* already gone */ }
    try { rmSync(cfgPath, { force: true }); } catch { /* n/a */ }
    throw err;
  }

  try { rmSync(cfgPath, { force: true }); } catch { /* child already read it */ }
  return { proc, port };
}

/**
 * Reverse-proxy one HTTP request to the app child. Bodies are buffered (dev
 * payloads are small) to sidestep streaming/duplex differences. `redirect:
 * "manual"` relays the child's 3xx verbatim on Bun (verified: Bun returns the
 * real status + Location, not a WHATWG opaque-redirect). The response is rebuilt
 * so a `content-encoding` header can be dropped — `fetch` already DECODED the body,
 * so relaying that header would make the browser double-decode — while a copied
 * Headers preserves multiple `Set-Cookie` values intact (the state #724 protects).
 *
 * @param {URL} url  the already-parsed request URL
 */
async function proxyHttpToChild(req, url, childPort) {
  const target = `http://127.0.0.1:${childPort}${url.pathname}${url.search}`;
  const method = req.method.toUpperCase();
  // Keep the browser's original Host so app code that builds absolute URLs /
  // redirects (or does a Host check) sees the real dev host, not the child's
  // ephemeral 127.0.0.1 port. Bun's fetch honours an explicit Host header.
  const headers = stripHopByHop(new Headers(req.headers));
  const hasBody = method !== "GET" && method !== "HEAD";
  try {
    const resp = await fetch(target, {
      method,
      headers,
      body: hasBody ? await req.arrayBuffer() : undefined,
      redirect: "manual",
    });
    const outHeaders = stripHopByHop(new Headers(resp.headers));
    // Bun's fetch transparently DECODES the compressed body (gzip/deflate/br/zstd
    // — verified on Bun 1.4.0), so `resp.body` is already plaintext; relaying the
    // stale `content-encoding` would make the browser double-decode, and the
    // pre-decode `content-length` would truncate it. The scrml child never sets
    // `content-encoding`, so this only ever fires on an adopter's own middleware —
    // strip both and let Bun re-derive the length.
    outHeaders.delete("content-encoding");
    outHeaders.delete("content-length");
    return new Response(resp.body, { status: resp.status, statusText: resp.statusText, headers: outHeaders });
  } catch (err) {
    return new Response(`[dev] proxy error: ${err.message}`, { status: 502 });
  }
}

/** Drop per-connection hop-by-hop headers a reverse proxy must not forward end-to-end. */
function stripHopByHop(headers) {
  for (const h of ["connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade", "te", "trailer"]) {
    headers.delete(h);
  }
  return headers;
}

/**
 * Open the upstream socket to the app child and pair it with the browser socket
 * (issue #724, §38 channels). Both directions are queued until their socket is
 * ready, so neither end races: the upstream's own `open`/`message`/`close`
 * listeners are attached HERE, synchronously at creation — before Bun later fires
 * the parent `open(ws)` — so an upstream event that arrives first is buffered, not
 * lost. `ws.data` carries the shared pairing state.
 *
 * @param {Request} req
 * @param {object} srv  the Bun server (for `srv.upgrade`)
 * @param {URL} url
 * @param {number} childPort
 * @returns {Response|undefined}
 */
/**
 * §40.2 (S441) — the WebSocket upgrade Origin rule, for the dev parent. The SAME rule
 * the compiler emits as `_scrml_ws_origin_ok` in every web-app server module
 * (codegen/emit-server.ts); kept byte-for-byte equivalent in behaviour — change both.
 * No Origin → non-browser client → allowed (the child's channel auth still applies);
 * `Origin: null` → refused; otherwise host must match and scheme must match, except
 * an https page on a request that arrived as plain http.
 *
 * @param {Request} req
 * @param {URL} url
 * @returns {boolean}
 */
export function wsOriginAllowed(req, url) {
  const origin = req.headers.get("origin");
  if (origin === null) return true;
  try {
    const o = new URL(origin);
    const host = (req.headers.get("x-forwarded-host") || "").split(",")[0].trim() || url.host;
    const proto = ((req.headers.get("x-forwarded-proto") || "").split(",")[0].trim() || url.protocol.replace(":", ""))
      .toLowerCase()
      .replace(/^ws(s?)$/, "http$1");
    const self = new URL(proto + "://" + host);
    if (o.host !== self.host) return false;
    return o.protocol === self.protocol || (o.protocol === "https:" && self.protocol === "http:");
  } catch {
    return false;
  }
}

function proxyWebSocketToChild(req, srv, url, childPort) {
  // Forward the auth-bearing request headers so a `<channel auth>` upgrade
  // handler's `_scrml_auth_check(req)` sees the browser's session cookie (Bun's
  // WebSocket honours a `headers` option). Without this, authenticated §38.5
  // channels that worked in prod would 401 under `scrml dev`.
  const fwd = {};
  const cookie = req.headers.get("cookie");
  if (cookie) fwd.Cookie = cookie;
  const auth = req.headers.get("authorization");
  if (auth) fwd.Authorization = auth;
  // §40.2 (S441) — the child's channel upgrade route checks Origin against its OWN
  // host. Through this proxy the child sees `127.0.0.1:<childPort>`, not the host the
  // browser used, so forward the browser's Origin plus the host/scheme it connected to
  // (the same X-Forwarded-* a production proxy sets). A browser cannot set
  // X-Forwarded-Host on a WebSocket handshake, so an attacker page cannot spoof it.
  const origin = req.headers.get("origin");
  if (origin !== null) fwd.Origin = origin;
  fwd["X-Forwarded-Host"] = req.headers.get("x-forwarded-host") || url.host;
  fwd["X-Forwarded-Proto"] = req.headers.get("x-forwarded-proto") || url.protocol.replace(":", "");
  // NB: `Sec-WebSocket-Protocol` is deliberately NOT forwarded — scrml channels do
  // not negotiate a subprotocol, and the parent's `srv.upgrade` cannot echo the
  // child's chosen subprotocol back to the browser, so forwarding it would make a
  // subprotocol-requiring browser close on the unconfirmed handshake.

  const upstream = new WebSocket(`ws://127.0.0.1:${childPort}${url.pathname}${url.search}`, { headers: fwd });
  // Deliver binary channel frames as ArrayBuffer (ServerWebSocket.send accepts
  // ArrayBuffer/TypedArray/string but throws on a Blob — the browser default).
  upstream.binaryType = "arraybuffer";
  const st = { upstream, browser: null, upOpen: false, toUpstream: [], toBrowser: [], closed: false };

  upstream.addEventListener("open", () => {
    st.upOpen = true;
    for (const m of st.toUpstream) { try { upstream.send(m); } catch { /* closing */ } }
    st.toUpstream = [];
  });
  upstream.addEventListener("message", (e) => {
    if (st.browser) { try { st.browser.send(e.data); } catch { /* closing */ } }
    else st.toBrowser.push(e.data);
  });
  const closeBoth = (code, reason) => {
    st.closed = true;
    if (st.browser) {
      // A close code of `undefined` (an upstream `error` with no code) is not a
      // valid argument to ServerWebSocket.close and can throw — close cleanly.
      try { code === undefined ? st.browser.close() : st.browser.close(code, reason); }
      catch { /* already closed */ }
    }
  };
  upstream.addEventListener("close", (e) => closeBoth(e.code, e.reason));
  upstream.addEventListener("error", () => closeBoth());

  const ok = srv.upgrade(req, { data: st });
  if (!ok) { try { upstream.close(); } catch { /* n/a */ } return new Response("WebSocket upgrade failed", { status: 400 }); }
  return undefined;
}

/** WebSocket handlers for the parent's Bun.serve — the browser-facing half of the pair. */
const wsProxyHandlers = {
  open(ws) {
    const st = ws.data;
    st.browser = ws;
    // Drain anything the upstream already delivered before this socket existed.
    for (const m of st.toBrowser) { try { ws.send(m); } catch { /* closing */ } }
    st.toBrowser = [];
    // Upstream already gone? Close this side too.
    if (st.closed) { try { ws.close(); } catch { /* closed */ } }
  },
  message(ws, message) {
    const st = ws.data;
    if (st.upOpen && st.upstream.readyState === 1) {
      try { st.upstream.send(message); } catch { /* closing */ }
    } else {
      st.toUpstream.push(message);
    }
  },
  close(ws) { try { ws.data.upstream.close(); } catch { /* closed */ } },
};

/**
 * Entry point for the dev subcommand.
 *
 * @param {string[]} args — raw argv slice after "dev"
 */
export async function runDev(args) {
  // Captured before anything else runs: the app child's fallback launcher pid when
  // its config carries no `parentPid` (see runDevChildServer's orphan guard).
  const launchPpidAtEntry = process.ppid;
  // §47.14 / §8.1.1 (ruling:user-voice-scrml.md S445 — "dev / compile keep S445 item 6:
  // relative to the declaring `.scrml` file") — SCRML_DATA_DIR is the BUILT server's
  // data root. `scrml dev` opens each database beside its declaring file, so it drops the
  // variable before any server module loads (the app child inherits this environment).
  const childFlag = args.indexOf("--__dev-child");
  if (process.env.SCRML_DATA_DIR !== undefined) {
    if (childFlag === -1) {
      console.error(
        `scrml dev: ignoring SCRML_DATA_DIR=${process.env.SCRML_DATA_DIR} — dev opens each database ` +
        `beside the .scrml file that declares it; SCRML_DATA_DIR applies to a server built by \`scrml build\`.`,
      );
    }
    delete process.env.SCRML_DATA_DIR;
  }
  // #724 child-process mode: re-entered by spawnAppChild with a config file path.
  // Run ONLY the app server (no compile/watch/proxy) and return.
  if (childFlag !== -1) {
    const cfgPath = args[childFlag + 1];
    const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
    // The child owns its config file from here — delete it immediately so a later
    // hard-kill of either process cannot leak it in the temp dir.
    try { rmSync(cfgPath, { force: true }); } catch { /* parent may have removed it */ }
    await runDevChildServer(cfg.serveDir, cfg.opts, cfg.serverModules ?? null, cfg.parentPid ?? launchPpidAtEntry);
    return;
  }

  const opts = parseArgs(args);

  if (opts.inputFiles.length === 0) {
    console.error("Usage: scrml dev <file.scrml|directory> [options]");
    console.error("Run `scrml dev --help` for details.");
    process.exit(1);
  }

  // Initial compile
  console.log(`scrml dev — compiling ${opts.inputFiles.length} file(s)...`);
  const gatheredOut = { files: [] };
  const { success: initialSuccess, outputDir } = runOnce(opts, gatheredOut);

  // Resolve the serve directory the same way the server does.
  const serveDir = outputDir || join(dirname(opts.inputFiles[0]), "dist");

  // #724: run the app in a fresh CHILD process (respawned per recompile) and put
  // a STABLE reverse proxy in front of it. The parent never re-imports a
  // `*.server.js`, so it can never serve a stale handler; the child, being a new
  // process each reload, always re-evaluates the whole server graph while keeping
  // `import.meta.dir` (and the session store beside the bundle) intact.
  // `childPort` is 0 until the first child reports ready; the proxy returns a 503
  // "starting" during that window. The parent port is bound BEFORE the child spawns
  // (below) so there is never a moment with no server — even if the first child
  // hangs at import, requests get a 503 instead of connection-refused.
  let appChild = null;
  let childPort = 0;

  // Serialize respawns: overlapping edit-bursts must not each read the same
  // `appChild` as `old` and orphan the intermediate child (the #577 orphan class).
  // Chaining makes each respawn read the CURRENT child (set by the prior link) as
  // its `old`, so every spawned child is either the live one or gets killed.
  let respawnChain = Promise.resolve();
  function respawnAppChild(newServeDir) {
    const run = respawnChain.then(async () => {
      const old = appChild;
      const fresh = await spawnAppChild(newServeDir, opts);
      appChild = fresh;
      childPort = fresh.port;
      // Grace period before killing the old child so a request already mid-flight
      // to it is not reset into a 502. New requests already go to `fresh`.
      if (old) {
        const t = setTimeout(() => { try { old.proc.kill(); } catch { /* gone */ } }, 3000);
        t.unref?.();
      }
    });
    // The NEXT respawn chains off a settled promise even if THIS one fails, so a
    // single bad spawn can never wedge future hot reloads; the caller still awaits
    // `run` and sees this respawn's own success/failure.
    respawnChain = run.catch(() => {});
    return run;
  }
  // Reap EVERY spawned child (starting / live / in grace — see spawnedAppChildren)
  // on the exit paths this process owns: a normal exit, Ctrl+C, a harness's SIGTERM.
  // SIGHUP is deliberately NOT handled: a listener would override `nohup`'s
  // inherited ignore (a nohup-started dev server would then die on HUP). A parent
  // that dies of an unhandled HUP — or of SIGKILL — is covered by each child's own
  // orphan guard, which exits within one 2 s poll of the parent's death.
  process.on("exit", killAllAppChildren);
  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.on(sig, () => { killAllAppChildren(); process.exit(0); });
  }

  // The STABLE public server: dev-infra endpoints are served here (so the
  // hot-reload SSE stream survives every child respawn); everything else is
  // reverse-proxied to the current app child.
  const host = opts.host ?? DEFAULT_HOST;
  let server = listenOrExit("[dev]", {
    port: opts.port,
    idleTimeout: opts.idleTimeout ?? 120,
    async fetch(req, srv) {
      const url = new URL(req.url);
      const pathname = url.pathname;
      // Dev-infra endpoints — served by the STABLE parent (never proxied) so the
      // SSE stream survives child respawns and the log stays a fast 204 even while
      // a compile is failing. Same helper the child uses, so no drift.
      const infra = await serveDevInfra(pathname, req);
      if (infra) return infra;
      // WebSocket upgrade (§38 channels) → reverse-proxy to the child. Handled
      // BEFORE the compile-failure short-circuit so a channel reconnect during a
      // failing compile keeps talking to the last-good child instead of getting an
      // HTML body and thrashing its retry loop.
      if ((req.headers.get("upgrade") || "").toLowerCase() === "websocket") {
        if (!childPort) return new Response("[dev] app server is starting…", { status: 503 });
        // §40.2 (S441) — refuse a cross-origin upgrade HERE, before the browser
        // socket is accepted. The child's route runs the same check on the forwarded
        // Origin, but this proxy upgrades the browser side before the child answers,
        // so without this the cross-origin socket would open and then close.
        if (!wsOriginAllowed(req, url)) {
          return new Response("Cross-origin WebSocket upgrade refused", { status: 403 });
        }
        return proxyWebSocketToChild(req, srv, url, childPort);
      }
      // While the last compile is failing, serve the real error at every app
      // request (adopter-#517) rather than proxying to the last-good child.
      const failure = getCompileFailure();
      if (failure) return buildCompileErrorResponse(req, failure);
      // No child bound yet (first boot still starting, or a failed initial spawn).
      if (!childPort) return new Response("[dev] app server is starting…", { status: 503, headers: { "Retry-After": "1" } });
      return proxyHttpToChild(req, url, childPort);
    },
    websocket: wsProxyHandlers,
  }, host);
  globalThis._scrml_active_server = server;

  // Spawn the initial app child AFTER the parent port is bound (above). A first
  // bundle that hangs or throws at import therefore degrades to a 503/error page,
  // never a downed port, and recovers on the next successful recompile. The
  // "Serving" line prints AFTER the child is ready so it keeps its "ready to serve"
  // meaning (harnesses and humans wait on it).
  try {
    appChild = await spawnAppChild(serveDir, opts);
    childPort = appChild.port;
  } catch (err) {
    console.error(`[dev] initial app server failed to start: ${err.message}`);
    console.error(`[dev] serving errors until the next successful recompile.`);
  }

  console.log(`[dev] Serving ${serveDir} at ${displayUrl(host, server.port)}`);
  const exposed = networkNotice("[dev]", host, server.port);
  if (exposed) console.log(exposed);
  console.log(`[dev] Watching for changes... (Ctrl+C to stop)\n`);

  // Parent-death guard (g-dev-watcher-tests-leak-server-processes): when `scrml
  // dev` is spawned by a test harness or agent that is later FORCE-killed
  // (SIGKILL — no chance to run its reaper), this child would otherwise survive
  // as an orphan, holding its fs.watch (inotify) handles. Enough orphans exhaust
  // the machine's inotify budget (EMFILE) and then NO dev server or watcher test
  // can start — the machine-wide failure #577 measured (89 orphans → 0 handles).
  // Poll the launching process and exit when it is gone or we have been
  // reparented away from it. Cross-OS: `process.kill(pid, 0)` sends no signal but
  // throws when the pid no longer exists (Linux + Windows); `process.ppid`
  // changing catches the Linux reparent-to-init case directly. Gated to a
  // NON-INTERACTIVE stdin so a human's terminal `scrml dev` — whose parent shell
  // is its rightful owner — is never affected.
  if (!process.stdin.isTTY) {
    // The ppid captured at ENTRY, not now: a launcher that died during the initial
    // compile / first child spawn has already been replaced as ppid by init or a
    // subreaper, and a guard keyed to that pid would never fire (s447-dev-child-leak).
    // The exit below runs the `exit` reaper, which kills every app child too.
    const launchPpid = launchPpidAtEntry;
    const parentDeathTimer = setInterval(() => {
      if (!launchingProcessGone(launchPpid)) return;
      console.error("[dev] launching process is gone — shutting down so the watcher is not orphaned");
      clearInterval(parentDeathTimer);
      try { server.stop(true); } catch { /* already stopped */ }
      process.exit(0);
    }, 2000);
    // Do not keep the event loop alive on the guard's account alone.
    parentDeathTimer.unref?.();
  }

  // BUG-1 fix (scrml-dev-watcher-and-stale-entry-2026-06-01), reworked S346
  // (g-dev-watcher-dies-on-delete-rename-permanent-500): watch each DISTINCT
  // directory that contains a gathered `.scrml` source, NON-recursively — one
  // `fs.watch(dir)` per source directory — plus a per-file stat snapshot
  // (mtime/size/inode) of every watched source.
  //
  // Why not per-FILE watches (the original BUG-1 shape): a per-file inotify
  // watch follows the INODE, so the file being deleted, renamed away, or
  // replaced by an editor's atomic save (write tmp + rename over) fires at
  // most one final event and is DEAD thereafter — no recompile ever fires for
  // that path again. Post-#518 (dev correctly refuses to serve a stale bundle
  // on a failed compile) a dead watch upgraded that from "stale app, no hot
  // reload" to a PERMANENT 500 on a project that has since been fixed on
  // disk, until restart. A non-recursive DIRECTORY watch survives all of
  // those mutations (verified on this platform: Bun fs.watch/inotify reports
  // dir-level rename/change events for rm, re-create, vim-style rename, and
  // atomic save — the atomic save is reported under the TMP file's name,
  // which is why change detection below uses the stat snapshots rather than
  // the reported filename).
  //
  // Why this does NOT reintroduce the BUG-1 ENOSPC crash: BUG-1 was
  // `fs.watch(dir, {recursive:true})` registering an inotify watch for EVERY
  // file under a large parent tree (node_modules, .git, sibling repos). A
  // non-recursive dir watch is ONE inotify watch per distinct source
  // directory — bounded by the source set and strictly fewer watches than
  // the per-file scheme it replaces. Output written under `dist/` is a
  // SUBdirectory and never fires the parent's non-recursive watch, so
  // compiling cannot re-trigger the watcher.
  //
  // `watchedFiles` tracks which absolute source paths are registered so the
  // re-gather pass can add NEW imports without double-registering;
  // `watchedDirs` tracks which directories already carry the single dir
  // watch; `fileSnapshots` carries the per-file stat snapshot that decides
  // whether a directory event was actually a source change.
  const watchedFiles = new Set();
  const watchedDirs = new Set();
  /** @type {Map<string, { mtimeMs: number, size: number, ino: number } | null>} */
  const fileSnapshots = new Map();
  // Warn at most once about the watch limit so a degraded watcher does not
  // spam the console on every failed watch attempt.
  let watchLimitWarned = false;
  // Debounce quiet period: one editor save can fire several directory events;
  // wait for a short quiet window so one save is one recompile, not several.
  const WATCH_DEBOUNCE_QUIET_MS = 100;
  // MAX-WAIT bound on that debounce: the stat sweep is guaranteed to run
  // within this long of the OLDEST un-swept event, however fast events keep
  // arriving — bounds worst-case hot-reload latency under sibling churn.
  const WATCH_DEBOUNCE_MAX_WAIT_MS = 250;
  let debounceTimer = null;
  // Timestamp of the oldest event not yet covered by a stat sweep; 0 = none
  // pending. Set on the first event of a burst, cleared whenever a sweep runs.
  let oldestPendingEventAt = 0;

  /**
   * Did `file` change since its recorded snapshot? Updates the snapshot when
   * changed so one edit is one recompile, not an event-storm of them.
   *
   * @param {string} file absolute path
   * @returns {boolean}
   */
  function snapshotChanged(file) {
    const cur = snapshotOf(file);
    const changed = snapshotsDiffer(fileSnapshots.get(file) ?? null, cur);
    if (changed) fileSnapshots.set(file, cur);
    return changed;
  }

  const warnLimit = (err) => {
    if (watchLimitWarned) return;
    watchLimitWarned = true;
    if (err && err.code === "ENOSPC") {
      console.error(`[dev] file-watch limit hit (fs.inotify.max_user_watches) — hot-reload disabled; raise the limit with: sudo sysctl fs.inotify.max_user_watches=524288`);
    } else {
      console.error(`[dev] file watch failed (${err && err.message ? err.message : err}) — hot-reload may be degraded; server still serving`);
    }
  };

  /**
   * Ensure the single non-recursive watch on one source DIRECTORY. Wrapped so
   * a watch failure (e.g. ENOSPC at the inotify limit) degrades gracefully —
   * the dev server keeps serving with hot-reload disabled rather than
   * crashing.
   *
   * @param {string} dir absolute directory path
   */
  function watchDir(dir) {
    if (watchedDirs.has(dir)) return;
    try {
      const w = watch(dir, (eventType, filename) => scheduleRecompile(eventType, filename));
      // A watcher `error` event (e.g. ENOSPC, the directory itself removed)
      // must NEVER crash the server. Warn once and keep serving.
      w.on("error", (err) => warnLimit(err));
      watchedDirs.add(dir);
    } catch (err) {
      // Synchronous watch() failure (also ENOSPC on some platforms).
      warnLimit(err);
    }
  }

  /**
   * Register one source file for change detection: record its PRE-COMPILE
   * snapshot and make sure its containing directory is watched. Idempotent.
   *
   * @param {string} file absolute path (POSIX-canonical)
   * @param {Map<string, object | null>} baseline  from snapshotCompileInputs
   * @returns {boolean} whether the file was newly registered
   */
  function watchFile(file, baseline) {
    if (watchedFiles.has(file)) return false;
    watchedFiles.add(file);
    fileSnapshots.set(file, baseline.has(file) ? baseline.get(file) : UNPROVEN_SNAPSHOT);
    watchDir(dirname(file));
    return true;
  }

  /**
   * Extend the watch set with what one compile pass read. The caller must sweep
   * after a `true` return: an edit saved between the compile's read of a new file
   * and its registration here produced no event, only a snapshot difference.
   *
   * @param {{ files: string[], helpers?: string[], baseline: Map<string, object | null> }} gathered
   * @param {boolean} success  whether that pass compiled
   * @returns {boolean} whether any file was newly registered
   */
  function watchGathered(gathered, success) {
    let added = false;
    for (const f of deriveWatchFiles(opts, gathered.files)) {
      if (watchFile(f, gathered.baseline)) added = true;
    }
    // S440 item 16 — copied client helpers ride the same stat sweep.
    for (const h of gathered.helpers || []) {
      if (watchFile(toPosixSpecifier(h), gathered.baseline)) added = true;
    }
    if (!success) {
      // A failed pass may not report a file that was missing while it ran (e.g. the
      // delete half of a save). If such a file has changed since, watch it too.
      for (const [f, before] of gathered.baseline) {
        if (watchedFiles.has(f) || !snapshotsDiffer(before, snapshotOf(f))) continue;
        if (watchFile(f, gathered.baseline)) added = true;
      }
    }
    return added;
  }

  function scheduleRecompile(_eventType, _filename) {
    // NO filename filter here — deliberately. An editor's atomic save is
    // reported under its TMP file's name (e.g. `.entry.scrml.tmp`), and a
    // directory event may carry no name at all. A filter would have to
    // enumerate every shape an event's filename can take (real name, TMP
    // name, null, per-platform variance) — an enumerate-forever list. The
    // stat sweep (sweepAndRecompile) is immune to filename shape entirely:
    // it stats the WATCHED source set and recompiles only when one of them
    // actually changed — sibling-file churn in a source directory (or the
    // dist/ subdirectory appearing) stats clean and is skipped silently.
    //
    // The debounce over that sweep is MAX-WAIT-BOUNDED. A plain debounce
    // (clearTimeout + re-arm on every event) is unbounded: with no filename
    // filter, ANY sibling writing faster than the quiet period (an appended
    // log, a test watcher, editor swap/backup churn) re-arms it forever and
    // the sweep never runs — hot-reload starves (PA-measured S346: a real
    // edit under 40 ms sibling churn was NEVER detected). The max-wait
    // guarantees the sweep runs within WATCH_DEBOUNCE_MAX_WAIT_MS of the
    // oldest un-swept event, bounding worst-case latency by construction —
    // which is why max-wait beats a filter.
    const now = Date.now();
    if (oldestPendingEventAt === 0) oldestPendingEventAt = now;
    if (now - oldestPendingEventAt >= WATCH_DEBOUNCE_MAX_WAIT_MS) {
      // The oldest pending event has waited the full bound: sweep NOW instead
      // of re-arming. Under continuous churn this fires once per max-wait
      // period, and the sweep early-returns when no watched source changed,
      // so the steady-state cost is one stat pass per period — not a compile.
      clearTimeout(debounceTimer);
      debounceTimer = null;
      oldestPendingEventAt = 0;
      sweepAndRecompile();
      return;
    }
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      oldestPendingEventAt = 0;
      sweepAndRecompile();
    }, WATCH_DEBOUNCE_QUIET_MS);
  }

  /**
   * The stat sweep + recompile behind the debounce: stat every watched source
   * against its snapshot; if none changed this was sibling churn — return
   * silently. Otherwise recompile, extend the watch set with newly gathered
   * imports, reload routes + server config, and signal connected browsers.
   */
  async function sweepAndRecompile() {
    let sourceChanged = false;
    for (const f of watchedFiles) {
      // No short-circuit: EVERY changed file's snapshot must be refreshed
      // this pass, or the leftovers re-trigger a recompile on the next
      // unrelated directory event.
      if (snapshotChanged(f)) sourceChanged = true;
    }
    if (!sourceChanged) return;
    console.log(`[dev] Change detected — recompiling...`);
    const recomputeGathered = { files: [] };
    const { success, outputDir: recompileOutputDir } = runOnce(opts, recomputeGathered);
    // BUG-1 fix: a recompile may have pulled in NEW imports. Because we now
    // watch individual files (not dirs), we can start watches on the newly
    // gathered sources immediately — no restart needed.
    // Their sweep goes through the debounce so it cannot recurse into this one.
    if (watchGathered(recomputeGathered, success)) scheduleRecompile();
    if (success) {
      // #724: respawn the app child so the recompiled server bundle (and its whole
      // cross-file server graph) is re-evaluated in a fresh process. The parent's
      // stable proxy — and its SSE hot-reload stream — is untouched, so the reload
      // signal below is reliable across the swap.
      try {
        await respawnAppChild(recompileOutputDir || serveDir);
      } catch (err) {
        // The compile SUCCEEDED but the fresh child would not start. Surface it as
        // an error page (not a silent stale bundle — the exact #724 symptom) and
        // signal a reload so the developer SEES it; the next successful edit clears
        // it via runOnce's own noteCompileResult.
        console.error(`[dev] failed to restart app server: ${err.message}`);
        noteCompileResult({
          errors: [{
            stage: "DEV",
            code: "DEV-SERVER-RESTART-FAILED",
            message: `The app server failed to restart: ${err.message}. Save again to retry.`,
            file: "",
            line: 0,
            column: 0,
            severity: "error",
          }],
          warnings: [],
        });
        broadcastReload();
        return;
      }
      // Signal all connected browsers to reload.
      broadcastReload();
      if (sseClients.size > 0) {
        console.log(`[dev] Signalled ${sseClients.size} browser(s) to reload`);
      }
    }
  }

  // Register each gathered source file (entry + transitive imports + copied
  // helpers): one snapshot per file + one non-recursive watch per distinct
  // directory. Then sweep once, with the watchers live: this picks up an edit
  // saved during the startup compile or the app child's start (issue #2333), and
  // is silent when nothing changed.
  watchGathered(gatheredOut, initialSuccess);
  sweepAndRecompile();

  // Keep process alive (server already does this, but be explicit)
  await new Promise(() => {});
}
