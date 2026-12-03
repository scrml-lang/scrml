# bootstrap.map.md
# project: scrml
# updated: 2026-12-03T00:00:00Z  commit: b3b9b79d2
# Scope: `compiler/self-host-v2/` — the scrml-native bootstrap compiler (impl#2). NOT impl#1 (`compiler/src/`, TypeScript).
# Every `symbol :line` below was mechanically re-resolved against the tree at b3b9b79d2 (S485 refresh: every backticked `symbol :N` is looked up by its `fn`/`type`/`class`/`function` definition and rewritten by script; the symbols new at S485 were read in source; no build was run). A name defined in several files or twice in one file (`kids`, `lower`, `mint`, `call`, `slot`, `each`, `envelope`, `waiting`, `server`, `DeclReach`, `isDeferStmt`) was resolved by hand to the file the row names. They drift: grep the symbol first.
# Conformance figures are copied from the committed bot-generated docs/bootstrap-conformance.md at b3b9b79d2 (NOT re-executed at the S485 refresh).

## What it is
impl#2 speaks the RULED language (§66 declaration forms, tapes with grants, `single` engines, `renders`). impl#1 (`scrml compile`) does not parse §66.
The bootstrap is scrml source that impl#1 compiles to JS (~9 s at S483, not re-measured; then cached on disk, see Build) and runs.
Pipeline: `lex -> parse -> analyze -> lower -> (check) -> print`.
Types: `FileAst` (ast.scrml) -> `TypedProgram` = FileAst + NodeId side-tables (analyze.scrml) -> `CoreProgram` (core.scrml) -> JS/HTML text (print.scrml, print-server.scrml).
No `match` over a Core enum has a default arm (`scripts/lint-no-default-arm.js`). A new variant therefore fails `walk.scrml kids` at compile time with E-TYPE-020.

## Module roles (133,958 lines in 30 top-level `.scrml` at b3b9b79d2)
| file | lines | role / entry symbols |
|---|---:|---|
| lex.scrml | 2455 | source -> `Token[]`; a pure fold `step` :1376 over a `(mode,event)` table; `makeCursor` :123 |
| ast.scrml | 935 | `FileAst` node types (`AStmt`, `AExpr`, `ANode`, `ADecl`, `ARequest` (S475), …); `Diag` :743; `newDiag` :746 takes its severity from `severityOf` |
| parse.scrml | 17628 | source -> FileAst. Entry `parseFile` :17567; `parseFileNs` :17576 (namespace-aware, S475; `PNs` :223, `nsOfItems` :227). See the anchors section below |
| link.scrml | 468 | parses a LINKED program as a pure function of the file set: `parseProgram` :458, `linkOrder` :270, `importTarget` :127, `canonicalSources` :77, `stdlibPrefix` :121 |
| core.scrml | 1695 | Core IR, data only: `Type`, `Expr`, `Stmt`, `View`, `Decl`, `Fn`, `ServerFn`, `Db`, `Envelope`, `CoreProgram` :1215. S475 added `RequestState` :899, `ReqClass` :903 and `View.Request` |
| walk.scrml | 842 | the structural traversal: `kids` :144 (total match), `allNodes` :466, `sharedRefs` :536, `boundSyms` :586, `assignedSyms` :761 |
| names.scrml | 256 | the one NameSupply for emitted identifiers |
| effects.scrml | 299 | effect summaries (transitive write sets, a fixed point over the static call graph; SPEC §6.15 / §6.7.4) |
| analyze.scrml | 65762 | binder + type/edit classifier + every semantic diagnostic. `analyze` :64128 -> `analyzeLinked` :64135; `analyzeSources` :64151 (S475) |
| lower.scrml | 7243 | `lower` :5773: TypedProgram -> CoreProgram (desugar only). `hasError` :79, `lowerExpr` :483, `lowerBlock` :1087, `lowerStmt` :1093, `lowerElem` :2928, `lowerDecl` :3758, `lowerFn` :4077, `lowerServerFn` :4126 |
| check.scrml | 6954 | `checkCore` :110: Core well-formedness, the printer's precondition (rule ids C-S1…, C11, C-R1…C-R3). `checkFieldSurface` :2077, `checkRequest` :2330, `checkReadRequest` :2483, `requestSelfTrigger` :2671, `checkStar` :4214, `blockWaits` :4932, `deferForbiddenStmt` :5324 |
| print.scrml | 11511 | Core -> JS + HTML text. `printProgram` :8411, `coreRefusal` :7128 (E-BOOTSTRAP-UNSUPPORTED), `serverCtx` :6465, `requestJs` :4439, `requestSlotStmts` :4471, `routeName` :1087, `routePath` :8599, `routeJs` :8601, `calledServerFns` :8627 |
| print-server.scrml | 1098 | the server artifact: `printServer` :63 -> a `createServer(host)` factory |
| js.scrml / html.scrml | 457 / 159 | JS and HTML output trees and their one-shot printers |
| css.scrml / css-syntax.scrml / css-ingest.scrml | 606 / 1147 / 920 | CSS output tree, the ruled CSS reader, impl#1-FileAST CSS ingest (`ingestCss` :898) |
| meta.scrml | 5669 | `^{ … }` meta blocks (SPEC §22), s481/s482: phase 0 static checks, phase 1 compile-time `emit` / `emit.raw` / `reflect` through a bounded scrml interpreter over the bootstrap tree (E-META-EVAL-001), phase 2 runtime blocks. Entry `metaFiles` :82, called FIRST by `analyzeSources` so emitted markup is analyzed as source |
| emit-gate.scrml | 362 | the §22.4.1 / §22.12 attribute judge for markup a compile-time `^{}` emits (`emitAttrNameVerdict` :76); a scrml mirror of impl#1 markup-attr-allow-list.js, held equal by slice-m2/meta-s481.test.js |
| schema.scrml | 1564 | the `<schema>` body reader (§39.2: declarations, raw `CREATE TABLE` DDL, §39.3/§39.4/§39.5/§39.7 checks): `readSchemaBody` :1355; called from parse.scrml `finishSchema` :13885 |
| sql.scrml | 1426 | `?{}` SQL literal facts (kind, reads, writes) |
| url.scrml | 565 | §5.2 URL scheme reader + safe sets: `logicWriteSink` :477, `isUrlAttrName` :487, `logicCallSink` :513, `executableAttrName` :551 |
| codec.scrml | 406 | §57 wire codec, compile-time half (Core `Type` -> `WireTable`) |
| measure.scrml | 186 | Core size by node kind |
| ingest.scrml | 1445 | THROWAWAY shim: impl#1 FileAST -> Core (grades the bootstrap on the pre-§66 corpus) |
| refusals.scrml | 450 | the named-refusal table: `refusalTable` :89, `cascadeCode` :199, `relabelRefusals` :432. It only re-labels files the front end already rejects |
| elements.scrml | 287 | markup element registry (E-MARKUP-001): `isCustomElementName` :109, `isHtmlElementName` :127, `isKnownElementName` :134. Mirrors impl#1 `compiler/src/html-elements.js` |
| host-surface.scrml | 631 | `<host>` allowlist mirroring SPEC Appendix H (DRAFT): `findEntry` :99, `entryConflict` :274, `surfaceInterfaces` :302, `surfaceEntries` :342, `inertElements` :542, `surfaceDicts` :626 |
| severity.scrml | 532 | GENERATED: `severityOf` :58 from SPEC §34. Bot-owned post-merge; see "Generated files" below |

