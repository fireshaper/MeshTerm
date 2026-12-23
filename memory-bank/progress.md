# MeshTerm — Progress

Updated after every phase. Newest phase at the bottom.

## Changes agreed before Phase 0 (2026-10-19)

- Clarifying questions on the plan were answered. The answers are recorded in the "Confirmed decisions" section of `implementation-plan.md` and in `DECISIONS.md`.
- Workflow: stop after every phase and report; update this file after each phase; commit only when asked.
- The user asked to start Phase 1. Phase 0 is a prerequisite, so both were done before stopping (user's choice).

## Phase 0: Repository and tooling (done 2026-10-19)

- **0.1:** `git init` (branch `main`, nothing committed). Root `package.json` (private, `engines.node >=24`), `.nvmrc` (24), `pnpm-workspace.yaml`, `.npmrc`, `.gitignore`. Packages: `@meshterm/server`, `@meshterm/web`, `@meshterm/shared`, `@meshterm/fake-node`.
  - **Environment finding:** the repo was first on G: (exFAT, no symlinks), which needed a hoisted-linker + path-alias workaround. See "Project move" below.
- **0.2:** `tsconfig.base.json` (strict, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, ES2023, NodeNext), per-package `tsconfig.json`, and `pnpm typecheck`. Verified it fails on an implicit `any`.
- **0.3:** ESLint 9 flat config (typescript-eslint `strictTypeChecked`, React + hooks rules for `apps/web` only, Prettier compat) and Prettier. Verified lint fails on an unused variable. `pnpm format` also normalized whitespace and table alignment in the existing Markdown docs.
- **0.4:** Vitest 5 with root `projects` plus per-package configs; `test`, `test:unit`, `test:int`. Verified single-test (`pnpm test -t`) and per-package (`--filter`) runs.
- **0.5:** Stylelint guard. Verified `color: #fff` fails in `apps/web/src` and passes in `themes/default/`.
- **0.6:** `memory-bank/architecture.md` and `DECISIONS.md` created; the commands section was added to `CLAUDE.md`. The docs were already in `memory-bank/`.

Pinned tool versions: TypeScript 6.0.3, ESLint 9.39.5, typescript-eslint 8.71.2, Vitest 5.0.5, Vite 8.3.4, Prettier 3.9.10, Stylelint 17.16.0, Zod 4.6.7.

## Phase 1: Shared contracts (done 2026-10-19)

- **1.1:** `packages/shared/src/config.ts`: `parseConfig(env)` with defaults and `ConfigError` listing every bad field. 12 tests.
- **1.2:** `packages/shared/src/domain.ts`: `ConnectionState`, `Connection`, `MeshNode`, `Channel` (PSK stripped), `Message` (with `peer`, nullable `status`), `MessageStatus`, plus helpers. Fixtures are in `fixtures.ts`. 13 tests.
- **1.3:** `packages/shared/src/ws.ts`: `ClientMessage` (`subscribe`) and the `ServerMessage` union (`snapshot`, `connection.state`, `node.upsert`, `message.new`, `message.status`, `error`). 11 tests.

State at the end of Phase 1: `pnpm typecheck`, `pnpm lint`, `pnpm format:check` and `pnpm test` (39 tests) are all green.

## Project move to C: (2026-10-19, between Phase 1 and Phase 2)

- The user moved the repo to `C:\Projects\MeshTerm` (NTFS). The exFAT workaround was removed: default pnpm linker, `workspace:*` deps on `@meshterm/shared` (server, web, fake-node), no tsconfig `paths` or Vitest aliases, and `@types/node` dropped from shared/web.
- Verified: a cross-package import resolves in `tsc` and Vitest. `typecheck`, `lint`, `format:check` and `test` (39) are green.

## Phase 2: FakeNode test double (done 2026-10-19)

- **2.1:** `@meshtastic/protobufs` pinned to `jsr:2.8.1` (newest; npm only has 2.8.0) plus `@bufbuild/protobuf` 2.16.0. `src/codec.ts` encodes and decodes `ToRadio`/`FromRadio`. The round-trip test for the `my_info` node number passes.
- **2.2:** `src/framing.ts` (`encodeFrame`, `StreamFramer`) and the `FakeNode` TCP server (port 0 = free port, ordered inbound log). Tests: a frame split across three writes logs one message, and garbage followed by a frame logs one message.
- **2.3:** JSON scenarios (`default`, `busy`) parsed with proto-JSON. The `want_config_id` reply follows the firmware's PhoneAPI order (a deviation from the plan's listed order; see DECISIONS) and ends with the matching `config_complete_id`. Swapping scenarios changes the node count (4 → 8).
- **2.4:** `injectText`, `injectNodeInfo` (as a `NODEINFO_APP` packet), `setAckMode` (`ack`/`nak`/`silent`, optional delay; every inbound packet also gets a `queueStatus`), `reboot(downMs)` (refused at 100 ms, accepted at 700 ms), `stop()`. One or more tests per method.
- **2.5:** `src/audit.ts` classifies the inbound log. Handshake + heartbeat = 0 transmits; adding a text packet = 1.

State at the end of Phase 2: `typecheck`, `lint`, `format:check` and `test` (68 tests; 30 in fake-node, stable over 5 repeated runs) are green.

Notes for Phase 3: the codec and framer currently live in `fake-node`. Step 3.1/3.2 should first check whether `@meshtastic/transport-node` offers a clean bytes-in, frames-out interface. If not, reuse this framer (and move it to a shared protocol module) rather than writing a second one.

## Phase 3: Transport layer (done 2026-10-19)

- **3.1:** Evaluated `@meshtastic/transport-node` 0.0.2 and `@meshtastic/core` 2.6.7 and rejected both (stale; bundle an older protobufs copy; core's framer has no >512 resync, stalls on a stray `0x94` and drops valid payloads containing `0x94 0xC3`; GPL-3.0). Moved the codec and framer into a new **`@meshterm/protocol`** package, which is now the only place protobufs are pinned and imported. Defined the `Transport` interface and the reusable `describeTransportContract` suite, plus `MockPeer`/`MockTransport`. The contract passes against the mock.
- **3.2:** `TcpTransport` with connect timeout, TCP keepalive and no-delay. New config `MESHTERM_CONNECT_TIMEOUT_MS` (10 s) and `MESHTERM_TCP_KEEPALIVE_MS` (15 s). The contract passes against FakeNode over real TCP. The framer now **drops zero-length frames** (was: decoded as empty), and a length-600 header followed by a valid frame is covered. FakeNode gained `sendFromRadio()` and `dropClients()`.
- **3.3:** `Heartbeat` (default 60 s, unchanged). With faked intervals against FakeNode: 0 before the interval, 1 after one, 3 after three, none after `disconnect()`, and it stops when the node drops the link.

State at the end of Phase 3: `typecheck`, `lint`, `format:check` and `test` (89 tests) are green; the server and fake-node suites were stable over 5 repeated runs.

Notes for Phase 4: create a new transport per connection attempt (they are single-use) and treat `close` as the failure signal. A failed `connect()` only rejects. Start `Heartbeat` on reaching `connected` and stop it on any exit.

## Phase 4: NodeConnection state machine (done 2026-10-19)

- **4.1:** `Clock`/`FakeClock` and an injectable random source. `ConnectionStateMachine` with an `ALLOWED_TRANSITIONS` table. A table-driven test covers all 11 allowed transitions (one event each) and all 14 forbidden ones (throw, no event).
- **4.2:** `NodeConnection`: a new transport per attempt, a random nonce (skips 0 and the firmware's special 69420/69421), the handshake buffered into a pending model, connected only on a _matching_ `config_complete_id`, and a config timeout (new `MESHTERM_CONFIG_TIMEOUT_MS`, 30 s) → reconnecting. Against FakeNode: the `default` scenario gives 4 nodes, channels [0, 1] and `0xa1b2c3d4`; `busy` gives 8 nodes. In "wrong id" mode it stays configuring until the timeout, then reconnects. FakeNode gained `setConfigCompleteMode`; MockPeer gained `onReceive`.
- **4.3:** ±20 % jitter backoff capped at 60 s. With random = 0.5: 2, 4, 8, 16, 32, 60, 60 s. Still retrying after 25 failures. `stop()` cancels the pending retry. The delay resets to 2 s after a successful connection. `Heartbeat` moved onto the injectable clock.
- **4.4:** `reboot-recovery.int.test.ts`: connected → `reboot(1000)` → reconnecting, (failed connecting/reconnecting while down), connecting, configuring, connected. The model is rebuilt (a node injected during the downtime shows up and `rebootCount` goes 3 → 4). The transmit audit reports 0 transmits and 2 handshakes.

State at the end of Phase 4: `typecheck`, `lint`, `format:check` and `test` (128 tests incl. 1 integration) are green; the server and fake-node suites were stable over 5 repeated runs.

Notes for Phase 5/6: `NodeConnection.model` is in-memory only for now. Per the source-of-truth decision it must become a write-through cache over SQLite (hydrate at boot, persist on handshake and updates). `fromRadio` events are the hook for the Phase 6 decoder.

## Phase 5: Database (done 2026-10-19)

- **5.1:** `better-sqlite3` 13.0.3 + `drizzle-orm` 0.45.4 (+ `drizzle-kit` 0.31.11). `openDatabase(path or :memory:)` / `openDataDirDatabase(dataDir)` create the directory and file. WAL and foreign keys verified.
- **5.2:** Schema for `connections`, `nodes`, `channels` (no PSK), `messages` (with `peer` and both indexes) and `settings`. Migration `0000_base_schema` generated with Drizzle Kit. A fresh migrate works, a second run is a no-op, and the `sqlite_master` and `index_info` checks pass. The full schema is in `architecture.md`. New command `db:generate`.
- **5.3:** `seedConnectionFromEnv`: the first start creates one row, a restart with the same env keeps one, and a changed port updates that row in place. User-added rows are left alone. `initDatabase()` = open + migrate + seed.
- **5.4:** Repositories return the shared types. Pagination uses an `(rxTime, id)` cursor because firmware times are whole seconds. 120 messages (3 per second) page as 50/50/20 with no overlap. DM lists include both directions and exclude other peers.
- **5.5:** Migration `0001_message_dedupe` adds the unique `(connection_id, from_num, packet_id)` index. A second copy reports `duplicate` and leaves one row; the same packet id from another sender inserts.

State at the end of Phase 5: `typecheck`, `lint`, `format:check` and `test` (153 tests) are green; the server suite was stable over 3 repeated runs.

Notes for Phase 6: `NodeConnection.model` still isn't backed by SQLite. Wire the handshake and updates through the repositories and hydrate at boot (source-of-truth decision). The merge rules for partial node updates (e.g. `last_heard` from any packet) go in the persistence subscriber. Phase 10's Dockerfile must copy `apps/server/drizzle/` and have build tools for `better-sqlite3`.

## Phase 6: Event hub and decoding (done 2026-10-19)

- **6.1:** `EventHub` (typed, synchronous, `subscribe` returns unsubscribe, `subscribeAll`, throwing subscribers logged and isolated) + a `Logger` interface. 5 tests.
- **6.2:** Pure `decodeFromRadio` → internal `radio.*` events (my_info, node_info, channel without PSK, text → channel message or DM, NODEINFO_APP, routing → acked/failed). Unhandled ports return no events plus a reason. `nodeHeard` gives a last-heard update for any packet. Tested on real frames recorded from FakeNode (13 tests).
- **6.3:** `attachPersistence` (writes, then publishes `node.upsert`/`channel.upsert`/`message.new`/`message.status`; duplicates publish nothing; node merge rules) and `wireConnection`. New migration `0002_connection_my_node_num`. Integration test: the handshake lands in SQLite (my node number, 4 nodes, 2 channels). An injected text is stored within 1 s. The same packet id again leaves one row and one `message.new`. The sender's `last_heard` advances.

State at the end of Phase 6: `typecheck`, `lint`, `format:check` and `test` (183 tests incl. 2 integration) are green; the server and fake-node suites were stable over 5 repeated runs.

Agreed interpretation (see DECISIONS 6.3): `NodeConnection.model` stays a handshake buffer; SQLite is what clients read. Flag it if you want boot-time hydration anyway.

Notes for Phase 7: build the WS snapshot and REST from the repositories (`getMyNodeNum` for `myNodeNum`). Forward the hub's public events (`subscribeAll`, skip `radio.*`). Outbound sends must insert the `out` message _before_ transmitting, so `findOutboundByPacketId` can match the ACK. Use Pino and pass it as the `Logger`.

## Phase 7: HTTP and WebSocket server (done 2026-10-19)

- **7.1:** `buildApp(config, deps)` (Zod type provider, Pino JSON, JSON errors), `main.ts` with SIGTERM/SIGINT, scripts `dev` (tsx watch), `build` (tsup → `dist/main.js`) and `start`. Tests: the app starts against FakeNode, and `close()` leaves FakeNode with 0 sockets. The bundle was run for real: it migrated from `dist/`, connected and served `/healthz`.
- **7.2:** `GET /healthz`: `connected` with FakeNode up, still 200 with `reconnecting` after it stops.
- **7.3:** REST reads for connections/nodes/channels/messages with Zod-validated params and queries. Both or neither of `channel`/`peer`, `limit=500`, a bad cursor or channel 9 → 400. Unknown id → JSON 404. No `psk` key at any depth.
- **7.4:** `GET /ws` + `WsGateway`: `subscribe` → one snapshot from SQLite (4 nodes); `injectText` → `message.new`; malformed JSON → `error` frame, socket stays open. Every received frame is validated against the shared `ServerMessage` schema in tests.
- **7.5:** Fan-out to all subscribers; abruptly terminating one client mid-stream doesn't affect the other; `reboot()` gives both clients `connection.state` reconnecting → … → connected.
- **7.6:** `POST /api/connections/:id/messages` + `MessageSender`. Integration tests: ack → `queued, sent, acked`; nak → `failed`; silent with a 300 ms timeout → `failed`; 300-byte/202-byte/blank/ambiguous bodies → 400; node down → 409 and the node receives nothing.
- **7.7:** `@fastify/rate-limit` on the send route: 10/min per IP; the 11th request → 429 `rate_limited`, and reads are unaffected.
- **7.8:** No-transmit integration test: idle + one restart → 0 transmits, 0 other, 2 handshakes, only heartbeats otherwise.

State at the end of Phase 7: `typecheck`, `lint`, `format:check`, `test` (213 tests) and `build` are green; the server and fake-node suites were stable over 5 repeated runs.

Notes for Phase 8: the server must also serve the SPA (8.2) without swallowing `/api/*` or `/ws`. The JSON 404 handler already covers unknown `/api` paths. The web client should treat `message.new` (queued) + `message.status` as the outgoing lifecycle.

## Phase 8: Web foundation (done 2026-10-19)

- **8.1:** Vite + React 19 + TS, Vitest (jsdom 29) + Testing Library, scripts `dev`/`build`/`preview`; root `pnpm dev` and `pnpm dev:fake` (adds a standalone FakeNode CLI); `.env.example`. Verified `/api/connections` and `/healthz` load through the Vite proxy with `dev:fake`. That needed a free port, because 127.0.0.1:8080 and :5173 are taken by other software on this machine, so Vite now reads `MESHTERM_HTTP_PORT` from `.env`.
- **8.2:** `@fastify/static` serves `apps/web/dist` and `themes/`. SPA fallback for client routes; `/api/*`, `/ws`, `/healthz`, `/themes/` and dotted paths never fall back; hashed assets immutable, `index.html` no-cache. Also verified with the real bundle (auto-detected both folders).
- **8.3:** Layer order declared once inline in `index.html`; reset/tokens/base CSS (colors fall back to system colors); `themes/default/theme.json` + `theme.css` (light + dark). Playwright: body's `--mt-surface-bg` = Default value (and it paints); a test-only theme in `@layer theme` with no `!important` overrides it; a later `@layer base` rule can't.
- **8.4:** `eslint/theming-rules.js` (literal colors, px and numeric lengths banned in `style={}`); `style={{ color: "#fff" }}` fails `pnpm lint`; unit test with 11 rejected and 10 allowed snippets. `expectDataMt`/`byDataMt` helpers; hook list started in `architecture.md`.
- **8.5:** Shell (header + status-pill placeholder, sidebar/tab-bar nav, main) with TanStack Router routes `/channels/$index`, `/nodes`, `/dm/$nodeNum`, `/` → `/channels/0`, not-found. Playwright at 390 and 1280 px: right nav visible, no horizontal scroll, every route renders, nav links navigate.

State at the end of Phase 8: `typecheck`, `lint` (TS + CSS), `format:check`, `test` (262 unit/integration tests), `test:e2e` (20 Playwright tests) and both builds are green.

Notes for Phase 9: replace the `StatusPill` placeholder (keep `data-mt="status-pill"`; states = connection states). Use `expectDataMt` in every component test. Playwright runs against `e2e/serve.ts`, and FakeNode there can be driven for live-data tests if needed (it is in-process).

## Phase 9: Web live data (done 2026-10-19)

- **9.1:** `LiveSocket` + Zustand store. Tests against a local `ws` server: subscribes on open; after the server kills the socket it reconnects and subscribes again; invalid frames are dropped without throwing; stop() stops retrying; keeps retrying while the server is down.
- **9.2:** TanStack Query cache: snapshot seeding, `node.upsert` / `message.new` (dedupe, ordered) / `message.status` (unknown id = same object) / `connection.state`, on a real `QueryClient`. `messageCursor` and `SNAPSHOT_MESSAGES` moved to shared.
- **9.3:** Status pill with every state's `data-mt-state` and label, plus a separate socket indicator. Playwright: after `reboot(3000)` the pill shows `reconnecting`, then `connected`. Added the e2e FakeNode control API.
- **9.4:** Channel tabs from the scenario (2 tabs). Clicking the second routes to `/channels/1` and moves the active state.
- **9.5:** Virtualized message list: 5,000 messages → fewer than 100 rendered; scrolling to the top fetches exactly one older page with the right `before`; outbound status shown and updated live.
- **9.6:** Composer: emoji byte count (👋🏽 = 8), disabled states, Enter sends once, Shift+Enter newline, 409/429 errors. Playwright: "hello" appears and reaches `acked`, and FakeNode received exactly one text transmit.
- **9.7:** Node table: 4 scenario nodes, newest-heard first, self highlighted. `node.upsert` updates the row in place, and every row keeps its DOM element (also when re-sorted).
- **9.8:** DMs: row → `/dm/:num`. Playwright: the sent DM reaches FakeNode with `to` = Ridge; an injected DM from Ridge appears in the open conversation and not in channel 0.

State at the end of Phase 9: `typecheck`, `lint` (TS + CSS), `format:check`, `test` (304 unit/integration tests), `test:e2e` (32 Playwright tests, run twice) and both builds are green.

Notes for Phase 10: the Docker image must keep the layout `apps/server/dist`, `apps/server/drizzle`, `apps/web/dist`, `themes/` (the server auto-detects them), plus production `node_modules` for the server (better-sqlite3 needs build tools in the build stage).

## Repository (2026-10-19, after Phase 9)

- The user created https://github.com/fireshaper/MeshTerm. Phases 0–9 were committed as one commit (`6cb902e`), plus `.gitattributes` pinning LF (`3f884fe`, because `core.autocrlf=true` would otherwise give CRLF checkouts that fail Prettier). Pushed to `origin/main`.
- Effect on Phase 10: the CI workflow's "passes in Actions" test (10.3) is no longer deferred, and the compose image can be `ghcr.io/fireshaper/meshterm`.

## Phase 10: Packaging (done 2026-10-19)

- **10.1:** Multi-stage `Dockerfile` (build → runtime on node:26-alpine). Verified locally: the build succeeds; the image is **163 MB uncompressed / ~66 MB compressed**; with a FakeNode container it is `healthy` after 5 s; `id -u` = 1000; `/data/meshterm.db` is on the mounted volume; `docker stop` → exit 0. Reaching < 200 MB meant bundling every JS dependency into `dist/main.js` and shipping only a trimmed `better-sqlite3`. An unwritable `/data` now fails with a fix-it message.
- **10.2:** `docker-compose.yml`, `README.md` (trusted-networks warning at the top), `compose.test.yml` (FakeNode service via the `fake-node` Dockerfile target). The FakeNode CLI gained `serve`/`inject` and a control API (shared with the e2e harness). Verified on host port 18080: the UI shows **Connected**; a message injected with the CLI is still in channel 0 (API and UI) after `docker compose restart meshterm`.
- **10.3:** `.github/workflows/ci.yml` (checks, e2e, docker). In Actions: `main` at `082f903` was **green** in all three jobs (run 39297585292). A temporary branch `ci/red-check` with one deliberately failing unit test turned the run **red at the "Unit tests" step**, with the other jobs green (run 39297989818). The branch was then deleted.

State at the end of Phase 10: everything is green locally and in GitHub Actions. Phase 10 code is committed and pushed (`082f903`); this progress note is not committed yet.

Notes for Phase 11: the gate test can use `compose.test.yml` (or `e2e/serve.ts`) plus the FakeNode control API. Publishing images to GHCR (multi-arch) is not set up yet; the CI docker job only builds amd64.

## Phase 11: Base-app gate (done 2026-10-19)

- **11.1:** `e2e/gate.spec.ts`: two browser contexts on channel 0. A sends and both see `acked`; a mesh message shows in both; `reboot(5000)` takes both pills to `reconnecting` → `connected` without a reload; B sends after recovery; then a **real restart of the server process** (the built bundle) and a reload of both pages, after which all three messages are still shown. The transmit audit shows exactly 2 text transmits, 0 other. Passed **3/3** locally with `pnpm test:gate`. CI now runs it three times in a row.
- **11.2:** Visual baselines for channel view, node list and DM view at 1280 and 390 px (Default theme), win32 and linux (the latter generated in the Playwright image, and stable on a rerun). The baselines exposed a bug, now fixed: own-node SNR showed "0 dB". better-sqlite3 now uses its prebuilds everywhere (no compiler; Dockerfile simplified, image still 163 MB). Docs closed out: `architecture.md`, `DECISIONS.md`, `CLAUDE.md` (status, commands, visual-baseline workflow).

State: `typecheck`, `lint`, `format:check`, `test` (307), `test:e2e` (39 Playwright incl. gate and visuals) and `test:gate` (3/3) are green locally.

CI (GitHub Actions run 39305074455, commit `ab435d4`): all three jobs green. Inside the Playwright image, the full e2e suite passed including the Linux visual baselines, and the gate passed **three runs in a row**. The fresh-clone check passed: a clean tree, following CLAUDE.md alone, installed, passed `pnpm test` (307), and ran `compose.test.yml` with FakeNode to `healthy`/`connected`.

**The base app is done** (the implementation plan's Phase 11 gate). Next work is the "Out of scope" list in `implementation-plan.md`, to be planned separately.

## Dashboard feature (started 2026-10-19)

- The user supplied a Dashboard Feature Spec. Agreed scope: **Dashboard v1 + the data it needs** (telemetry and position storage, tile proxy, dashboard API and UI). Actions and settings that depend on unbuilt features (traceroute, details drawer, map view, admin actions, viewer role, Settings UI, other themes) are left out. Plan: `memory-bank/dashboard-plan.md` (phases D1–D7). Process: plan, then build. From D3 on, the user asked to build all remaining phases (D3–D7) before committing.

### Phase D1: Telemetry and position data (done 2026-10-19)

- **D1.1:** Migration `0003_dashboard_data`: `positions` and `telemetry` history tables (unique per node/time), latest-value columns + `rssi` on `nodes`, `connections.last_packet_at`. Tests: fresh-DB structure, and an upgrade of a DB holding base-app data keeps its rows.
- **D1.2:** The decoder handles TELEMETRY_APP (device/environment), POSITION_APP and NodeInfo's position/device metrics; `nodeHeard` adds RSSI. 8 tests on frames recorded from FakeNode (`dashboard` scenario), incl. reduced precision, no fix and an ignored variant.
- **D1.3:** Persistence stores history + latest values (never older over newer; partial reports keep fields), publishes `telemetry.new`/`position.new` (new shared WS schemas, forwarded by the gateway), and tracks `last_packet_at`; `NodeConnection.stateSince`. Repository unit tests + an integration test (full app on the `dashboard` scenario; WS clients receive both events).
- **D1.4:** FakeNode `injectTelemetry`/`injectPosition`, control API + CLI commands, `dashboard` and `large` (300) scenarios, with handshake tests.

State: `typecheck`, `lint`, `format:check`, `test` (333) and `test:e2e` (39) are green locally. Not committed.

### Phase D2: Dashboard API (done 2026-10-19)

- **D2.1:** `GET /api/connections/:id/dashboard` → `DashboardDTO` (shared Zod schema): summary tiles, thresholds (from settings with defaults), and one card per node with position, device/environment metrics and a ≤ 48-point 30-min battery spark. Tests: every card field for the `dashboard` scenario's fixtures, ordering, spark bucketing/averaging, thresholds setting, 404. **Performance: 26 ms median for 300 nodes × 24 h telemetry** (target < 50 ms), after a covering index and JS-side bucketing (the first version measured 46 ms).
- **D2.2:** `PUT …/nodes/:num/favorite` with a new `favorite_override` column (migration 0004), so local favorites survive the device re-sending its own flag on every handshake. Tests: one `node.upsert`, nothing transmitted, survives a node reboot (favoriting and un-favoriting), 404/400.

State: `typecheck`, `lint`, `format:check`, `test` (344) and `test:e2e` (39) are green locally. Not committed.

### Phase D3: Tile proxy and CSP (done 2026-10-19)

- **D3.1:** `GET /api/tiles/:z/:x/:y.png` through a disk cache under `<data>/tiles` (`MESHTERM_TILE_URL`, default OSM; `MESHTERM_TILE_CACHE_MB`, default 500): 30-day TTL (shorter upstream `max-age` honoured, `no-store` not cached), LRU eviction, shared in-flight fetches, stale copy on upstream failure, else 502. `FakeTileServer` in `@meshterm/fake-node`. 9 tests.
- **D3.2:** CSP and Helmet headers on every response (`img-src 'self' data:`; inline styles only by hash; no HTTPS upgrade or HSTS). Playwright `csp.spec` walks every screen with zero violations. Fixes it surfaced: zod's `new Function` probe (web now sets `jitless`), and `theme.spec`'s injected test styles (that spec bypasses the CSP). `HttpError` 5xx codes now reach the client (`tile_unavailable`).

State: `typecheck`, `lint`, `format:check`, `test` (358) and `test:e2e` (41) are green locally. Not committed.

### Phase D4: Dashboard page and data (done 2026-10-19)

- **D4.1:** `/dashboard` is the default route with a nav item. `useDashboard` loads the DTO in one request; WS events patch it in place (`node.upsert`, `telemetry.new` with spark points, `position.new`, `connection.state`, `message.new`); a reconnect snapshot refetches; full refresh every 10 min. One shared 30 s clock (`NowProvider`).
- **D4.2:** Status strip: connection + duration, nodes online (click → Online filter), my power, channel util and air util TX against thresholds, messages 24 h (→ channel 0), last packet (ticks every second).
- **D4.3:** Toolbar: search (names, `!id`, hardware enum and label), filter, sort, density; my node first, favorites pinned in their own section; filter/sort/density persist in localStorage.

### Phase D5: Node card (done 2026-10-19)

- Status dot, names, role badge, hardware label, click-to-copy id, last seen, battery meter (+ Powered), sparkline, signal (direct only, else "via N hops"), hops, utilization, uptime, environment, Message and ★ (optimistic, reverted on error). `updated` flash for 1.5 s; Enter → DM, `f` → favorite.

### Phase D6: Mini maps (done 2026-10-19)

- 3×2 tile mosaic through `/api/tiles`, node centered, pin (self in its own color), precision circle, "No position shared" placeholder, distance + bearing + altitude. Compact density hides map and sparkline.

### Phase D7: Scale, theming and acceptance (done 2026-10-19)

- **D7.1:** Above 150 cards: row-virtualized grid and Compact by default; empty state.
- **D7.2:** New tokens (cards, battery, signal, chart, mini map) in base and the Default theme (light + dark); hooks listed in `architecture.md`.
- **D7.3:** `e2e/serve.ts` takes a scenario and always runs a FakeTileServer (no test reaches a real tile server); new instances for `dashboard`, its baselines and `large`. `dashboard.spec`: landing page, pinning, filter/sort across reload, live telemetry with the flash and no refetch, tiles through the proxy (second load `x-tile-cache: hit`), no horizontal scroll, 300 nodes virtualized (< 100 cards in the DOM, more on scroll). CSP spec covers the dashboard with maps. Visual baselines: dashboard added; **all** baselines regenerated (win32 + linux) because the nav gained a Dashboard item (the old ones still passed only within the 1 % tolerance).

State: `typecheck`, `lint`, `format:check`, `test`, `test:e2e` and `test:gate` green locally: `test` 425 (61 files), `test:e2e` 55 Playwright (incl. CSP, dashboard, 8 visual baselines), `test:gate` 3/3. Not committed yet: waiting for the user.

## Dashboard UI/UX overhaul (started 2026-10-19)

- The user pasted a "Dashboard UI/UX Overhaul" change request. Plan: `memory-bank/overhaul-plan.md` (data-support matrix, backend changes B1–B7, component map, phases O1–O3). Agreed: Default theme **dark by default** (spec palette; light values kept for a future switcher); **all backend changes, phase by phase**; the mobile **tab bar is replaced by a drawer**; build O1 and stop.

### Phase O1: Visual foundation (done 2026-10-19)

- **B1:** the dashboard DTO adds `messagesIn24h`/`messagesOut24h` and my node's 24 h `channelUtilSpark`/`airUtilTxSpark` (30-min averages, from stored telemetry only).
- **Theme and shell:** dark Default palette and new tokens; header with brand, connection indicator (device name, `TCP host:port`, status pill); collapsible sidebar (icons-only on tablets by default, remembered); mobile navigation drawer (Radix Dialog, focus trap, Escape) replacing the bottom tab bar.
- **Dashboard:** page header with last packet; six KPI cards (nodes active/known, messages in/out, channel util and air TX with usage bars and recorded trends, local power with trend, connection with duration and last packet); 12-column grid with _My node & favorites_ previews, _Attention needed_ (low batteries, quiet favorites, busy channel) and _Recently active_ previews linking to the Nodes page; skeleton loading, empty and error states. Unknown values say "Unknown"; stale readings show their age; status wording is "heard", never "offline".
- **Nodes page:** the full inventory (moved from the dashboard): search, filters (activity, role, power), sort, Cards/Table view, density, column picker; all remembered.
- Tests: insights, KPI states and Unknown handling, previews, attention, live updates without remount, Nodes page filters/table/columns/persistence, drawer and sidebar collapse; e2e at 390/768/1024/1440 px with no horizontal scroll; visual baselines regenerated (dashboard, nodes cards, nodes table, channel, node list, DM × 2 widths × win32/linux; the FakeNode port is masked).

State: `typecheck`, `lint`, `format:check`, `test` (438), `test:e2e` (62) and `test:gate` (3/3) green locally. One full e2e run had a single screenshot mismatch that didn't recur in the next three runs. Not committed.

### Phase O2: Dashboard intelligence (done 2026-10-19)

- **Server (B2, B4, B5, B6):** `activity` table (migration 0005, plus `messages_time_idx`) and recorder: messages, new nodes, nodes heard again after a long quiet, power state changes, connection lost/restored — never every packet; 7-day / 2 000-row ring buffer; WS `activity.new`. `GET …/events`, `GET …/traffic?window=` (messages in/out + my node's channel util per bucket, stored data only), `GET …/nodes/:num/history?window=`, `POST …/reconnect` (handshake only, 6/min). 11 new server tests incl. FakeNode integration (reconnect transmits nothing but the handshake).
- **Web:** `TimeChart` (SVG bars + lines, gaps for missing data, tooltip by pointer or arrow keys); _Network activity_ panel with 1 h/6 h/24 h/7 d; _Recent activity_ feed (live, linked, own scroll, load older); node details drawer (Radix Dialog) opened from cards, previews, table rows, feed and keyboard (Enter); Reconnect button with toasts; InfoTips explaining Meshtastic metrics; dashboard grid: chart | attention, favorites | feed, recent.
- Tests: TimeChart, activity feed (phrasing, live, cache bound), drawer (fields, Unknown/Not available, stale ages, close), reconnect/traffic UI; e2e: live feed, drawer, reconnect with no transmits, traffic window. Visual tests now pause the page clock and replace time-dependent text before screenshots (layout shifts from changing text widths had caused intermittent mismatches); all baselines regenerated.

State: `typecheck`, `lint`, `format:check`, `test` (470), `test:e2e` (70; five of six full runs green, one run had a single `toBeVisible` timeout, since given more time) and `test:gate` (3/3) green locally. Not committed.

### Phase O3: Network visualization (done 2026-10-20)

- **Server (B3, B7):** migration 0006: `packet_stats` (packets heard per minute, node and port, 7 days; my node's own packets excluded) and `neighbors` (NeighborInfo reports, each replacing the reporter's list). Decoder handles NEIGHBORINFO_APP; `radio.packet` carries sender and port (`ENCRYPTED` when undecodable). Traffic gains packets per bucket and per type, port totals and the 5 busiest nodes; node history gains packets heard per hour; new `GET …/topology` with only observed links. FakeNode `injectNeighborInfo` + `/inject-neighbors`.
- **Web:** _Network overview_ panel (rings by hop count, solid direct links colored by SNR, dashed NeighborInfo links, nothing inferred; nodes open details); traffic panel Packets/Messages views with packets stacked by type and _Busiest nodes_; _Packets heard_ chart in the node drawer. Dashboard grid: activity | network, favorites | feed, recent | attention.
- Tests: packet counting, traffic/history packet buckets, topology rules (direct only at 0 hops, reports only within the window and between shown nodes, replacement), NeighborInfo decoding and port names, FakeNode integration; layout and map component tests (no link to a 2-hop node); e2e (reported link drawn, all links observed, packets by type). The dashboard perf test may retry twice (timing noise under a parallel suite; 29 ms alone). The visual dashboard test now waits for its chart, network view and feed; a win32 baseline had been captured mid-load.

State: `typecheck`, `lint`, `format:check`, `test` (484), `test:e2e` (72, three full runs green after the visual fix) and `test:gate` (3/3) green locally. Not committed.

## Map view (started 2026-10-20)

- The user pasted the Map View Feature Spec (saved as `memory-bank/map-view-spec.md`). Plan: `memory-bank/map-plan.md`. Its tile proxy reference is MeshTerm's existing `/api/tiles`.

### Phase A: core map page (done 2026-10-20)

- **A1:** tile proxy follows the OSM policy more closely: at most 2 upstream requests at once (queued), `Expires` honoured when there's no `max-age`.
- **A2:** `GET …/map/nodes`: GeoJSON of every node with a stored position (old and offline included), plus nodes without one and the thresholds.
- **A3/A4:** `/map` page and "Map" nav item; lazy-loaded MapLibre chunk with a same-origin module worker (CSP unchanged); OSM raster base through the proxy with an attribution no theme can hide; clustered dots colored by status from `--mt-map-*` tokens (self ringed, favorites starred), labels drawn as canvas images; popup with Details → node drawer; zoom, Fit all, My node; fit on first visit, then the remembered viewport; `?node=` deep links (dashboard mini maps link here); "Not on map (N)"; live updates throttled to one `setData` per second.
- Tests: proxy cap and `Expires`; map nodes route; map cache patches, source building, bounds, viewport storage; e2e (nav, all 5 positioned nodes rendered, popup + Details, not-on-map list, deep link, live move, remembered viewport, mini map link, full screen at 390 px) and the CSP walk now includes `/map`; `/map` visual baselines (win32 + linux).

State: `typecheck`, `lint`, `format:check`, `test` (504), `test:e2e` (90; three of four full runs green, one had a single `toBeVisible` timeout that didn't recur) and `test:gate` (3/3) green locally.

## Messages overhaul (started 2026-10-20)

- The user pasted the Messages Tab Overhaul Spec (saved as `memory-bank/messages-spec.md`). Plan and §1 findings: `memory-bank/messages-plan.md`. DMs were stored correctly; the UI had no list of DM conversations (the real cause). One ingest gap: texts from our own node (sent by another client) were filed as incoming DMs from ourselves.

### Phase 1: ingest and data model (done 2026-10-20)

- Migration 0007:
  - `messages` gains `pki_encrypted`, `via_mqtt`, `reply_id`, `emoji`, `hop_start`, `hop_limit` and `error_reason`.
  - The channel index is partial (`WHERE peer IS NULL`).
  - New `conversation_state` table.
  - Existing self-DMs are re-filed.
- Ingest:
  - The decoder stores the new fields, and an out-of-range channel value on PKI DMs becomes 0.
  - Persistence classifies DMs against `my_node_num` (`classifyDm`).
  - A NAK stores its reason, and `message.status` carries `errorReason` (the client cache keeps it).
- FakeNode:
  - `injectText` options for PKI, MQTT, reply, reaction.
  - `setAckMode(mode, delay, nakReason)`; the control API passes both through.
- Tests:
  - `dm-ingest.int.test.ts`: PKI and legacy incoming DMs, a secondary-channel message, an odd channel value, an echo from our own node, a reply, a reaction, MQTT, hops, a dedupe, an ACK, and a NAK with its reason.
  - Migration 0007 data fix.
  - `classifyDm`.

State: `typecheck`, `lint`, `format` and `test` (512) green. `test:e2e`: 90 passed. The first run had one `toHaveAttribute` timeout that passed on the rerun.

### Phase 2: two-pane Messages view (done 2026-10-20)

- Data (migration 0008):
  - `connections.modem_preset` from the LoRa config.
  - `channels.encryption` (`none`/`default`/`custom`, derived from the PSK, which is still never stored).
  - `nodes.has_public_key` and `nodes.is_ignored`.
- Shared:
  - `ConversationsDTO` and `MessagePreview`.
  - `channelDisplayName` (an unnamed primary is named after its preset, e.g. "LongFast"), `pskKind`, `nodeNumFromId`.
- API: `GET …/conversations` builds the whole list in one call.
- Web:
  - `/messages` with `channel/:index` and `dm/:nodeId` (`!hex`); the old `/channels/:i` and `/dm/:num` redirect there.
  - The nav item is now "Messages". All "Message" buttons open the new DM route.
  - Conversation list: search, Channels and Direct messages sections, DM rows with status, preview and a PKI lock. It updates live.
  - New DM picker with warnings for nodes not heard in 24 h or without a public key.
  - Thread headers:
    - Channel: role plus an Encrypted / default-key / Unencrypted badge.
    - DM: status, names, id, last seen, hops, End-to-end / Channel key badge, and ⓘ for the node drawer.
  - Layout: two panes from 768 px. On phones the list and the thread replace each other, with a Back button.
  - The last conversation is remembered.
- Removed: `ChannelTabs`, `ChannelPage` and `DmPage`, and the hooks `channel-view`, `dm-view`, `channel-tabs`, `channel-tab` and `dm-peer-id` (a breaking change for themes; no built-in theme used them).
- Tests:
  - Conversations route, and the handshake metadata (encryption kinds, public keys, no PSK).
  - List helpers, cache patches, and the Messages page (sections, search, DM header, picker, phone list).
  - e2e `messages.spec.ts`: a DM from a new node shows live under Direct messages; New → picker → thread; old links redirect; phone list → thread → back; desktop remembers the last conversation.
  - Existing specs moved to the new routes.
  - Channel and DM visual baselines updated (win32 and linux).

State: `typecheck`, `lint`, `format:check`, `test` (529), `test:e2e` (98 passed, 3 skipped by viewport) and `test:gate` (3/3) green.

## CR-001 Node detail drawer (started 2026-10-20)

- The user pasted CR-001 (saved as `memory-bank/cr-001-node-drawer.md`). Plan and gap analysis: `memory-bank/cr-001-plan.md`.
- Messages Phases 3–5 are paused until this CR is done.

### Phase C1: data and API (done 2026-10-20)

- Migration 0009:
  - `telemetry.metrics`: every numeric field, under snake_case protobuf names.
  - New telemetry kinds `power` and `air_quality`.
  - `nodes.public_key`, `via_mqtt` and `first_seen` (insert trigger, backfilled for existing nodes).
  - `connections.firmware`.
  - New `signal_log` table (one row per packet, 7 days).
- Decoder:
  - All device / environment / power / air-quality fields; local stats and health metrics are still ignored.
  - Public keys, MQTT, and the firmware version from DeviceMetadata.
  - `radio.packet` carries rx time, SNR, RSSI, hops and MQTT.
- API:
  - `GET …/nodes/:num` (node detail).
  - `…/telemetry`: raw or bucketed avg/min/max, at most 1 000 points, `powered` and `reboot` series, gaps left open.
  - `…/signal`: SNR/RSSI from direct packets only, hops and packet rate.
  - `…/telemetry.csv`.
- FakeNode:
  - `historyPackets` and `injectHistory` (control API `POST /inject-history`), on the dashboard scenario: Garden is a battery node every 15 min for 30 d with a 6 h gap and a reboot; Ridge is on external power and heard directly; Trail is an environment sensor; Hill is an INA power monitor; Bike sends no telemetry.
  - `rxTimeMs` inject option.
- Tests:
  - Node detail int test: 13 cases over 8 days of fixture history.
  - Performance with 300 nodes × 30 d (864 000 rows): one node's 30-day series takes about 33 ms (target < 100 ms); 7 d of signal about 2 ms.
  - Decoder variants, bucket rules, the history generator, migration tables.

State: `typecheck`, `lint`, `format`, `test` (558), `test:e2e` (98 passed, 3 skipped by viewport) and `test:gate` (3/3) green.

### Phase C2: drawer shell and Overview (done 2026-10-20)

- **URL:** the drawer lives in the URL. `?node=!hex` on any route opens it over that view.
  - Opening from the app pushes a history entry, so Back closes it.
  - Escape and ✕ close it too, and focus returns to whatever opened it.
  - The view underneath and its scroll position never change.
  - Malformed detail data shows "Unknown node" instead of crashing.
- **Map:** the map's own deep link is now `?focus=!hex`; old decimal `?node=<num>` links still focus.
  - Mini maps and Show on map link to `?focus=`.
  - The map popup's Details opens the drawer over the map.
- **Layout:**
  - Full screen below 768 px.
  - From 768 px: 480 px, resizable 400–800 px by drag or arrow keys, remembered.
  - Header: status, names, ★, ⋯ menu (copy ID / copy link / show on map), ✕; role · hardware · ID; seen · hops · firmware.
  - Footer: Message and Show on map.
- **Tabs:** Overview, Telemetry, Signal, Raw.
  - Overview: identity with key fingerprint and PKI, status with first seen / MQTT / ignored, power, radio, every reported environment / power-monitor / air-quality field, position with distance and bearing, last-24 h stats, recent DMs.
  - Telemetry and Signal are lazy-loaded and show the existing SVG charts until C3.
  - Raw: the stored JSON.
- **Data:** `GET …/nodes/:num` (gained `origin`), validated with Zod, patched live by `node.upsert` / `telemetry.new` / `position.new`.
- **Entry points:** cards, previews, table rows, the activity feed, the network view, busiest nodes, the map popup and the "not on map" list, the DM header ⓘ, and now the channel message sender name.
- **Replaced:** `NodeDetailsDrawer` is replaced by `src/node-drawer/`. The `history-window` hook became `range-picker`. `@radix-ui/react-dropdown-menu` 2.1.25 was added.
- **Tests:**
  - Drawer component: 13 cases.
  - Cache patches, metrics, width.
  - e2e `node-drawer.spec.ts`: card → URL → Back keeps the scroll, deep link over Messages, tabs, sender chip, full screen vs. resize.
  - Map `?focus=` and legacy links.
  - New `node-drawer` visual baselines (win32 and linux).
- **Test runner:** the timing tests (`*-perf.int.test.ts`) now run as their own Vitest project after the others, one file at a time (`apps/server/vitest.perf.config.ts`). The new 30-day perf test's setup had starved the dashboard timing test.

State: `typecheck`, `lint`, `format:check`, `test` (569), `test:e2e` (110 passed, 5 skipped by viewport), `test:visual` (16) and `test:gate` (3/3) green.

### Phase C3: charts (done 2026-10-20)

- **uPlot** 1.6.32 in the Telemetry/Signal lazy chunk.
  - Colors come from `--mt-chart-*` tokens through a probe element, re-read on theme change.
  - New tokens: `--mt-chart-6`, grid, axis, crosshair, band alpha, threshold warn/danger, powered, reboot.
  - uPlot's CSS sits in `@layer reset`.
- **Range:** 1 h / 24 h / 7 d / 30 d / Custom, shared by both tabs and remembered. A replaced range's request is cancelled.
- **Charts:**
  - Synced crosshair and tooltips across a tab's charts; drag to zoom all, double-click to reset.
  - Avg line with a min–max band when bucketed. Gaps (> 3× the typical interval) break the line.
  - Battery is a 0–100 % axis with 20/10 % lines and a "Powered" band above 100.
  - Radio load gets the dashboard's channel-util thresholds.
  - Uptime is a stepped line with "Reboot" marks.
  - Environment, power-monitor and air-quality groups appear for what's reported.
  - Signal: SNR/RSSI (direct only), hops, packets per hour, and a 7-day note.
  - Each group has an empty state, and a node that never reported gets an explanation.
- **Accessibility:** summaries ("Battery, 24 h: Battery min 61% max 98% latest 78%") and "View as table".
- **Export CSV** (≤ 31 d).
- **Live:** `telemetry.new` merges into cached series (raw append, or bucket merge by the new `count` field) with no refetch; at most one redraw per second.
- **History fixture:** FakeNode's curves are now relative to "now", so screenshots are stable.
- **New e2e `history` instance** (ports 4192/4193): the dashboard scenario with 30 days injected before `/healthz` answers. Read-only.
- **CSP:**
  - Opening a modal dialog (Radix scroll lock, react-remove-scroll) inserts a `<style>`, which the CSP had always blocked. The CSP walk now opens the drawer and its charts, which found it.
  - Each response now gets a nonce in `style-src-elem`. index.html is served with the nonce in `<meta name="mt-csp-nonce">` (also for `/index.html` and client routes), and `csp-nonce.ts` hands it to `get-nonce` via `__webpack_nonce__`.
- **Test stubs:** jsdom has no canvas, `Path2D` or `matchMedia` (`src/test/canvas.ts`).
- **Tests:**
  - Series transforms (gaps, live merge, ranges), tokens.
  - Drawer charts in jsdom (summaries, table view, CSV link, shared range).
  - e2e `charts.spec.ts` (groups per node type, synced crosshair, zoom/reset, reboot, shared range, Powered band, sensors, power monitor, Signal, CSV download, live report without refetch); CSP walk with charts.
  - CSP nonce unit tests.
  - `node-drawer-telemetry` visual baselines (win32 and linux; 4 % tolerance for the canvas time axis).

State: `typecheck`, `lint`, `format`, `test` (577), `test:e2e` (125 passed, 6 skipped by viewport) and `test:gate` (3/3) green.

## Fix: sent messages didn't reach the other side (2026-10-20)

- The user reported that sending showed an acknowledgement but the recipient never got the message.
- **Cause 1:** outgoing packets never set `hop_limit`. Unset means 0: direct neighbors only, so nothing was relayed. MeshTerm now sends with the node's configured LoRa hop limit, stored from the handshake (`connections.hop_limit`), or 3 if unknown.
- **Cause 2:** any routing ACK marked a message acknowledged, including the implicit ACK our own node sends when it hears a packet rebroadcast.
  - Now a DM is `acked` only when the recipient's ACK arrives (`from` = the DM's peer).
  - An implicit ACK sets `relayed`, and the status stays `sent`, shown as "Relayed, not confirmed". It doesn't fail on the ACK timeout.
  - Broadcasts keep treating any ACK as acked (an implicit ACK is all a broadcast gets).
- Migration 0010 adds `connections.hop_limit` and `messages.relayed`. `message.status` carries `relayed`.
- FakeNode gained ack mode `implicit`.
- Tests: the hop limit on the transmitted packet; implicit-only ACK → relayed, sent, no timeout failure; recipient ACK after an implicit one → acked.

## Diagnostics: messages to my node that can't be decrypted (2026-10-20)

- The user's test message from another node never appeared. Their traffic for that hour showed no TEXT_MESSAGE_APP packets and one ENCRYPTED packet: their node received something it couldn't decrypt. The likely causes are a PKI DM made with an outdated public key for their node, or a channel their node doesn't have.
- New radio event `radio.undecryptable`: the decoder reports encrypted packets instead of ignoring them.
  - For one addressed to our node: a server warning ("…the sender may have an outdated public key for our node…").
  - And an activity feed entry `message.undecryptable` (sender, channel field), at most one per sender every 10 minutes and only while connected.
  - Encrypted broadcasts on other channels stay silent.
- Tests: recorder (only DMs to us, throttled); pipeline (an encrypted DM from FakeNode lands in the feed).

## CR-002 Device config editor (started 2026-10-20)

- The user pasted CR-002 (saved as `memory-bank/cr-002-device-config.md`). Plan: `memory-bank/cr-002-plan.md`.
- The CR needs admin/viewer roles and an audit log, which didn't exist. The user chose to **build login first** (Phase L).

### Phase L: login, roles, audit log (done 2026-10-21)

- **Env:**
  - `MESHTERM_AUTH`: `local` (default) or `none`.
  - Optional `MESHTERM_ADMIN_USERNAME` / `MESHTERM_ADMIN_PASSWORD` (both or neither).
  - `MESHTERM_SESSION_DAYS` (30).
- **Migration 0011:** `users`, `sessions` (hashed tokens) and `audit_log`.
- **Passwords:** argon2id via Node's built-in `crypto.argon2` (no native module). Unknown usernames take as long as known ones.
- **First run:** with no account, the browser shows "Welcome to MeshTerm" to create the admin. Setup is locked once an account exists.
- **Enforcement:**
  - Every API route (except `/healthz` and `/api/auth/me|login|setup|logout`) and the WebSocket need a session.
  - Non-GET requests need the session's CSRF token.
  - Admin only: send, favorite, reconnect, users, audit.
  - Login is limited to 10 per minute per IP.
- **Audit log:** logins (failed ones too), logout, password changes, user create/update/delete, refused admin requests.
- **Web:**
  - Auth gate with sign-in / setup screens; deep links survive sign-in.
  - Header user menu.
  - Settings → Account (password), Users (admin), Audit log (admin).
  - Viewers get a read-only composer, disabled ★ and no Reconnect.
- **Tests and harnesses:** `startTestApp`, e2e `serve.ts`, the gate spec and `compose.test.yml` run with `MESHTERM_AUTH=none`.
- **Tests:**
  - Server: 12 auth integration tests (setup lock, cookie flags, failed-login audit, logout, env admin, rate limit, CSRF, viewer refusals with audit, last-admin rules, password change ending other sessions, WS refused without a session, `none` mode).
  - Web: gate, setup, viewer and user-menu tests.
  - e2e `auth.spec.ts` on a new `auth` instance (ports 4194/4195, `MESHTERM_AUTH=local`): setup → live data over the authenticated WebSocket, deep link through sign-in, sign-out, viewer refused by the server, audit log.
- **Docs:** README, docker-compose.yml and .env.example document sign-in.
- **Bug found by a test:** a validation hint inside a `<label>` became part of the field's name. Hints now sit after the label, linked with `aria-describedby`.

State: `typecheck`, `lint`, `format`, `test` (599), `test:e2e` (131 passed, 6 skipped by viewport) and `test:gate` (3/3) green.

## Fix: the image didn't start (2026-10-21)

- After Phase L the published image crashed at startup: `Cannot find module …/dist/chunk-UCVY2II6.js`. A dynamic `import()` in a new dependency made tsup split the bundle, and the Dockerfile only copied `main.js`. CI built the image but never ran it.
- Fixes:
  - tsup `splitting: false` (one file again).
  - The Dockerfile copies all of `apps/server/dist`.
  - The CI docker job now starts the image and waits for `/healthz` (smoke test) before anything is published.

### Phase D1: config store, admin layer, apply and verify (done 2026-10-21)

- The user asked for D2; D1 (its server side) came first.
- **Config store:** the node model keeps every `config` / `moduleConfig` section. A `ConfigStore` per connection holds owner, sections and channels (PSKs included) in memory, published as proto JSON with a version hash. Secrets are masked for viewers. `config.updated` goes over WS.
- **Admin client:** admin messages to our own node over the API link. Request/response matching, session passkey from every response, one retry with a fresh passkey on `ADMIN_BAD_SESSION_KEY`.
- **Apply:**
  - One per node; 409 on a stale `baseVersion`.
  - Encrypted pre-apply snapshot (AES-256-GCM, `MESHTERM_SECRET_KEY` or a generated `/data/secret.key`, newest 20).
  - Begin → owner → channels → config → modules → fixed position → commit.
  - Phases `applying → rebooting → reconnecting → verifying → verified | mismatched | failed | recovery` over WS (`config.apply`).
  - Verify compares the node's re-reported config with what was sent; no reboot means re-read the changed sections; no reconnect within 3 min means recovery.
  - Audit entries with field paths, never values.
- **Endpoints:** `GET …/config`, `POST …/config/refresh`, `POST …/config/apply`, `GET …/config/apply/:id`, snapshots list/get.
- **FakeNode:**
  - Admin module: gets with passkeys, sets need the passkey, begin/commit, reboot after commit, clamp hook, passkey-expiry option.
  - Audit class `admin` for admin packets to the local node, so they don't count as mesh transmits.
- **Tests:**
  - 9 config integration tests: read without any admin traffic; viewer masking and refusal; full apply with reboot → verified, with the exact message order, snapshot and audit; no-reboot re-read; clamping → mismatch; passkey retry; stale version / in progress / invalid fields; recovery; refresh is reads only.
  - Unit tests: merging and paths, secret masking, verify, snapshot crypto and key loading, admin audit class.

State: `typecheck`, `lint`, `format`, `test` (617), `test:e2e` (131 passed, 6 skipped by viewport) and `test:gate` (3/3) green.

### Phase D2: device settings UI, core sections (done 2026-10-21)

- **Page:** `/settings/device` (Settings → Device; `/settings` opens it). Section list beside the form on desktop, tabs above it on mobile; unsaved-edit badges; connection line (owner, firmware, state).
- **Forms:** the field list comes from the server's protobuf reflection (`GET /api/config/schema`), so new firmware fields appear on their own (under "Other", behind "Show advanced"). A registry adds labels, help, units, ranges, UTF-8 byte limits, enum labels, reboot and danger tags, warnings, conditional fields (custom modem settings only without a preset, smart-broadcast details, Bluetooth PIN) and validation. Sections: User, Device, LoRa, Position (fields only; coordinates come with D3), Power, Display, Bluetooth.
- **Staging:** changed fields highlighted with "was:" and reset; a pending tray (count, sections, "node will reboot", Discard all, Review & apply).
- **Review:** diff by section with secrets shown as "(changed)", warn-class notes, apply blocked while anything is invalid or conflicting (an unset region blocks other LoRa changes), typed short name for lockout-class changes (managed mode).
- **Apply:** progress from `config.apply` events (sending → rebooting → reconnecting → verifying), then "Applied and verified", "Applied with differences" (sent vs node table), failed (edits kept), or the recovery panel after 3 min. Edits clear when our apply lands.
- **Conflicts and locking:** a field whose node value changes under an edit is marked "Changed on device" with "Use node's value" / "Keep mine"; while any apply runs the editor is read-only ("Apply in progress by …" in other browsers).
- **Viewers:** read-only, secrets masked by the server.
- **Fix:** visually hidden text inside a scroll container needs a positioned ancestor (it stretched the document and shifted the header).
- **Tests:** unit (edits store, change builder, summary, registry validation), component (8: route, stage → review → apply → verified, conditional and unknown fields, conflict, typed confirm, lock, recovery, viewer), e2e `config.spec.ts` on its own instance (`CONFIG_PORT` 4196/4197, relaxed apply rate limit): LoRa + Device + Display → reboot → verified with the exact admin message order and no mesh transmit; clamped TX power → differences; typed confirm; two browsers (lock, then conflict). FakeNode control: `POST /admin-options`, `GET /admin-log`. Visual baseline `device-settings` (win32 + linux).

State: `typecheck`, `lint`, `format`, `test` (632), `test:e2e` (141 passed, 6 skipped by viewport) and `test:gate` (3/3) green.

### Phase D3: channels and fixed position (done 2026-10-21)

- **Channels section:** slots 0–7 (role, name, encryption, MQTT, position precision as a radius). Edit name (11 bytes), key, MQTT uplink/downlink, position precision (slider, "~1.5 km"), muted.
- **Keys:** default (public, warned), none (unencrypted, warned), new random 128/256-bit from the server's CSPRNG, or paste base64 (validated: 16 or 32 bytes); show/hide and copy. The review only says "(changed)".
- **Add / remove / reorder:** add puts a secondary with a random 256-bit key in the first free slot; remove disables it; Move up/down swaps slots (with a note that other nodes match by name and key).
- **Share:** pick channels and whether to include LoRa settings → the Meshtastic link and a QR code (server-side encoding), with a warning that it holds the keys; audited.
- **Import:** paste a link → what it changes, Add (free slots, skipping channels already there) or Replace (all channels), optionally its LoRa settings → staged for the normal review.
- **Fixed position:** latitude/longitude/altitude under the switch, starting from the node's own position; "Pick on map" (MapLibre, loaded on demand). Applies `set_fixed_position`; switching off applies `remove_fixed_position`.
- **Tests:** link encode/parse (exact bytes for the default channel, round trip, `?add=true`, padded base64, refusals), QR and keys; integration (export → parse → audit, no node traffic; refusals; viewers can't export; channel + new slot + fixed position applied and verified). Web unit (paths, whole-channel changes, fixed position, key/name validation, Add/Replace planning) and component tests (slots, edit and add, move and remove, share and import, viewer, fixed position). e2e: rename + new key → verified; share link and QR; import Add and Replace (nothing sent); fixed position picked on the map, then removed. Visual baseline `device-channels` (win32 + linux).

State: `typecheck`, `lint`, `format`, `test` (655), `test:e2e` (151 passed, 6 skipped by viewport) and `test:gate` (3/3) green.

### Phase D4: network, security, modules, backup, maintenance (done 2026-10-21)

- **Network:** Wi-Fi, Ethernet, address mode, static IPv4 (dotted input for the firmware's fixed32), NTP, syslog. Turning Wi-Fi/Ethernet off, a new SSID or password, the address mode and the static IP are lockout-class (typed short name).
- **Address change:** the review says which addresses MeshTerm will try. After the reboot the connection alternates between the old address and the new static IP until one answers; the one that answers is saved as the connection's address. The recovery panel names both.
- **Security:** public key (read-only), new key pair (Curve25519 from the server; lockout), admin keys (up to 3), managed mode (lockout), legacy admin channel and serial console (warnings).
- **Modules:** a section for every module the node reports, from the protobuf schema; registry details for MQTT (password secret, map reporting warning), telemetry and neighbor-info intervals (airtime warnings), range test.
- **Backup & restore:** YAML export in the CLI's `--export-config` layout (secrets off by default: no channel link, Wi-Fi password, private key or MQTT password), import of MeshTerm or CLI files (camelCase or snake_case, `base64:` keys) and restore of any snapshot. Both show what would change by section; Network and Security are opt-in; unknown keys are listed; changes are staged for the normal review.
- **Maintenance:** reboot, shutdown, reset node list, factory reset config (typed short name), factory reset device (typed + 5 s countdown); a snapshot first; audited.
- **FakeNode:** shutdown (down for a while), NodeDB reset, factory resets back to the scenario's settings.
- **Tests:** YAML export/import (incl. a CLI-shaped fixture with unknown keys), IPv4 helpers, alternate address (old refuses → new answers → saved); integration: export/import routes, maintenance (typed confirm refused, snapshots, reboot comes back), key pairs, static IP status. Web unit (nested network changes, lockout list, IPv4/admin-key validation, module sections, restore diff) and component tests (static IP + review address + typed confirm, key pair, modules, maintenance confirmations and countdown, YAML import with opt-in network). e2e: module apply, static-IP review, backup download → import → snapshot restore (nothing sent), maintenance reboot and the device-reset countdown. Visual baselines `device-network`, `device-maintenance` (win32 + linux).
- **CR-002 is complete** (L, D1–D4).

State: `typecheck`, `lint`, `format`, `test` (679), `test:e2e` (163 passed, 6 skipped by viewport) and `test:gate` (3/3) green.

## Fix: applies reported "failed" although the node kept the changes (2026-10-21)

- **Report:** on the real node, changes stuck but the apply said they weren't applied.
- **Cause:** over Wi-Fi a node that reboots after the commit sends no FIN, so the link still looks up. After 15 s without a drop MeshTerm assumed "no reboot", asked the node for the changed sections, got no answer within 8 s and ended "failed".
- **Fix:** when that re-read gets no answer (or the link drops), MeshTerm reconnects and verifies against the new handshake (`rebooting → reconnecting → verifying`), or ends in recovery after 3 minutes.
- "Failed" now says some changes may already be on the node.
- FakeNode `silentRebootOnCommit` reproduces it; an integration test covers it (fails without the fix).

## CR-003 Message notifications (planned 2026-10-21)

- The user pasted CR-003 (saved as `memory-bank/cr-003-notifications.md`). Plan: `memory-bank/cr-003-plan.md`.
- Its prerequisite (read state, unread counts, `conversation.read`) was Messages Phase 3, which isn't built; it becomes Phase N0.

### Phase N0: read state and unread (done 2026-10-21)

- This is Messages Phase 3, the prerequisite CR-003 assumed.
- **Server:** `POST …/conversations/:kind/:key/read` (any signed-in user; never backwards, capped at the newest message), `PATCH …` mute/favorite and `DELETE …/dm/:peer` (admins; MeshTerm's copy only). WS `conversation.read` / `conversation.updated`. The conversation list carries unread counts (incoming, not reactions, not from ignored nodes), state and `ignored`.
- **Web:**
  - Unread badges on rows (99+, muted ones subdued) and bold unread rows.
  - Messages nav badge (red "priority" while a DM is unread), a dot on the phone menu button, and `(N) MeshTerm` in the title. Muted and ignored conversations don't count.
  - A thread is marked read once its newest message has been in view (at the bottom, tab visible and focused) for 1 s. Reading anywhere clears badges in every browser.
  - Row menu: Mark read; admins also Mute, Favorite (favorite DMs go first), Delete. "Show ignored" for DMs from ignored nodes.
- **Tests:** server integration (counts, read mark never backwards, mute/favorite, delete and return, bad keys), cache units, component tests (badges, title, mark read after 1 s only while focused, cross-browser read, row menu, viewers, ignored), e2e (DM badges the row, nav and title; reading it in another browser clears it). The visual seed marks everything read so no badge depends on test order.

State: `typecheck`, `lint`, `format`, `test` (694), `test:e2e` (165 passed, 6 skipped by viewport) and `test:gate` (3/3) green.

### Phase N1: server side of notifications (done 2026-10-22)

- **Migration 0013:** `messages.mentions_me`, `is_backlog`, `is_reply_to_me` (+ index), `conversation_state.notify_level` (muted rows → `none`), `user_notification_prefs`.
- **When a message is stored:** mention of the node's owner (shared Unicode-aware matcher; `@short` never inside an e-mail address), reply/reaction to one of our messages, backlog (within 30 s of a handshake and over a minute old, or received while the link was down). One `notifications.backlog` summary per reconnect.
- **`message.new` hint per user:** `notify {level, reason, backlog}` from the conversation level, ignored senders, reactions mode and the user's keywords and short-name setting. Messages over 24 h old only count.
- **Levels:** `PATCH …/conversations/:kind/:key` takes `notifyLevel`; Mute and `none` stay in step. The list shows each conversation's effective level.
- **Prefs:** `GET/PATCH /api/me/notification-prefs` (DND, quiet hours + allow DMs, keywords, reactions, short-name matching, server UTC offset); changes go to that user's other browsers over WS.
- **Tests:** mention matching (case, word boundaries, Unicode, e-mail, keywords, ranges), quiet hours, notify rules, backlog windows and summary, and an integration suite over a real WebSocket (DM/mention/plain hints, reply and reaction, backlogged DM, levels and mute, prefs and keywords).
- The web only follows the new types so far; it uses them from N2.

State: `typecheck`, `lint`, `format`, `test` (716), `test:e2e` (165 passed, 6 skipped by viewport) and `test:gate` (3/3) green.

### Phase N2: rules and the browser tab (done 2026-10-22)

- **Rules in the browser:** the server's hint, then Do Not Disturb, quiet hours (DMs may pass), this browser's settings, and nothing for the conversation open at the bottom of a visible, focused tab. The backlog is left to its one summary; reactions stay in the app unless the user wants them to notify.
- **Counts:** the nav badge and the title now follow CR-003 §5: unread DMs, channels set to All, and unread mentions/replies everywhere else (the server counts mentions per user, with their keywords). Muted and ignored never count.
- **The tab:** `(N) MeshTerm`; `⚠ ` while the node is disconnected; while hidden, the title alternates with "💬 K7AB: …" every 1.5 s until the tab is back; a favicon badge (count up to 9, then a dot) drawn on a new `favicon.svg`.
- **Several tabs:** a leader is elected over `BroadcastChannel` (focused tab, else the most recently focused); only it flashes (and plays sounds / shows OS notifications from N4). All tabs update counts.
- **Browser settings store** for N3–N5 (localStorage), the user's prefs loaded at start and updated over WS.
- **Tests:** rules (DND, quiet hours, reactions, settings, open conversation), title count, leader election with three tabs, title/favicon/flash logic, the center with a hidden tab; server unread-mention count with keywords; e2e: a DM while hidden flashes the title and badges the favicon, and a rebooting node shows ⚠.

State: `typecheck`, `lint`, `format`, `test` (731), `test:e2e` (169 passed, 6 skipped by viewport) and `test:gate` (3/3) green.

### Phase N3: toasts, the bell, mentions (done 2026-10-22)

- **Toasts** below the header (top-right; full width on phones): sender (or `#Channel · sender`), preview, Reply (admins; one line, 200-byte counter, Enter sends, "Sent ✓"), Mark read, time. Messages from the same conversation within 10 s update one toast ("3 new messages from RDG"). At most 3 show, the rest are "+N more" (opens the bell). 6 s (DMs 10 s), paused on hover or focus. Click opens the conversation and marks it read. DMs and mentions are announced assertively. Reactions to my messages get their own toast; the reconnect burst gets one summary toast.
- **Bell** in the header: unread notification count, the last 50 (kept for the browser session), grouped by conversation, Mark all read (marks their conversations read everywhere), Do Not Disturb (1 hour, until tomorrow 08:00, until turned off; shows when it ends), quiet-hours status, a link to Notification settings. During DND the bell still counts; nothing pops up.
- **Mentions** are highlighted in incoming bubbles (the node's names and your keywords), and rows with unread mentions get an `@`.
- Reading a conversation anywhere clears its toasts and bell entries.
- Phones: the user menu shows only its icon below 640 px so the bell fits.
- Settings → Notifications exists as a page (filled in N5).
- **Tests:** toasts (variants, grouping, 3 + more, Mark read, cross-browser read, inline reply, viewers, backlog summary), bell (count, list, Mark all read, DND), mention highlighting; e2e: a DM on another page → toast, reply sent from it, bell entry opens the thread. All visual baselines rewritten (the bell is in the header): `UPDATE=all pnpm test:visual:linux` rewrites every Linux baseline.

State: `typecheck`, `lint`, `format`, `test` (740), `test:e2e` (171 passed, 6 skipped by viewport) and `test:gate` (3/3) green.

### Phase N4: sounds and desktop notifications (done 2026-10-22)

- **Sounds:** `message` (DMs), `mention` (mentions and replies), `channel` (channels set to All), short WAVs generated by `scripts/make-sounds.mjs`. A theme's `theme.json` can replace them with a `sounds` map. Unlocked on the first click or key press, at most one every 2 s, volume and per-type switches from this browser's settings, silent failure when blocked.
- **Desktop notifications:** only in a secure context and with permission; only when the tab isn't focused; one per conversation (replaced, re-alerting); title "RDG (Ridge Repeater)" or "#LongFast · RDG", 60-character preview or "New direct message" when text is hidden; click focuses MeshTerm and opens the conversation; reading the conversation anywhere closes it.
- **Permission banner** on the Messages page after the first DM or mention; the browser asks only when Enable is clicked; "Not now" is remembered.
- Only the leader tab plays sounds and shows desktop notifications.
- README: "Enable HTTPS for desktop notifications" (reverse proxy with a certificate, or Tailscale HTTPS).
- **Tests:** sound throttle, theme overrides (only inside the theme), blocked audio; desktop support states, content, tags, click, close, permission; the banner; e2e: two hidden tabs in one browser get exactly one sound and one desktop notification for a DM.

State: `typecheck`, `lint`, `format`, `test` (746), `test:e2e` (173 passed, 6 skipped by viewport) and `test:gate` (3/3) green.

### Phase N5: settings, per-conversation levels, tests (done 2026-10-22)

- **Settings → Notifications:** this browser (pop-ups and where, title flash, sounds with volume, per type and a test sound, desktop notifications with the reason when they can't work and the permission request, hidden text) and your account (Do Not Disturb, quiet hours in the server's time zone with "let DMs through", mention keywords, short name on its own, reactions).
- **Per-conversation levels:** a bell in every thread header (All / Mentions only / Nothing) and the same choices in the row menu (they replace Mute; Nothing is muted).
- DM header: the bell sits next to the node-details button.
- **Tests:** settings page (browser settings remembered, HTTPS explanation, account settings saved), the thread bell; e2e `notifications.spec.ts`: a keyword from Settings makes a mention, DND from the bell (no pop-up, the bell counts), a channel set to All, and three messages delivered after a reconnect make one summary. Visual baselines: a toast, the open bell, the settings page (a DM is fed into the page's WebSocket with `routeWebSocket`, so the shared visual server isn't changed); all baselines rewritten on both platforms.
- **Fix:** a message heard in the same second the link came back was flagged as reconnect backlog (`rx_time` has whole seconds), so it didn't pop up. "Received while down" now needs `rx_time` a full second before the handshake. Found by an e2e test that failed only after a reboot; a unit test covers it.
- **CR-003 is complete** (N0–N5).

State: `typecheck`, `lint`, `format`, `test` (750), `test:e2e` (184 passed, 7 skipped) and `test:gate` (3/3) green.

### CR-001 Phase C4: request telemetry (done 2026-10-22)

- The user asked for it (it transmits on the mesh).
- **Drawer:** "Request telemetry" for admins on other nodes up to 3 hops away. A confirmation explains it uses airtime and lets you pick the kind (device, environment, power, air quality). A toast says when the node answered, or that it didn't within 60 s.
- **Server:** one `TELEMETRY_APP` request with `want_response` per node per 5 minutes (429 otherwise), never to our own node or nodes more than 3 hops away; the answer is stored as ordinary telemetry; WS `telemetry.request` (sent / received / timeout); every request in the audit log.
- **FakeNode** answers telemetry requests from known nodes with sample values (`POST /telemetry-responses {enabled}` turns that off).
- **Tests:** integration (exactly one packet with want_response, answer stored, audited; rate limit, own/unknown/far nodes refused, nothing else sent), unit (timeout, other kinds ignored), drawer component tests, e2e (confirm → one request → answer toast → refused again). Drawer visual baselines updated.

State: `typecheck`, `lint`, `format`, `test` (755), `test:e2e` (186 passed, 7 skipped) and `test:gate` (3/3) green.

### CR-003 change: channels default to "All messages" (2026-10-22)

- The user asked for it: mentions are rare on Meshtastic, so channel messages should count by default.
- `defaultLevel("channel")` is now `all`: every channel message counts toward the Messages badge and the `(N) MeshTerm` title and notifies (toast, sound). "Mentions only" and "Nothing" stay available per channel.
- No migration: a stored NULL means the default, so channels never changed now get `all`. A channel someone had set to "Mentions only" was also stored as NULL (it was the default) and becomes `all`; set it again if wanted.

State: `typecheck`, `lint`, `test` (755), `test:e2e` (186 passed, 7 skipped) green.

### CR-004 Themes: planned (2026-10-22)

- The user pasted CR-004 (theme loader, picker, light/dark Default, Retro Terminal, effects layer, Cyberpunk, per-theme baselines). Saved as `memory-bank/cr-004-themes.md`; plan in `memory-bank/cr-004-plan.md` (phases A1, A2, B, C, D, E, F). Phase A is split into server (A1) and client (A2).

### CR-004 Phase A1: theme registry, safe serving, hot reload, API (done 2026-10-22)

- The user asked to build CR-004 phase after phase without stopping, unless a question comes up.
- **Shared:** `ThemeManifest` (Zod, CR §4.2) with path rules (relative, inside the folder, allowed types), `ThemeDTO`/`ThemesDTO`, WS `theme.changed`, `MESHTERM_THEMES_POLL`.
- **Server:** `ThemeRegistry` over the built-in folder and `/data/themes` (created on start): validation, content hash, overrides (a broken user copy never replaces a built-in), warnings for external `url()`s and `minAppVersion`. `ThemeWatcher` (chokidar 5.0.0, 300 ms debounce, polling option) publishes `theme.changed`.
- **Routes:** `GET /api/themes` and `GET /api/themes/default` (public: the sign-in page is themed too), `PUT /api/themes/default` (admin, audited), `POST /api/themes/:id/duplicate` (admin, audited). Theme files moved from `@fastify/static` to a registry-backed route: allowlist, traversal and symlink checks, `?v=<hash>` immutable caching, ETags.
- **Default** `theme.json` gained `preview` and `description` (the manifest now requires `preview`).
- **Tests:** manifest schema; registry (viewer filtering, id/folder mismatch, missing files, `minAppVersion`, hash covers served files only); integration (listing, file allowlist, 10 traversal variants, symlinks (not on Windows), caching and 304, server default, hot reload add/edit/remove, override and broken override, Duplicate).
- README and `.env.example`: `MESHTERM_THEMES_POLL`.

State: `typecheck`, `lint`, `test` (798, 1 skipped), `test:e2e` (186 passed, 7 skipped) green.

### CR-004 Phase A2: theme runtime, no flash, modes, Appearance (done 2026-10-22)

- **No flash:** `public/theme-boot.js` (blocking, external, so the CSP is unchanged) applies the saved theme and mode before the first paint, and handles `?theme=<id>` for one load.
- **Runtime** (`src/theme/`): `applyTheme` preloads the new stylesheet as `media="print"` and swaps it in on load (failed loads keep the old theme; a newer switch wins), loads mode CSS and manifest fonts, sets `data-mt-theme` / `data-mt-mode` and the color-scheme meta, and fires `theme:applied`. `ThemeRuntime` picks forced → preview → chosen → server default → Default, follows System mode live, re-applies on `theme.changed`, and saves the choice as `meshterm.theme`.
- **Consumers:** `useThemeChange` now listens for `theme:applied`; map, map picker, charts and the favicon badge recolor, and theme sounds reload. Mini maps and sparklines are SVG with CSS variables, so they follow on their own.
- **Default** is `colorScheme: "auto"` with the dark and light palettes under `data-mt-mode` (`data-mt-scheme` is gone). New token `--mt-font-display` on headings.
- **Settings → Appearance:** theme cards with swatches, badges and admin-only errors; hover/focus preview (not with reduced motion); mode System / Light / Dark; admins: server default and Duplicate. A theme shortcut in the user menu.
- The notification settings note still said channels notify only on mentions; fixed.
- **Tests:** controller units (pick, mode, storage failures, swap order, failed load, a newer switch winning), Appearance component tests, e2e `themes.spec` on a new `theme` instance (fixed data folder with a test-only `contrast` theme): switch without reload, reload with the app's JS blocked still shows the theme (no flash), hover preview, System/Light/Dark live, `?theme=`, server default for a fresh browser, drop-in folder appearing within 2 s, live edit, removal fallback, and map paint, sparkline, chart canvas and favicon recoloring. CSP walk includes Appearance. Visual baselines: Appearance (win32 + linux). Playwright now emulates a dark color scheme, so the existing baselines (Default Dark) didn't change.

State: `typecheck`, `lint`, `test` (810, 1 skipped), `test:e2e` green.

### CR-004 Phase B: THEMING.md and the hook audit (done 2026-10-22)

- **Hook registry:** `packages/shared/src/theme-hooks.ts` lists all 490 hooks with their states and variants (generated once from the code and the architecture table, then curated). An ESLint rule checks every literal hook, state and variant against it; the e2e crawl (`hooks.spec.ts`) checks what the screens render.
- **Gaps the crawl found, fixed:** the node table's header row (`node-table-head`) and name links (`node-dm-link`), the map's OpenStreetMap credit link (`map-attribution-link`); registry entries for `traffic-window`, the `select` variants of the toolbar filters and the chart `range` / `zoomed` states.
- **Tokens:** `tokens.css` regrouped under `@group` comments with a note per token (values unchanged, checked).
- **THEMING.md** (CR §5.1, all ten topics) with generated token and hook references (`pnpm docs:tokens`, `--check` in CI). README section "Themes"; Settings → Appearance links to the guide.
- **Walkthrough test:** an e2e test takes the walkthrough's CSS straight from THEMING.md, installs it as a user theme and checks the result.
- `scripts/visual-baselines-linux.sh` takes `GREP` to rewrite only matching tests.

State: `typecheck`, `lint`, `format`, `docs:tokens --check`, `test` (818, 1 skipped), `test:e2e` green apart from one mobile dashboard activity-feed run that passed 3/3 on its own (watching it).

### CR-004 Phase C: Retro Terminal and Retro Terminal Amber (done 2026-10-22)

- **Themes:** `themes/retro-terminal/` (green) and `themes/retro-terminal-amber/` (imports the green CSS, overrides nine colors). Monospace everywhere (IBM Plex Mono, OFL, bundled), square corners, no shadows or motion, reverse-video titles, one hue with brightness steps and symbols for status, terminal beeps. All text ≥ 5.5:1 contrast in both (checked against every background the palette uses).
- **Log-line messages from CSS:** `[17:22] <RDG> text`, `> <MTB>` for ours, `[..] [->] [~>] [ok] [!!]` delivery marks, `--- Thu, Oct 22 ---` day separators; `#channel`, `@peer`, `(3)` in the list; `[#####-----]` batteries; `*** RDG · …` toasts.
- **Hooks added for this (Phase B gaps):** `message-time-relative` / `message-time-clock` and `day-separator` (hidden in Default, so its baselines didn't change).
- **Charts:** `--mt-chart-N-dash` tokens read by the chart bridge; Retro tells series apart by dashes.
- **Not done here:** the base map stays in OpenStreetMap colors until Phase E's `map-style.json` (node dots, labels and mini-map tiles already follow the theme); effects (`crt`, `scanlines`) arrive with Phase D; reactions aren't rendered in threads yet (Messages Phase 4), so there's no `* K7AB reacted` line.
- **Tests:** e2e (both selectable, the font loads, clock time shown and relative time hidden, `[` / `<` / delivery marks from CSS), `parseDash`, and a guard that no app source names a theme id. Appearance baselines updated (win32 + linux).

State: `typecheck`, `lint`, `format`, `docs:tokens --check`, `test` (825, 1 skipped), `test:e2e` green.

### CR-004 Phase D: effects overlay (done 2026-10-22)

- One `fx-layer` over the page (fixed, no pointer, no layout), `--mt-z-fx`. The theme's manifest `effects` become `<html data-mt-fx="crt scanlines">`, set before the first paint by the boot script and kept live by the runtime.
- "Enable theme effects" in Settings → Appearance (per browser, `meshterm.effects`). Forced off under `prefers-contrast: more`; `flicker` dropped under reduced motion. The optional FPS guard was left out (CR marks it optional).
- Retro Terminal's `crt` and `scanlines`: static gradients, faint enough to keep muted text at 4.5:1.
- THEMING.md's effects section rewritten for authors.
- **Tests:** `activeEffects` units, the toggle (component), e2e: effects from the manifest, clicks go through the layer, no sideways scroll, set before the app's JS, toggle and `meshterm.effects`, contrast and reduced-motion overrides; scrolling Dashboard and Nodes with effects on keeps ≥ 85 % of the frames it gets without them.

State: `typecheck`, `lint`, `format`, `docs:tokens --check`, `test` (828, 1 skipped), `test:e2e` (201) green.

### CR-004 Phase E: Cyberpunk and per-theme map styles (done 2026-10-22)

- **`map-style.json`:** validated on the server (background and raster layers, allowlisted paint, plain values; tile URLs ignored with a warning, vector layers accepted but not drawn); applied on the map page and map picker by swapping only the base layers (camera, dots and labels stay; tiles still come only from `/api/tiles`; the credit always shows). Mini maps get the equivalent CSS filter and background.
- **Cyberpunk (Neon District):** see architecture.md. All text ≥ 5.1:1. Map: inverted, blue-shifted tiles with glowing dots (`--mt-map-node-glow`). Glitch toasts and pulses only without reduced motion.
- **Retro and Amber** now restyle the main map too (grey over phosphor).
- **Not built:** chart glow (uPlot draws on canvas without shadows; Cyberpunk uses neon series colors on a violet grid) and magenta traceroutes / cyan neighbor links (the map has no such layers yet).
- **Tests:** map-style validation (server); e2e: Cyberpunk selectable with Orbitron loaded, glitch-in only without reduced motion; a live theme switch on the map changes the base paint and layer set while the camera, node layers, tile proxy and credit stay, and mini maps follow (and go back to no filter on Default).

State: `typecheck`, `lint`, `format`, `docs:tokens --check`, `test`, `test:e2e` green.

### CR-004 Phase F: per-theme baselines and contrast (done 2026-10-22)

- **Visual matrix:** Default Light, Default Dark, Retro Terminal, Retro Terminal Amber and Cyberpunk at 1280 and 390 px on every visual screen (dashboard, map, channel, DM, node list, cards, table, drawer and charts, device settings sections, notification toast, bell and settings, appearance), plus effects-on runs of Retro and Cyberpunk at 1280. 140 new baselines per platform (win32 + linux), looked at; the existing Default Dark ones didn't change.
- **CI cost control:** every push/PR runs Default Light + Dark on everything and a Retro/Cyberpunk smoke set; the full matrix runs nightly and when themes, `tokens.css` or the hook registry change. Playwright runs in two shards; screenshots are uploaded as artifacts.
- **Contrast:** axe-core `color-contrast` per theme on nine screens. It found one problem, fixed: Retro's short-name chips inside reverse-video card headers. Section counts in Retro's inverted headers also inherit the header color now.
- **Fixes along the way:** the mini-map visual test now ignores tiles outside a mini map's window (Cyberpunk's clip-path makes Chrome skip lazy-loading them); the effects e2e scrolls the toggle into view (four theme cards push it down).
- **CR-004 overall (§13):** `?theme=` override, README themes section and the "no component names a theme" guard are in (Phases A2–C). CR-004 is complete.

State: `typecheck`, `lint`, `format`, `docs:tokens --check`, `test`, `test:e2e` (PR set) and `test:visual` (full set) green.

### CR-005: Field Kit redesign planned (2026-11-01)

- Four visual directions were mocked up as artifacts (Ops Console, Field Kit, Spectrum, Beacon); the user picked **Field Kit**, kept everything in it and asked for all three accents (signal orange, amber, moss).
- The Field Kit mockup was extended to every main screen (Overview, Messages, Map, Nodes, node drawer, Settings with LoRa and the apply flow) and saved in `memory-bank/mockups/field-kit/` (excluded from Prettier and ESLint).
- CR: [cr-005-field-kit.md](cr-005-field-kit.md); plan: [cr-005-plan.md](cr-005-plan.md), phases K0–K7. Open questions in CR §12 are built with their defaults unless the user answers otherwise.

### CR-005 Phase K0: accents and the Field Kit palette (done 2026-11-01)

- **Accents** (a generic theme feature): manifest `accents` (1–6, first = default), `<html data-mt-accent>` set by the boot script (saved per theme in `meshterm.theme`, or `?accent=` for one load) and by the runtime without reloading the stylesheet; `theme:applied` carries the accent so the map, charts, sparklines and favicon re-read tokens. Settings → Appearance has an Accent picker (`accent-picker`, `accent-option`) for themes that offer accents.
- **Map style per mode:** manifest `mapStyleModes {light, dark}`, checked by the registry like `mapStyle`.
- **Field Kit is the Default theme** (id `default`, name "Field Kit", version 2.0.0): basalt dark and survey-paper light palettes, signal orange / amber / moss accents, Archivo (condensed via `--mt-font-display-stretch: 72%`, uppercase titles) and JetBrains Mono bundled (OFL), a darkened map at night and a paper-toned map by day. Light-mode accents and statuses were darkened from the mockup to pass AA on the sunken surface.
- **Classic** keeps the old Default look as a built-in theme.
- **New base tokens:** `--mt-text-faint`, `--mt-border-strong`, `--mt-accent-soft`, `--mt-font-display-stretch`.
- THEMING.md: Accents section, `mapStyleModes`, the width token, Field Kit and Classic in the built-in list; references regenerated.
- **Tests:** manifest (accents, `mapStyleModes`), registry (per-mode map styles, every built-in theme loads cleanly), `resolveAccent` / `applyAccent` / `applyTheme` with an accent, saved accents, the Appearance picker, e2e (accent live, per theme, before the app's JS, `?accent=`; Field Kit's map style follows the mode; Classic for the no-filter map), contrast for Field Kit × 3 accents × 2 modes and Classic; visual baselines re-recorded (Default is now Field Kit; Classic and two accent runs added to the full set).

### CR-005 Phase K1: header tabs and the radio status band (done 2026-11-02)

- **Shell:** the sidebar and the phone nav drawer are gone. The header has the brand, the main navigation as tabs (Dashboard, Messages, Map, Nodes, Settings; unread count on Messages), a light/dark button for `auto` themes, the bell, a **station pill** for my node (opens its details) and the user menu. Below 768 px the tabs get their own scrolling row.
- **Status band** under the header: Link (state + TCP host:port), Freq, Preset (SF/BW), Region, Ch util, Air TX, Battery + voltage, Last packet (ticks every second), Uptime; warn/danger states from the dashboard thresholds; dashes until data arrives.
- **`loraSummary`** (shared): preset parameters, region band table and the firmware's frequency slot (djb2 of the primary channel name, `channel_num`, override, offset), checked against the official apps (US LongFast 906.875, MediumFast 913.125, MediumSlow 914.875, ShortFast 918.875, LongSlow 905.3125; EU_868 869.525).
- **Build:** zod and `zod-config.ts` now share a chunk. The new shell pulled zod into a shared chunk that ran before the entry chunk's `zod-config`, so zod's JIT probe tripped the CSP.
- **Themes:** Field Kit uppercases the wordmark and tabs; Retro keeps reverse-video tabs and draws the band as a dashed status line; hooks and tokens removed or added are listed in THEMING.md ("Changes that affect themes").
- **Tests:** `loraSummary`, the band (values, dashes, warn/danger), station pill and mode button, shell hooks and tab order; e2e: tabs and band at both widths (FakeNode's US LongFast → 906.875 MHz), no sideways scroll, tab navigation, the station pill, the unread badge on the Messages tab; CSP walk clean; visual baselines re-recorded (win32 + linux; Retro rewritten in full after a sub-threshold fix).

### CR-005 Phase K2: the Overview (done 2026-11-02)

- **The tab and page are "Overview"** (route still `/dashboard`).
- **Hero map:** my mesh on the base map (static tiles through the tile proxy, themed like the mini maps), nodes heard in the last 2 h as teardrop pins (a click opens the node), range rings and dashed lines to nodes heard directly; the headline ("3 of 6 nodes on the air", direct / nearest / farthest) on a fade; a legend and "Open full map".
- **Conditions:** three arc gauges for my node (channel util with the warn tick, air TX, battery with voltage). **Needs a look** with diamond markers. **Field log** (the activity feed). **Messages** as stacked areas with received / sent / busiest totals. **Roster:** my node, favorites, then the most recently heard (12 at most) as cards with callsign, bearing arrow, signal or hops, power, role · hardware and distance. **Mesh detail** (topology and packets by type), folded.
- The KPI cards are gone (their numbers are in the headline, gauges, status band and totals).
- **Tests:** `overview.ts` (hero nodes, headline wording, roster order and cap, framing, label culling, gauge arcs), the page (gauges and states, hero pins and drawer, roster, cards, totals and areas, mesh detail, empty state), e2e (landing page, pin → drawer, open full map, 300-node roster cap, mesh detail charts); visual baselines re-recorded.

### CR-005 Phase K3: Messages (done 2026-11-02)

- **List:** "MESSAGES" title with New, an All / Channels / Direct filter, search; rows with a tile (CH + index, or the callsign in a circle with the heard dot), a lock on private channels, time, unread count, and a preview (channels: "RDG: …", from the new `MessagePreview.fromNum`).
- **Thread header:** condensed caps title, "Channel 0 · Primary" or "!id · direct · 4.6 km NE · 7.25 dB · seen …", a key pill (Default key, public / Private / Unencrypted; Public-key encrypted / Channel key only); channels show the callsigns heard this hour, DMs an "On map" button.
- **Bubbles:** incoming on the left with a callsign avatar and a header "Ridge Repeater · 4.6 km · direct · 7.25 dB", mine on the right in the accent tint; reply quotes; clock time and delivery state with an icon in the bubble's foot; consecutive messages from one sender group; day pills and a "New" line before the first unread message.
- **Composer:** a rounded field that grows to 140 px, a round send button, and under them the destination ("CH 0 · LongFast", "DM · RDG") and a byte meter (warn past 170, error past 200 bytes).
- Retro keeps its log lines; Cyberpunk's bubble shapes moved to `message-bubble`.
- **Tests:** `thread.ts` (grouping, hops, path text, byte meter, unread index, heard this hour); list (tiles, private lock, channel preview, filter), headers (key pills, heard, destination), message list (groups, New line, path, reply quote), composer (meter states and fill); e2e send shows destination and bytes and reaches acked in the bubble's foot; visual baselines re-recorded.

### CR-005 Phase K4: Map (done 2026-11-02)

- **Tools:** a left column with zoom in / out, my node and fit all, then layer toggles for direct links and range rings (remembered in `meshterm.mapLayers`). A compass in the top right.
- **Layers:** dashed lines from my node to every node heard directly, colored by SNR quality with the SNR as a label; dotted 2 / 5 / 10 km rings around my node with labels. Both follow the theme and the light / dark switch without moving the camera.
- **Pins:** teardrops in the freshness colors (my node in the self color) with halo labels; the selected pin grows.
- **Nearest first** (from 1024 px): every node with a position by distance, with freshness, callsign, name and "4.6 km NE"; a click flies there and selects it.
- **Bottom sheet** instead of the popover: callsign, name, `!id`, pills (heard, role, approximate position), stats (distance, signal or route, RSSI, battery, ch util, uptime) and Message / Center / Details.
- README: how to use topographic tiles, and that MeshTerm only shows the OpenStreetMap credit today.
- **Tests:** layer builders (direct links only, ring radius and closure, antimeridian, nearest order), toggles remembered and junk ignored, style order and visibility, pin size; e2e (pin → sheet → Details, nearest list → sheet → Close, toggles remembered across reload, light / dark keeps the camera); visual baselines re-recorded.

### CR-005 Phase K5: Nodes page and node drawer (done 2026-11-02)

- **Nodes toolbar:** search, sort (last heard, distance, signal, battery, name, hops) and cards / table; filter chips with live counts (All, Heard 1 h, Direct, Routers, Favorites, Low battery < 35 %, Silent 2 h+); "More filters" for role, power, has position, density and columns. An empty state with Clear filters.
- **Cards** get the roster head (big callsign, name, bearing arrow, star). **Table:** Callsign, Heard, Signal (bars and dB, or "relayed" for multi-hop), distance with the bearing arrow, the CR's column order.
- **Drawer header:** the big callsign, long name, `!id · hardware` with copy, pills (heard, role, hops, MQTT, new today, firmware).
- **Overview:** a 3 × 3 stat grid (last heard, hops, SNR, RSSI, distance, bearing, battery, ch util, uptime), notes (battery forecast, silent router), "6.2 km NE of you" over the mini map, recent messages from the node on any channel or DM (new `?from=` on the messages API), then the detail sections ("Identity" is now "Device").
- **Telemetry / Signal:** threshold lines are labeled (Low 20 %, Critical 10 %, Throttle 25 %, 0 dB, LongFast floor −17.5 dB); notes for mains power, the SNR / RSSI scale, and nodes heard through relays.
- **Raw:** highlighted JSON (keys, strings, numbers, booleans, null).
- **Tests:** chips (each filter, counts, migration of old prefs), table cells, `batteryForecast`, `detailNotes`, `highlightJson`, the `?from=` route, drawer header / stats / notes / messages, e2e keyboard (Enter opens, arrows and End move between tabs, Escape returns focus); visual baselines re-recorded.

### CR-005 Phase K6: Settings (done 2026-11-02)

- **Layout:** "Settings" with the node and who is signed in; the section list (Device, Notifications, Appearance, then Account, Users, Audit log) with icons beside the page from 1024 px, a scrolling chip row on phones.
- **Device:** a header card (callsign, name, `!id · role`, hardware, firmware, region, config read, link), section tiles with an icon and a live line ("US · Long Fast · 3 hops", "2 of 8 slots in use"; one Modules tile with a chip row of modules), fieldsets as cards, a "changed" tag on edited fields, Advanced folded.
- **LoRa:** region, "use a modem preset", the frequency readout ("906.875 MHz · slot 20 · picked from the preset name “LongFast”"), preset cards (SF · bandwidth, data rate, faster ↔ farther), TX power slider bounded by the region's limit, hop limit stepper.
- **Apply bar:** sticky, "N unsaved changes · Saving LoRa settings reboots the node", Discard, Review and apply. The review warns when a region or preset change would cut the node off; the apply progress shows four numbered steps.
- **Notifications and Appearance:** cards and switches; Appearance keeps the accent picker.
- **Tests:** preset cards → edit, frequency per region and preset, TX limit and stepper, apply bar count and Discard, review warning, tile summaries; e2e preset change → review warning → apply → verified against FakeNode; a new `device-lora` visual shot; baselines re-recorded.

### CR-005 Phase K7: themes, baselines, docs (done 2026-11-02)

- **Themes:** walked Retro Terminal, Amber and Cyberpunk over every screen. New token `--mt-radius-pill`: chips, pills, the station pill, the map legend, switches and the apply bar are square in Retro and Cyberpunk. Phones: the apply bar's buttons wrap when they don't fit, the preset scale wraps. Slider accent color in settings. Contrast (axe) passes for every theme, mode and accent.
- **Baselines:** the full set (Field Kit dark and light, Classic, Retro, Amber, Cyberpunk at 1280 and 390 px, effects on, accent runs now including the LoRa settings) re-recorded on win32 and Linux.
- **Docs:** THEMING "Field Kit, the reference theme" and the new token; README screenshots (`docs/screenshots/`, made with `README_SHOTS=1`); architecture, DECISIONS.
- **CR-005 is complete.** Left over: the Traceroute action (no client flow yet), the Retro map's black tile in headless baselines.

### Topographic base map (done 2026-11-02)

- The Overview and the Map page show OpenTopoMap tiles by default; the mountain button on the Map page and Settings → Appearance → Map switch this browser to the street map (remembered). The Map page swaps tiles without moving the camera.
- Server: `MESHTERM_TOPO_TILE_URL`, a second tile cache in `/data/tiles-topo` behind `/api/tiles/topo/…`, zoom capped at 17.
- Credits: OpenStreetMap, plus SRTM and OpenTopoMap (CC-BY-SA) on the topographic map, on both maps.
- Tests: the topo route and its separate cache, preference default and storage, credits, tile source zoom, the Appearance switch, e2e (default, switch, camera kept, Overview follows); baselines re-recorded.

### Bug review (done 2026-12-23)

A read through the whole project; every bug below was traced in the code and fixed, most with a regression test.

- **Security:** a percent-encoded path (`/%61pi/…`) skipped the session, CSRF and role checks with `MESHTERM_AUTH=local`; the guard now also checks the matched route. Sockets close when their session ends. Signing out (or an expired session) clears what the browser had cached and staged. An initial admin name nobody could sign in with is refused at startup.
- **Connection:** overlapping reconnect/stop no longer crash the server or reconnect after a stop. A node's new static IP survives a restart. Messages left "sent" by a restart time out. Refresh and maintenance answer 409 when the node is offline.
- **Data:** times over 24 h ahead and coordinates off the globe are ignored; stale packets don't overwrite RSSI; deleted DMs don't come back on reconnect; changes without a reboot (channel names) reach the database.
- **Device settings:** restoring turns channels back on and off; importing a backup without secrets doesn't clear them; the review lists module changes; a new or imported channel doesn't inherit the slot's old position sharing or MQTT uplink; fixed-position coordinates aren't sent while it is off; list fields can be typed into; a typed confirmation counts for one review; a missed apply result no longer locks the page.
- **Browser:** a draft stays out of the next conversation; live charts keep the newest report in view; "Show on map" works on the map page; bell summaries and reactions can be read; the first handshake after opening the page is picked up; smaller fixes (theme copy ids, node ids, mention keywords, map picker, LoRa bandwidths).
- **Known, not changed:** newer LoRa presets and regions aren't in `shared/lora.ts` (shown without parameters or frequency).

### Nightly visual failures (done 2026-12-23)

- The Retro device screens at 390 px (settings, channels) failed on any date or hour with two digits: "Config read" then wraps, and the test scrolled to another place before masking it. The visual tests now replace that text before they interact with the page. The baselines were right and didn't change.

### Request a node's position (done 2026-12-23)

- The user asked for it. "Request telemetry" in the node drawer has a new choice, "Position (location)", with the same rules as the other kinds: admins only, up to 3 hops, one request per node per 5 minutes (shared by all kinds), 60 s to answer, audit log.
- The request is a `POSITION_APP` packet with `want_response` and only a time. Our own location isn't sent, and the node keeps the position it had for us (checked in the firmware source; an empty packet would store 0,0).
- The answer is stored as an ordinary position, so the drawer and map update. A node that doesn't share its position on the channel, or answered someone less than 3 minutes ago, doesn't send one: the toast says none came.
- FakeNode answers position requests from nodes that have one.

## Open items

- The user will confirm their node's firmware version and whether LAN smoke tests are possible.