Runtime and support JS (not `.scrml`):
| file | lines | role |
|---|---:|---|
| slice-m1/runtime/runtime.js | 8837 | client runtime, copied next to the emitted output. Reactivity (`Cell` :553, `Derived` :762, `effect` :838, `effectOn` :983), the request machine (`requestOn` :1332, `requestSlot` :1372, `refetch` :1384, S475), `suspend` :1412, `waiting` :1459, tape ops, host surface (`hostCall` :2671, `hostInert` :2914), DOM (`each` :6770, `slot` :6713), codec (`encode` :7097, `decode` :7291, `CodecDefect` :6931), `call` :7768 (server call; `SERVER_CALL_DEADLINE_MS` :7713), `CSRF_COOKIE`/`CSRF_HEADER` :7927, `ScrmlTrap` :2389. The URL guard block is a verbatim copy of `compiler/src/runtime-url-guard.js` (`scripts/sync-bootstrap-url-guard.ts`) |
| slice-m1/runtime/server-runtime.js | 2680 | server runtime: `sqlText` :160, `connKey` :251, `connection` :333, `envelope` :681 (the §8.9.2 `!` envelope; Postgres uses a reserved connection), `query` :968, `sqlErrorOf` :1134 (PG and SQLite error classes), `encodeError` :1395, `failStatus` :1412, `route` :1496, `tenantGate` :1562, `server` :1624 |
| slice-codec/runtime/codec.js | 14 | wire codec runtime half |
| slice-m1/host-files.js, slice-m1/host-src.js | — | stdlib host-module copy (`copyHostFiles`) and `<host src=>` planning (`planHostSrcs`) |

## analyze.scrml anchors (65,762 lines; file order)
- Types/tables: `FieldInfo` :87, `SeqSnap` :241, `ReqSig` :288, `LocalEdit` :344, `RemoteFact` :448, `ExprType` :504, `noServerFacts` :629, `mint` :976 (the only Sym minter), `resolveLife` :2420, `typeInfos` :2683, `isEnumType` :2901, `capabilitiesDiags` :4053.
- Expression inference: `infOut` :4755, `refInf` :5059, `inferTernary` :5276, `retsInMaybe` :5507, `valInfoOf` :6004, `programFields` :6840.
- Resolver: `resolveExprs` :10183, `resolveExpr` :10202, `resolveVariant` :11144, `qualVariantValue` :16008, `strMethodNearest` :16163, `isPositionArg` :16413, `discardedArms` :16687, `resolvePropValues` :17858, `resolveFieldAt` :19568 (the write/edit classifier).
- Grants, tape methods, statements: `grantsHasEdits` :20097, `memberCall` :21571, `resolveLocalEdit` :21763 (S475 local tape edits), `resolveRemoveCall` :22029, `resolveStmt` :22982, `deferJump` :23212, `blockReference` :23596.
- Match/arm coverage: `litInfo` :24309, `coverDiags` :24853, `remoteHandled` :25033, `patName` :25384, `fallsThrough` :25847.
- S475 request / pending cells: `ReqFact` :26484, `reqSigIndex` :26682, `resolveRefetch` :26793, `resolveRequest` :26837, `resolvePending` :27045.
- Lifts/loops: `resolveForLocal` :28118, `loopChecks` :28816, `isDeferStmt` :29202, `typeLift` :29444, `planLoop` :29723; `bindValAttrs` :36539; `checkScopes` :40944; exports `exprType` :42137, `presenceTest` :42282.
- Typer (flow typing): `contribute` :43817, `lifeRead` :43892 (S475 lifecycle reads), `checkPartial` :44974, `comparatorCheck` :45484, `checkOperands` :46062, `typeCall` :47219, `arityMessage` :47525, `plainFactOf` :47959, `typeStmt` :48153, `joinPaths` :48315, `typeStmtExpr` :48488, `checkIndex` :48828, `typeLocalEdit` :49007, `typeRequest` :49646, `typeEach` :49801, `typeProgram` :49972, `typePass` :50005, `typeProgramBody` :50101, `typeFieldMarkup` :50116, `typeProgramItem` :50150, `typeFn` :50296.
- Request passes: `requestPass` :51392, `requestWarnPass` :51547, `pendingCells` :52353.
- Placement / composition / plans: `placePass` :54984, `composePass` :56180, `transportCarriers` :56278, `composeOne` :56357, `summarize` :58461, `RetFact` :59711, `noPlan` :59714, `planPass` :59757, `requestPlan` :59811, `planStmt` :60063.
- `cssPass` :61517; `linPass` :61618 (`linFrom` :62324, `linGiven` :62464, `linHandled` :62746), the `lin` single-use checker (E-LIN-*).
- S483/S484 markup-walk table (the `<template>` / `<select>` / `<svg>` / slot-context judge; one walk, render cycles settled where they close): `MkCx` :30576, `MkFault` :30596, `MkEnt` :30662, `MkTab` :30674 (the walk's table: entries by key, `n` DFS index, `stk` open walks, `md` read mode, `tr` recorded uses), `MkPassOut` :30679, `markupParseDiags` :30701 (driver; seeds the `<slot/>` table from `mkSlotTable` :33050, then calls `mkPass`), `mkRescued` :30748, `mkSiteKey` :30826, `mkPass` :30858 (one keyed walk per declaration, `mkDeclWalked` :31900), `mkNodes` :30968, `mkRootNodes` :30990, `mkNode` :31088, `mkMetaRun` :31115, `mkInertMeta` :31136, `mkRawNode` :31181, `mkElem` :31282 (an element in a context; dispatches to `mkElemAt` :31439), `mkBranch` :31327, `mkCarryRoot` :31359, `mkBoundEncIn` :31491 / `mkEncKids` :31536 (S484: a bound-`encoding` `annotation-xml`'s children judged in both the MathML and HTML positions, each walk keyed by (children, context, place)), `mkOwnKids` :31660, `mkSlotKids` :31840, `mkUseBody` :31891, `mkOpen` :32001, `mkSettle` :32113, `mkFail` :32552, `mkTabNew` :32706, `mkFaultsOnceAt` :32828.
- Self-mount / reach (S483 rule: a use of a declaration inside its own render, unconditional on every path, is E-DECL-RENDER-CYCLE-USE): `starThroughPass` :34517, `MountHop` :35209, `DeclReach` :35213 (analyze's own: `{ decl, to, how, tags }`; lower.scrml has a DIFFERENT `DeclReach`, see the lower anchors), `MountWalk` :35219, `SlotInfo` :35224, `selfMountPass` :35227 (builds a `DeclMounts` per declaration with `mountWalk`, then `reachTable` and `mountCycle`; called from `analyze`'s driver after `fileScopePass`/`invReachPass`/`txRulesPass`), `mountWalk` :35307, `reachTable` :35557, `mountCycle` :35612.
- Validator pass and gated forms (§55.5.2 E-VALIDATOR-DEAD; §55.17.3 gated forms; the compiler adds `novalidate` to a `<form>` carrying lowered attributes): `GateInfo` :671, `ValPass` :64705, `validatorPass` :64708 (called from the bound-tables stage of `analyze`), `gatesIn` :64974 / `elemBound` :65005 / `nodesBound` :65023 (the names a gated form's controls bind), `formsIn` :65245 (the `<form>`s that get `novalidate`), `CarryCx` :65196, `declMarkup` :65230, `nodesCarry` :65287, `elemCarries` :65313, `intoDecl` :65367 (step into a declaration's renders: clears the slot owner, marks `seen`), `slotCarries` :65371, `declRendersOnce` :65382 (a declaration's markup, once per path; `[]` when already `seen`).
- Driver: `analyze` :64128.

## lower.scrml gate-reach anchors (S483/S484: validity gates through uses; 7,243 lines)
`gateDecls` :5890 (calls `declReaches`, owns the `UseMemo`), `DeclReach` :6102 (lower's: `{ id, cyc, starFree, mountFree }`; NOT analyze's), `FieldMemo` :6103, `KidMemo` :6104, `UseMemo` :6105, `FieldsOut` :6106, `declReaches` :6133 (s484: no transitive closure; strongly connected components by `sccs` :6218, an iterative Tarjan walk; `cyc` is the component), `mountPeeled` :6388, `viewRefs` :6418, `useKey` :6466 (the memo key: the members of `seen` in the same component as `d`), `reachAt` :6478 (id-sorted lookup), `addFields` :6513, `instFields` :6565, `starFields` :6582, `useFields` :6595, `starFree` :6616, `noMemo` :6659. Timing guards that pin the cost: slice-m4 `lower-dense-reach-s484`, `lower-star-fans-s484`, `lower-usekey-s484`.

## print.scrml slot-namespace anchors (S483/S484)
`withSlotKeyed` :1952, `slotFillJs` :1961 (a `<slot/>` site's fill; slot content printed once per reachable (use, context)), `dynEncoding` :2016 / `boundValueIf` :2027 / `elChildNsSet` :2041 (S484: a bound `annotation-xml` `encoding=`; children built in both contexts, chosen at run time), `DeclNs` :2196, `declNsUses` :2221, `SlotNs` :2351, `nsSites` :2265, `slotNsTable` :2368 (a per-print table over (decl, ns, depth); a server context skips it). Not on main at b3b9b79d2: PR #2199 (template-hole inert handling: `inertHoles`, `Hole.inert`) is open; `grep -n inertHoles compiler/self-host-v2/print.scrml` finds nothing.

## parse.scrml anchors (17,628 lines)
`parseAssign` :614, `parseTernary` :645, `parseArmBody` :2134, `parseArmBlock` :2226, `parsePrimary` :2939, `parseKeywordPrimary` :3767, `parseBlock` :3924, `parseStmt` :4547, `parseDepItem` :4909,
`parseForDecls` :6392, `parseDeclarator` :6410, `parseFail` :7402, `parseLogicItems` :8816, `parseFn` :9947, `parseAttrValue` :10316, `parseCodeRun` :12308, `parseMarkupNode` :14921,
`isRequestBody` :15211 / `finishRequest` :15219 / `requestBody` :15231 (S475 `<request>`), `parseDeclBody` :15553, `parseDeclChild` :15597, `parseMarkupItems` :15626, `parseMarkupItem` :15690, `parseFile` :17567.

## S475 surface (fa0e875b4..f92d1a8fb, PRs #1744–#1812)
- `<request>` (§6.7.7) and pending cells (§13.9): parse (`ARequest`), analyze (`resolveRequest`, `typeRequest`, `requestPass`, `pendingCells`), Core `View.Request` + `RequestState` + `ReqClass` (READ requests abort a superseded transport; WRITE requests are discarded), check C-R1…C-R3, print `requestJs`, runtime `requestOn` / `refetch`. `<#id>` reads + `refetch()`. W-REQUEST-ID-UNREFERENCEABLE.
- Lifecycle types `(A to B)` / `(not to T)`: read rule E-TYPE-001 + write contract (`resolveLife`, `lifeRead`).
- Client `!` transport: every client `!` fn that `?`-propagates a server call is a transport carrier (`transportCarriers`); §19.9.5 literal carriers.
- Postgres `!` envelopes: reserved connection per envelope, PG error classes (`sqlErrorOf`), statement savepoint for a site-handled `?{}`; E-TX-FAIL-AFTER-COMMIT.
- `.scrml` namespace import (`parseFileNs`, `nsMember`); local tape edits are grant-checked (`resolveLocalEdit`); `<optgroup>` nesting refusal; value-`if` with object-literal arm; Partial/OneOf member judging (`checkPartial`).
- scrml-boot output hardening: race-free `-o` writes, hard-link-safe outputs (`OutDirError` in scripts/scrml-boot.ts :781).

## S476-S483 surface (f92d1a8fb..fa24c93bb; 304 first-parent merges; from commit subjects, not re-run)
- Syntax migration: statements end with `;` and arm `,` (Track M step 2; the self-host sources were migrated and `while` removed; `scrml fix --loop-interim`). Conformance cases were migrated to the required `;` (S478).
- S476: `<page>` inside `<program>` (§40.8); in-place edit of a local tape (`slice-m4/tape-inplace-s476`).
- S477: bounded-length tapes + `insert` (O36; E-WRITE-INVARIANT-RT; `tape-bounds-s477`, `tape-forms-s477`); nested function declarations (§7.3.1); `<program kind="tool">` (§64); pending-cell residue; compile time made near-linear (2,720-line app 16.6 s -> 1.0 s; S480 `compile-scaling-fn-count-s480.probe.js`).
- S478: `<schema>` reader (schema.scrml, §39) incl. raw DDL; `<channel>` (§38) parse/analyze/serve with op-based sync; `<endpoint>` (§61); function types/values and block-bodied lambdas; refinement runtime checks (§53.4.5); destructuring; `print`/`println` (§20.7); `?.` (§42.3.6); E-TYPE-046; duration literals, `debounced=`/`throttled=`, `<onIdle>`; re-export forms and import-cycle reporting (§21.4).
- S479: timed engine + `<onIdle>` watchdog; file-scope `let` and per-artifact file-scope initializers; E-PAGE-DUPLICATE, E-MATCH-FOR-REQUIRED, E-TYPE-024; server copy of a waiting helper; channel `__seen`/`__refused`/backoff/trusted-proxies.
- S480: W-UNUSED-BINDING lint; bootstrap build mode (item 10); census cheap wins (`??`, bare `@.`, `is .Variant`, `class:`); trap unit is the effect; statement-arm lift; tool initializers; E-ENDPOINT-ATTR-INVALID.
- S481-S482: `^{}` meta phases 0-2 (meta.scrml, emit-gate.scrml); `|` arm-pattern alternation (§18.2); markup values; `as` adjacency ruling; keyword-named members; RCDATA `${}`; client artifact tree-shaken to client-run functions (§12.2 T6); host calls unproven under the §6.7.4 no-write rule + effect run cap; `value-no-write`, `write-only-secret`; variant colons deprecated.
- S483: `body-cell-server-only-s483`; §66.13.5 invariant rules 2/6/7 landed in SPEC (#2120) with 7 conformance cases pinned in the `host-global` CI job because impl#1 cannot parse them.
- SPEC section anchors moved: SPEC.md is 58,239 lines at b3b9b79d2. Headings: §22 :28270, §34 :31611, §49 (Loops, an H1 `# §49.`) :40240, §66 :53196, §67 :57240, §68 :57703. SPEC-INDEX ranges matched these at b3b9b79d2 (bot-regenerated); trust `grep -n '^## N\.' compiler/SPEC.md` (§49: `grep -n '^# §49' compiler/SPEC.md`).

## S483 (post-refresh) - S484 surface (fa24c93bb..b3b9b79d2; 467 commits, ~46 non-bot merges; from commit subjects and code comments, tests not re-run)
- analyze (#2162, #2170, #2166, #2175): the markup walk memoizes its per-use unfold and slot lookups (keyed on the walked element, not the `-1` wrapper); slot content is judged in every context its `<slot/>` sites reach (incl. `<match>` arm sites); a recursive template's fault is reported once per use. #2175 (s484-analyze-unfold) removed the depth cut: render cycles are settled per cycle as least fixed points over a finite lattice (`MkTab`/`MkEnt`, `mkSettle`), a rescued report's site is chosen by an order-free key (`mkSiteKey`, `mkRescued`), report text is built once. `mkRoot`/`mkRootAt` lost their `depth` parameter.
- analyze (#2139, #2155, #2149, #2153): S483 rule 2 `selfMountPass` (E-DECL-RENDER-CYCLE-USE); derived-cycle, bare-sibling-derived follow-ups.
- print (#2160, #2167, #2176): slot context as a per-print table; nested keyed slot fills printed once per (use, context) (linear in nesting); #2176 bound `annotation-xml` encoding (`dynEncoding`) paired with analyze `mkEncKids` (SPEC §24.5 amended in S484: children are built in both positions). #2199 (template holes inert) not merged.
- lower (#2168, #2178, #2185, #2192, #2196): the gate's reach through a use is memoized (`useFields`, `UseMemo`); skips/stores of the memo, kid memo keyed by declaration, `declReaches` now Tarjan SCC (see the lower anchors). Pure performance; Core output pinned equal to main's by the s484 tests.
- scripts/scrml-boot.ts (#2190): see Build, "The stack".
- Test bundle cache (#2179, #2180): see Build, "Bundle cache".
- tools: `scripts/state.ts` `headingMarkerDrift` pairs each heading with its OWN marker (drift now 0 at b3b9b79d2; it was 155 at fa24c93bb); `parseGapMarkers` :132 is the ONE `@gap` marker parser, now also read by `scripts/windows-ratchet.ts` (`gapStatuses`, via `parseGapMarkers`); the pins live in compiler/tests/unit/marker-parser-pins.test.js. The Windows ratchet baseline now ties each entry to a gap that is not closed (open-class, carried or nominal), not only an open one.
- SPEC: §24.5 annotation-xml amendment; root `package.json`: `marked` pinned to 18.2.0 (was ^14.1.3, #2140).
- S483 spec/tests added by the same window: §66.13.5 invariant lanes 2/3 (`invariant-write-s483`, `invariant-r1/r2-s483`), host-render-request (#2123, `host-render-request-s483.test.js`), trapping-construct init, dropped-value trap, Q15b pure marker; browser (Chromium) pins now in compiler/tests/browser/*-chromium-s483/s484.browser.test.js (13 files added).

## Build
- `scripts/scrml-boot.ts` (1,826 lines). `bun run boot:compile <file.scrml> [--output-dir d] [--format pretty|line] [--columns bytes] [--rebuild]`; `bun run boot:dev <file.scrml> [--port n]`.
  Output: `index.html`, `program.client.js`, `scrml-runtime.js`; plus `program.server.js` + `scrml-server-runtime.js` when the client calls server fns; `_scrml/<module>/<file>` for stdlib host files.
  `<dir>/.scrml-boot-manifest.json` records the files each build wrote; the next build deletes only those. Exit codes: 0 clean, 1 an Error diagnostic or printer refusal, 2 usage error / refused output dir / crash.
- Bundle cache (s484-test-bundle-cache; slice-m1/bundle-cache.js, 751 lines; slice-m1/bundle-build-child.js): a content-keyed DISK cache of the built bootstrap chunks, shared by scrml-boot AND the test harness (`buildBundleChunks` in slice-m1/harness.js goes through `cachedBundleChunks`). Directory (`cacheDir()` :139): `$SCRML_BOOT_CACHE_DIR`, else `$XDG_CACHE_HOME/scrml/boot-bundle`, else `~/.cache/scrml/boot-bundle`. The key (`bundleKey` :203; files `keyFiles` :179, code part `codeHash` :211) hashes: CACHE_FORMAT, the bun version, package.json + bun.lock, the bundle path + ordered module list, the bundle and every listed module, EVERY `compiler/self-host-v2/*.scrml`, all of `compiler/src/`, `compiler/native-parser/`, `compiler/runtime/`, the harness + cache + `scripts/lint-duplicate-fn.js` code, repo-root `scrml.toml`, and the env in `KEY_ENV` (`SCRML_STRICT_BOUNDARY`). A stored build runs in a fresh child process (`bundle-build-child.js`) that hashes before loading impl#1; builds that fail the store guards are used but not stored; a refused build leaves a `<key>.nocache` marker. Measured by its author (S484): a slice-m2 bundle build ~55 s and ~2.2 GB RSS, evaluating stored chunks ~70 ms. Tests: slice-m1/bundle-cache.test.js.
- The stack (s484-boot-stack, scripts/scrml-boot.ts header :66 and "The stack" :1572): run as a command, scrml-boot relaunches itself once in a child with a 1 GiB stack (`RLIMIT_STACK` + `BUN_JSC_maxPerThreadStackUsage`); `SCRML_BOOT_STACK_MB` sets it (default 1024, max 2048; 0 = no relaunch, the way to debug under `bun --inspect`). Not on Windows; under a finite `ulimit -v` the stack is raised only past a size floor. The hidden first argument `--scrml-boot-stack-child=<pid>` marks the child. Test: slice-m4/scrml-boot-stack-s484.test.js.
- Module lists: `MODULES` (slice-m1/harness.js :26) and `M2_MODULES` (slice-m2/harness.js :9; it spreads `MODULES`, then adds lex, severity, elements, ast, host-surface, css-syntax, sql, parse, link, emit-gate, meta, effects, analyze, lower, refusals). `bundleInputFiles` hands impl#1 the bundle entry + every listed module. NOTE: schema.scrml (imported by parse.scrml) and css/ingest modules are NOT in either list; impl#1 follows imports to files the list does not name (bundle-cache.js says elements/host-surface/schema land in the chunks, which is why EVERY self-host-v2 `.scrml` is in the cache key; `uncoveredChunks` :729 refuses to store a build that emitted a chunk for a source outside the key), so an imported module works unlisted, but add a new top-level module to the list for clarity. `buildBundleChunks` also runs the file-scope name-collision lint (E-SCOPE-010, s479) before impl#1 compiles.
- `lsp-boot/` (`server.ts`, `diagnostics.ts`, `worker.ts`; `bun run lsp:boot`): a diagnostics-only language server over the bootstrap.

## Tests (outside the bunfig root, so a plain `bun test` does NOT run them)
CI `slices` job (`.github/workflows/ci.yml` :538, bun 1.4.3; `GROUPS` in scripts/ci-slices.ts :38), a 2-leg matrix that runs `bun scripts/ci-slices.ts run <i>/2` (S480): slice-m4 is split with `bun test --shard` balanced by scripts/ci-test-timings.json; every other group runs whole in one leg (`GROUPS`: the two lints, slice-m1, slice-m2, slice-m1 with SLICE_CORE=lowered, slice-m3, slice-codec, e2e-render-map). `bun scripts/ci-slices.ts plan <N>` prints the deal. The groups, as commands:
```
bun scripts/lint-no-default-arm.js
bun scripts/lint-duplicate-fn.js
bun test ./compiler/self-host-v2/slice-m1/
bun test ./compiler/self-host-v2/slice-m2/
SLICE_CORE=lowered bun test ./compiler/self-host-v2/slice-m1/
bun test ./compiler/self-host-v2/slice-m3/
bun test ./compiler/self-host-v2/slice-m4/
bun test ./compiler/self-host-v2/slice-codec/
bun test compiler/tests/e2e-render-map/
```
CI `postgres-live` job (:716, a postgres:18 service; required through `gate` since #1791) runs `slice-m4/{pg-envelope,sql-error-pg,statement-savepoint-pg}-s475.test.js` with `SCRML_TEST_PG_URL` + `SCRML_TEST_PG_REAL=1`, and fails if any test skipped.
- slice-m1 (13 test files, incl. bundle-cache.test.js; S481 adds `hold-body.runtime.test.js`): Core + printer + runtime oracle (hand-built Core `.core.scrml`); `request.core.test.js`, `request.runtime.test.js` (S475).
- slice-m2 (14; S478-S481 add `refinement-s478`, `meta-s481`; helpers `no-unused-lint.js`, `scaffold-cells.js`): front end (`parse.test.js`, `front.test.js`, `lower.test.js`, `typer*.test.js`); `harness.js` `loadM2()`.
- slice-m3 (5): CSS / ingest; the css oracle drives puppeteer (Chromium).
- slice-m4 (319; 353 bootstrap test files in all): language features by topic, the session in the suffix (`-s469` … `-s484`; newest `scrml-boot-stack-s484`, `lower-usekey-s484`, `lower-dense-reach-s484`, `lower-star-fans-s484`, `analyze-unfold-depth-s484`, `annotation-xml-dynamic-encoding-s484`; 25 files carry `-s483`). `acceptance.test.js` grades `acceptance/**` and holds a `STATUS` map (relDir -> [bucket, codes]). A new acceptance case needs a row there. Chromium tests are gated on `SCRML_CHROMIUM` / `SCRML_BROWSER_TESTS`.
- slice-codec (2): `codec.test.js`, `cross-impl.test.js`.
- `acceptance/<category>/<case>/{case.scrml, expected.json}`: 286 cases in 27 categories (S479+: `tapes/join-primitives`, `tapes/neg-join-struct` replaced `tapes/neg-join-int`) (arms control-flow css db-body db-cells display envelope grants guess imports interp lin loop loop-value match o61 opener parse positions request security strings tapes templates termination toenum variants). `neg-*` cases must be refused.
- Single test: `bun test compiler/self-host-v2/slice-m4/<file>.test.js`.

## Conformance probe (figures from docs/bootstrap-conformance.md at b3b9b79d2; not re-executed)
`scripts/bootstrap-conformance.ts` runs every `conformance/cases/**` case through the pure bootstrap (the front end for codes; printer + runtime in happy-dom for the runtime half).
| bucket | cases |
|---|---:|
| attempted | 2039 |
| PASS | 917 (45.0%; 19 vacuous, 898 non-vacuous) |
| CODES-ONLY | 0 |
| FAIL | 3 (1 needs a code the bootstrap never emits; 2 answer wrong) |
| NOT-TWINNED | 628 |
| UNSUPPORTED | 491 (all bootstrap-unsupported) |
| LEGACY / CRASH / INVALID | 0 / 0 / 0 |
Graded = 920, of which 917 hold (99.7%); the runtime half ran for 309 cases. Legacy-dialect cases graded on a generated §66 twin: 924 (PASS 552 · FAIL 3 · UNSUPPORTED 369). At fa24c93bb the table read 851 PASS of 854 graded; at f92d1a8fb 302 PASS of 545 graded (55.4%) over 1,827 attempted.
The table above is a copy of the committed bot-owned `docs/bootstrap-conformance.md` (2039 of 2039 attempted; `find conformance/cases -name expected.json` counts 2,039 at b3b9b79d2, so the report matches HEAD).
Flags: `--filter <substr>`, `--cases <dir>`, `--json <path>`, `--write` (regenerates the report), `--check`, `--ratchet`. Twins come from `compiler/src/commands/fix-s66.js`; per-case `dialect.s66` overrides.

## Generated files (bot-owned post-merge since S474)
`.github/workflows/generated-regen.yml` regenerates on main after each merge: severity.scrml -> SPEC-INDEX -> bootstrap-spec-coverage totals -> docs/generated/* -> bootstrap-conformance.md -> FACTS.md. PRs commit sources only.
- `severity.scrml`: run `bun scripts/gen-bootstrap-severity.ts` only when `slice-m4/severity.test.js` fails (an answer changed). A new code literal anywhere in the bootstrap makes the file stale. The bot fixes byte drift that changes no answer.
- `docs/bootstrap-spec-coverage.md`: hand-written rows (BUILT / PARTIAL / REFUSED-LOUD / DEFERRED-RULED / N/A / SILENT-* / UNVERIFIED) + bot totals. Gate `scripts/spec-coverage-check.ts` (run at S485: 1,117 rows, 46 SILENT, 4 warnings, 0 violations; the warnings are rows citing a gap whose marker is `status=resolved` while the row still says PARTIAL: lines 234 (§6.13), 260 (§7.6), 277 (§8.1.3), 1398 (§64)). Bot totals block in the file at b3b9b79d2: 1,117 rows (BUILT 329, PARTIAL 164, REFUSED-LOUD 288, DEFERRED-RULED 59, N/A 222, SILENT-ACCEPT 15, SILENT-ABSENT 31, UNVERIFIED 9); 46 SILENT rows, all carrying a gap id.

## If you need to change X, look at Y
| task | where |
|---|---|
| add a diagnostic code | SPEC §34 row (+ SPEC-INDEX) unless bootstrap-only; emit it in parse.scrml (syntax), analyze.scrml (names/types/flow/lin/placement), check.scrml (Core invariant) or print*.scrml `coreRefusal` (printer-only); an acceptance case; severity.scrml if `severity.test.js` fails |
| add a parser construct | lex.scrml (a new token class only); parse.scrml (`parseStmt` / `parsePrimary` / `parseMarkupItem` / `parseDeclChild` / `parseAttrValue`) + a node in ast.scrml; then analyze + lower must handle it (totality makes a missing arm a compile error) |
| add a lowering / Core node | lower.scrml; the variant in core.scrml + `kids` (walk.scrml) + measure.scrml + a printer arm (print.scrml) + a check rule (check.scrml); run `SLICE_CORE=lowered bun test slice-m1` |
| change emitted JS/HTML | print.scrml (client), print-server.scrml (server), js.scrml / html.scrml; runtime behaviour in slice-m1/runtime/{runtime,server-runtime}.js |
| change type checking | analyze.scrml typer (`contribute` :43817 .. `typeFn` :50296); inference (`infOut` :4755 .. `valInfoOf` :6004) |
| change the markup walk (`<template>` / `<select>` / `<svg>` / slot-context faults, `annotation-xml` encodings) | analyze `markupParseDiags` :30701 -> `mkPass` :30858 -> `mkElem` :31282 / `mkElemAt` :31439; walk table `MkTab` :30674; `mkEncKids` :31536; print `dynEncoding` :2016, `slotNsTable` :2368; slice-m4/analyze-unfold-depth-s484, annotation-xml-dynamic-encoding-s484, slot-ns-per-context-s483 |
| change the self-mount rule (E-DECL-RENDER-CYCLE-USE) | analyze `selfMountPass` :35227, `mountWalk` :35307, `reachTable` :35557, `mountCycle` :35612; slice-m4/render-cycle-s483 |
| change validators / `novalidate` / gated forms | analyze `validatorPass` :64708, `gatesIn` :64974, `formsIn` :65245, `elemBound` :65005, `elemCarries` :65313, `intoDecl` :65367, `declRendersOnce` :65382 |
| change validity-gate reach / lower cost | lower `gateDecls` :5890, `declReaches` :6133, `sccs` :6218, `useKey` :6466, `useFields` :6595; lower's `DeclReach` is not analyze's |
| change `<request>` / pending cells | analyze `resolveRequest` / `typeRequest` / `requestPass` / `pendingCells` / `requestPlan`; core `View.Request`; check `checkRequest`; print `requestJs`; runtime `requestOn`; slice-m1/request.*.test.js, slice-m4/request-*-s475, pending-cells-s475 |
| change lifecycle `(A to B)` rules | analyze `resolveLife` :2420, `lifeRead` :43892; slice-m4/lifecycle-*-s475 |
| change write / grant / edit rules | analyze `resolveFieldAt` :19568, `grantsHasEdits` :20097, `memberCall` :21571, `resolveLocalEdit` :21763; effects.scrml |
| change match/arm coverage | analyze `litInfo` :24309 .. `fallsThrough` :25847; parse `parseArmBody` :2134 |
| change server fns / SQL / envelopes | analyze `placePass` :54984, `composePass` :56180, `transportCarriers` :56278; sql.scrml; print-server.scrml; server-runtime.js `envelope` / `query` / `sqlErrorOf`; slice-m4/server-*, pg-*-s475 |
| change `lin` | analyze `linPass` :61618 .. `linHandled` :62746; acceptance/lin/ |
| change CSS | css-syntax.scrml, css-ingest.scrml, css.scrml, analyze `cssPass` :61517 |
| change URL / executable sinks | url.scrml + runtime.js guard block (`scripts/sync-bootstrap-url-guard.ts`); host-surface.scrml |
| add a conformance case | `conformance/cases/<category>/<id>/{case.scrml, expected.json}`; `bun scripts/bootstrap-conformance.ts --filter <id>` |
| add an acceptance case | `compiler/self-host-v2/acceptance/<category>/<case>/` + a `STATUS` row in slice-m4/acceptance.test.js |
| impl#1 twin of a bootstrap rule | `compiler/src/` (type-system.ts …). impl#1 changes need authorization: the bootstrap build, Bryan's tools, or Peter |

## impl#1 surfaces the bootstrap work leans on (carried from the S473 section, re-checked at f92d1a8fb)
- `scripts/bootstrap-conformance.ts` counts vacuous passes separately ("Non-vacuous holds" in docs/bootstrap-conformance.md).
- `scripts/scrml-boot.ts` plans the `<host src=>` modules the client artifact imports (`planHostSrcs`, slice-m1/host-src.js) and imports impl#1's ONE static-serve policy (`compiler/src/static-serve-policy.js`, §47.13) for `dev`.
- Claim gates: `scripts/claim-gate.js` (C1, every public scrml fence compiles; `docs/articles` is on the surface) + `scripts/claim-gate-c2.js` (C2, a repo-derived number must cite docs/FACTS.md or carry `<!-- claim: not-derived -->`); surface list `scripts/claim-gate-surface.js`.
- Windows ratchet: `scripts/windows-ratchet.ts` (validate | judge | retry-list | report), baseline `.github/windows-baseline.json` (each entry ties to an open gap), required through `gate`.
- impl#1 S473 changes still present: `compiler/src/codegen/server-navigate.ts` (server `navigate()` = `_scrml_server_navigate`; 204 + `X-Scrml-Navigate` for the fetch wrapper), `navigate()` inside `transaction {}` = E-TRANSACTION-CONTROL-FLOW (validators/lint-transaction.ts), type-system.ts `routeEntryAt` :11131.

## Section audit (S485 refresh at b3b9b79d2, incremental over fa24c93bb)
Refreshed: every `symbol :N` (script re-resolve), per-file line counts, runtime line counts, scrml-boot line count, test counts, conformance table, spec-coverage totals, SPEC heading anchors, Build (bundle cache, stack relaunch). Added: analyze markup-walk / self-mount / validator-pass anchors, lower gate-reach anchors, print slot-namespace anchors, "S483 (post-refresh) - S484 surface", four change-X rows. Executed at S485: `scripts/state.ts --check`, `scripts/facts.ts --check`, `scripts/spec-coverage-check.ts`. Not re-executed: conformance probe, slice suites, any build.

### Section audit (S483 refresh at fa24c93bb)
Every section was refreshed for line anchors, counts and CI line numbers; added: meta/schema/emit-gate rows, "S476-S483 surface", sharded-CI description, conformance table (bot report copy).

### Section audit (pre-f92d1a8fb bootstrap.map.md → the f92d1a8fb file)
| old section | disposition |
|---|---|
| What it is | refreshed |
| Module roles (lines at d139f747c) | refreshed (line counts + entry anchors re-grepped at f92d1a8fb; runtime/support JS table added) |
| analyze.scrml anchors | refreshed (every anchor re-grepped; S475 request/lifecycle/transport/local-edit anchors added) |
| parse.scrml anchors | refreshed |
| S473 modules and gates | refreshed into "Module roles" (refusals/elements/host-surface/host-files/host-src rows) and "Tests" (lint-duplicate-fn, s472/s473 tests by suffix) |
| Build | refreshed |
| Tests | refreshed (counts re-taken; postgres-live job added) |
| Conformance probe | refreshed (executed at f92d1a8fb) |
| S473 gates and tooling around the bootstrap | spec-coverage → "Generated files"; the rest carried in "impl#1 surfaces the bootstrap work leans on" |
| If you need to change X, look at Y | refreshed (anchors re-grepped; request/lifecycle/envelope rows added) and mirrored in primary.map.md Task-Shape Routing |
| Tags, Links | replaced |

## Tags
#scrml #map #bootstrap #self-host-v2 #impl2 #analyze #parse #lower #conformance #request #s475 #s483 #s484 #meta #schema #markup-walk #bundle-cache

## Links
- [primary.map.md](./primary.map.md)
- [structure.map.md](./structure.map.md)
- [test.map.md](./test.map.md)
- [build.map.md](./build.map.md)
- [error.map.md](./error.map.md)
- [master-list.md](../../master-list.md)
- [pa.md](../../pa.md)
- [bootstrap-conformance.md](../../docs/bootstrap-conformance.md)
