# Engineering Status — Doorway Relay

**Last updated:** 2026-12-04  
**Repository:** `ShoryaPratapSinghChandrawat/doorway-relay`  
**Target milestone:** Secure, reliable local single-workspace application with safely gated Ring integrations.  
**Disposition:** Local & single-instance container engineering candidate with compiled API server (`server/dist/`), SPA static serving, WAL-safe SQLite backup CLI, Railway Docker packaging, offline Node 22 application CI, and expanded regression coverage. **Not** Ring-verified, **not** formally audited/certified, and **not** automatically deployed to Railway from this workspace.

> **Branch note:** This session works on the fixed branch `arena/abc7b955-doorway-relay` branched from `main` at `94c734e36404a3458ece56ccae9aef1d4087a019`. No commit was made to `main`, and no PR, merge, deployment, or external Ring request was executed.

## 1. Baseline snapshot (commit `94c734e`, 2026-12-04)

Runtime: Node.js `v22.22.3` (`>=22.12 <23`), npm `10.9.8` (Linux x64 sandbox; `nvm` not installed because Node 22 is the system runtime).

| Command | Baseline outcome | Notes |
|---|---|---|
| `git status --short --branch` | Clean on `arena/abc7b955-doorway-relay` | Base commit `94c734e` (`Link contributor guidance from project README`) |
| `npm ci` | Fail (`ECONNRESET` fetching Node headers) | Sandbox egress allowlist excludes `nodejs.org`; `better-sqlite3` `node-gyp` requires local headers via `npm ci --nodedir=/usr/local` in this sandbox. Standard `npm ci` runs in GitHub Actions CI. |
| `npm ci --nodedir=/usr/local` | Pass (344 packages added, 345 audited) | Reported **13 vulnerabilities** (9 moderate, 3 high, 1 critical) at baseline. |
| `npm run lint` | Pass (0 warnings) | `eslint . --max-warnings=0` |
| `npm run typecheck` | Pass | Both `server/tsconfig.json` and `client/tsconfig.json` |
| `npm test` | Pass (**26 files / 137 tests**, 18.62s) | Hermetic Vitest suite blocking unmocked non-loopback network access |
| `npm run build` | Pass (1,948 modules, 466ms) | Client Vite bundle only (`dist/`); does **not** build/package the API server |
| `node scripts/secret-scan.mjs` | Pass (0 high-confidence, 10 review-only) | Scoped heuristic across 142 tracked files; review-only matches were test literals in `server/src/app.test.ts` |
| `gh workflow list` | 1 workflow (`Deploy GitHub Pages Showcase`) | **No application CI workflow existed.** Note: latest 2 Pages deploy runs on `main` (`45053537047`, `45053531409`) concluded `failure` at step `Deploy to GitHub Pages`. |

## 2. Audit classifications

| Area / Finding | Classification | Evidence (source / command / result) | Resolution on this branch |
|---|---|---|---|
| Missing application CI (only Pages workflow present) | **CONFIRMED** | Only `.github/workflows/pages.yml` existed; no workflow ran `npm ci`, lint, typecheck, tests, or client build. | Added `.github/workflows/ci.yml` for Node 22 (kept `pages.yml` separate). |
| `Sec-Fetch-Site: cross-site` bypassed when `Origin` header omitted | **CONFIRMED** | `server/src/api/middleware.ts` `requireTrustedOrigin` returned early on `if (!origin)` before checking `sec-fetch-site`. Pre-fix test returned HTTP `200` instead of `403`. | Moved `sec-fetch-site === 'cross-site'` check before `if (!origin)` + regression test in `server/src/app.test.ts`. |
| Unbounded `response.json()` in Ring OAuth token & profile fetches | **CONFIRMED** | `server/src/ring/oauth.ts` `exchangeAuthorizationCode` and `requestTokens` called `response.json()` with no byte cap (unlike `client.ts` and `playground-client.ts`). Pre-fix 2,000,001-byte test threw `SyntaxError` instead of rejecting on size limit. | Added 2 MB advertised + streamed `readBoundedJson` and error-body discard + regression test in `server/src/ring/oauth-client.test.ts`. |
| Vite dev server bound `0.0.0.0` with hardcoded `.e2b.app` host allowlist | **CONFIRMED** | `client/vite.config.ts` hardcoded `host: '0.0.0.0'` and `allowedHosts: ['.e2b.app']`, contradicting `docs/ARCHITECTURE.md`, `docs/SECURITY.md`, and `docs/DEPLOYMENT.md`. | Restored loopback default `127.0.0.1` (`VITE_HOST` opt-in) and opt-in `VITE_ALLOWED_HOSTS`. |
| Missing body cancel on oversized advertised `content-length` in Playground client | **CONFIRMED** | `server/src/ring/playground-client.ts` `readBoundedText` threw without calling `discardResponseBody(response)`. | Added `discardResponseBody(response)` before throw. |
| Potential unhandled rejection in WHEP timeout/abort `Promise.race` | **CONFIRMED** | `server/src/ring/playground-whep.ts` `PlaygroundWhepRelay.request` raced `operation` against `deadline`/`cancelled` without suppressing late rejection of `operation`. | Attached `operation.catch(() => undefined)`. |
| `assign` on resolved handoff with existing owner returned `already_owner` & allowed disabled non-demo user | **CONFIRMED** | `server/src/domain/handoffs.ts` `transitionHandoff` checked `ownerId` without `login_enabled = 1 OR is_demo = 1` and checked `already_owner` before `resolved`. Pre-fix test assigned disabled user without throwing. | Checked `current.status === 'resolved'` first and aligned owner SQL with `GET /api/users` + tests. |
| Mutation responses used hardcoded 24h stall threshold instead of `config.stallThresholdHours` | **CONFIRMED** | `server/src/app.ts` handoff create/classify/transition routes omitted `config.stallThresholdHours`. | Threaded `config.stallThresholdHours` through create/classify/transition + test in `server/src/app.test.ts`. |
| Duplicate numeric migration version applied first file before failing on PK constraint | **CONFIRMED** | `server/src/db/migrate.ts` `runMigrations` did not validate uniqueness of numeric version prefixes before executing SQL. Pre-fix test hit SQLite `UNIQUE constraint failed` after applying first file. | Added upfront duplicate-version guard + rollback/duplicate tests in `server/src/db/persistence.test.ts`. |
| Local simulator emitted legacy `data.subType` fallback instead of canonical `attributes.sub_type` | **CONFIRMED** | `server/src/cli/simulate-ring.ts` set top-level `data.subType`. | Updated to emit `data.attributes.sub_type`; verified with loopback `simulate:ring` smoke test. |
| Integration page hid `RING_EVENT_SOURCE` when OAuth credentials were absent | **CONFIRMED** | `client/src/pages/IntegrationPage.tsx` gated display on `status.credentialsConfigured` instead of `status.eventSource`. Pre-fix test failed to find `Playground source selected · unverified`. | Displayed `status.eventSource` whenever set + regression test in `client/src/App.test.tsx`. |
| WHEP UI ICE copy omitted mDNS/network identifier relay disclosure | **CONFIRMED** | `client/src/ring/PlaygroundLiveView.tsx` omitted mention that host/mDNS network identifiers in SDP are relayed via server to Ring without filtering. | Aligned UI copy with `docs/SECURITY.md` and `README.md` + test. |
| Client `apiRequest` threw raw `SyntaxError` on malformed JSON with `application/json` header | **CONFIRMED** | `client/src/api.ts` called `await response.json()` without catching parse errors, and `/api/auth/csrf` omitted explicit `credentials: 'same-origin'`. | Wrapped JSON parsing to return structured `ApiError` and added explicit `credentials: 'same-origin'` + test. |
| Lockfile dependency advisories (`npm audit`) | **CONFIRMED** | Baseline `npm audit` reported 13 advisories (`cross-spawn` critical, `body-parser` high, `react-router`/`react-router-dom` high, `minimatch` via `eslint`/`typescript-eslint` moderate). | Resolved via semver-compatible `npm audit fix` (`package.json` unchanged); `npm audit --audit-level=low` now reports **0 vulnerabilities**. |
| `README.md` described GitHub Pages URL without clarifying static showcase; mislabeled `BUILD_LOG.md` | **CONFIRMED** | `README.md` called Pages "live" without "static interactive showcase, not live backend"; `BUILD_LOG.md` contains an AI Disclosure Statement, not a build log. | Updated `README.md` wording, link label, provenance taxonomy table, and test counts. |
| Ring History Sync gate & 409 behavior | **ALREADY FIXED** | `server/src/app.ts` `POST /api/ring/playground/sync` returns `409 ring_playground_history_shape_unverified` with zero upstream calls; `config.ts` rejects Playground polling. | Preserved intact. |
| Ring-key webhook prevented from receiving `ring_playground` provenance | **ALREADY FIXED** | `server/src/ring/signature.ts` `identifyWebhookSource` requires `config.ringEventSource === 'ring_live'` for Ring HMAC key. | Preserved intact; covered by `server/src/ring/webhook.test.ts`. |
| Ring Token Exchange callback disabled by default | **ALREADY FIXED** | `RING_TOKEN_EXCHANGE_ROUTE_ENABLED` defaults to `false`; production config rejects `true`; returns `503` before parsing. | Preserved intact. |
| WHEP single-session, bounded SDP, same-origin `Location`, watermark CSS | **ALREADY FIXED** | `server/src/ring/playground-whep.ts` + `client/src/styles.css` (`object-fit: contain`, no crop/filter/transform/overlay). | Preserved intact; added race-rejection guard and ICE UI disclosure. |
| Login user-enumeration timing difference | **PARTIALLY CONFIRMED** | `server/src/app.ts` `POST /api/auth/login` skips `verifyPassword` when email does not exist; rate-limited to 12/15min per IP in single-workspace local demo. | Documented as remaining low-severity local-demo risk (not altered to avoid unnecessary scrypt churn). |
| Real Ring Playground API / Event History schema & Sync | **BLOCKED** | No real redacted `npm run ring:probe` report or live Ring credentials supplied in workspace. | Kept fail-closed (409). |
| Real browser WHEP media session & watermark visual review | **BLOCKED** | No authorized live Ring session or browser executable (Playwright/Chromium) in workspace. | Documented in `docs/HUMAN_VISUAL_REVIEW.md`; real WHEP remains **UNVERIFIED**. |
| GitHub Pages deploy failure on `main` (`45053537047`) | **UNVERIFIABLE** | `gh run view` log download host (`results-receiver.actions.githubusercontent.com`) is blocked by sandbox allowlist; API metadata shows failure at `Deploy to GitHub Pages` step. | Left `.github/workflows/pages.yml` separate; requires owner inspection of repo Pages settings/logs. |
| Docker / Redis / queues / microservices / public production deployment | **NOT IN SCOPE** | Single-workspace local SQLite design preserved; no production infrastructure authorized. | Explicitly excluded. |

## 3. Canonical provider provenance taxonomy

Existing SQLite CHECK constraints (`001_initial.sql`) and JSON API strings are preserved without mutating released migrations. UI, logs, API responses, and docs map to the canonical taxonomy as follows:

| Canonical term | Stored DB / API value | UI badge / display | Synthetic marker (`isSynthetic`) | Meaning |
|---|---|---|---|---|
| `MANUAL` | `manual` | **Manual** | `false` (`true` for seeded demo rows) | Human-created task; no Ring request or event ID. |
| `LOCAL_SIMULATOR` | `ring_simulated` | **Local · Simulated** | `false` for `npm run simulate:ring`; `true` (**Synthetic demo data**) for `npm run seed:demo` | Repository-controlled HMAC-signed local fixture. Not Ring-issued and not the Ring Developer Playground. |
| `MOCK` | *(never persisted)* | *(test-only)* | N/A | Mocked HTTP responses and injected fake `RTCPeerConnection` used inside Vitest. |
| `RING_PLAYGROUND_UNVERIFIED` | `ring_playground` | **Playground · Simulated** | `false` | Operator-configured Ring Developer Playground API access. Device/WHEP paths exist; History schema & real WHEP media remain unverified. |
| `RING_LIVE` | `ring_live` | **Ring · Live** | `false` | Reserved strictly for verified Ring-HMAC webhook events or opt-in legacy `ring_live` History when real evidence exists. **No live Ring evidence is present in this workspace.** |
| `UNVERIFIED` | *(feature-gated / documented)* | Explicit blocked/unverified notices | N/A | Unpublished/untested contracts: inbound Token Exchange callback body, legacy Event History parser, unreviewed Playground History schema (`ring_playground_recorded` reserved), and real WHEP browser playback. |

## 4. Process-local vs persisted state

| State | Storage | Survives restart? | Notes |
|---|---|---|---|
| Users, workspace preferences | SQLite (`users`) | Yes | Passwords scrypt-hashed with random 16-byte salt. Demo teammates have `login_enabled = 0`. |
| Browser sessions & CSRF tokens | SQLite (`sessions`) | Yes (until 7d TTL) | Only SHA-256 hash of opaque session ID is stored; cookie is HMAC-signed, `HttpOnly`, `SameSite=Lax`, `Secure` in production. |
| Source events / inbox | SQLite (`source_events`) | Yes | Metadata + neutral summary only; no raw bodies or media. |
| Handoffs | SQLite (`handoffs`) | Yes | DB triggers enforce immutable `source_event_id` and state invariants (`002_handoff_invariants.sql`). |
| Activity audit trail | SQLite (`activity`) | Yes | Append-only; triggers reject `UPDATE`/`DELETE`. |
| Webhook receipts | SQLite (`webhook_receipts`) | Yes | Stores `request_id`, raw-body SHA-256 digest, provenance, `meta.time` for idempotency. |
| OAuth access/refresh tokens | SQLite (`ring_tokens`) | Yes | AES-256-GCM encrypted using 32-byte `TOKEN_ENCRYPTION_KEY` from `.env`; single-row store. |
| Integration evidence timestamps | SQLite (`ring_link_state`) | Yes | Records actual signed events / API successes / refresh status. |
| Playground access token | Server `.env` (`RING_ACCESS_TOKEN`) | Process config | Never persisted to SQLite, never returned to browser. |
| Playground device list & selection | Process memory (`PlaygroundDeviceSelection`) | **No** | Cleared on restart or when token/source identity changes. |
| Playground status tracker | Process memory (`PlaygroundStatusTracker`) | **No** | Reset on restart or identity change. |
| Active WHEP relay session | Process memory (`PlaygroundWhepRelay`) | **No** | At most 1 session per process, max 5 min TTL; remote DELETE attempted on stop/expiry/shutdown. |
| Rate-limit counters | Process memory (`express-rate-limit`) | **No** | Single-process only; no Redis/distributed store. |

**Topology assumption:** Strictly **single-workspace, single-process, single-node** on a local filesystem supporting SQLite WAL mode. Multiple API processes or shared network filesystems are unsupported.

## 5. Commits on `arena/abc7b955-doorway-relay`

Base commit: `94c734e` (`Link contributor guidance from project README`)

| Commit | Summary |
|---|---|
| `6c9e39e` | `ci: add Node 22 application CI workflow` |
| `1a72332` | `fix(security): enforce cross-site Fetch Metadata without Origin and harden OAuth/WHEP/Vite bounds` |
| `b24f017` | `fix(domain): tighten handoff transition consistency, immediate transactions, and migration checks` |
| `470e1e2` | `fix(client): display Ring source label accurately, clarify WHEP ICE copy, and guard malformed JSON` |
| `bf84e10` | `test: add security, concurrency, cookie, rate-limit, and webhook regression tests` |
| `872f418` | `chore(deps): resolve npm audit advisories via semver lockfile update` |
| `dbab228` | `docs: add ENGINEERING_STATUS.md, align docs/showcase, and fix local file:/// links` |
| `4244bf1` | `docs: record verified Application CI run URL in ENGINEERING_STATUS.md` |
| *(Railway pass)* | Compiled production server build (`server/tsconfig.build.json`), static SPA serving, `TRUST_PROXY` + `RAILWAY_PUBLIC_DOMAIN` fallback + aggregated startup errors, `ringApiLimiter`, constant-time dummy `scrypt` login check, expired session cleanup, WAL-safe `db:backup` CLI, `Dockerfile` + `scripts/docker-entrypoint.sh` + `.dockerignore` + `railway.json`, CI Docker smoke job, and updated deployment docs. |

## 6. Verification and CI evidence (2026-12-04)

- **Lint:** `npm run lint` — PASS (0 warnings).
- **Typecheck:** `npm run typecheck` — PASS (server & client).
- **Tests:** `npm test` — PASS (**26 files / 158 tests**, up from 137 baseline; +21 regression tests, 0 skipped/weakened).
- **Build:** `npm run build` — PASS (compiles Express server & CLI to `server/dist/` excluding tests, plus Vite 8.3.4 client bundle: 1,948 modules; `dist/index.html` 0.53 kB, CSS 32.19 kB, JS 355.27 kB).
- **Compiled production server smoke:** `node server/dist/index.js` with `NODE_ENV=production`, `TRUST_PROXY=1`, `RAILWAY_PUBLIC_DOMAIN` — PASS (`/api/health` 200, `/` and `/handoffs/*` SPA fallback with `no-cache`, hashed `/assets/*.js` with `immutable`, missing `/assets/*` & `/api/*` JSON `404`, `registrationOpen: true`, `HttpOnly; Secure; SameSite=Lax` cookie, aggregated startup errors without secret values, live online `db:backup:prod`, graceful `SIGTERM`).
- **Dependency audit:** `npm audit --audit-level=low` — PASS (**0 vulnerabilities**, down from 13).
- **SQLite migration smoke:** `npm run db:migrate:prod` twice on fresh temp DB — PASS (migrations 1, 2, 3 applied once; repeat idempotent; 0 FK violations; `integrity_check=ok`).
- **Demo seed & prod guard:** `npm run seed:demo` created 3 users and 8 synthetic events (`is_synthetic=1`); `NODE_ENV=production npm run seed:demo` exited non-zero without creating DB.
- **Local simulator smoke:** `npm run simulate:ring -- button_press` and `motion_detected` (canonical `attributes.sub_type`) against loopback Express server returned HTTP `200 accepted` (2 `ring_simulated` events with `is_synthetic=0`, 2 receipts, 0 FK violations).
- **Offline probe guard:** `RING_ACCESS_TOKEN= RING_EVENT_SOURCE=ring_playground RING_HISTORY_DEVICE_ID= npm run ring:probe` exited 1 (`No Playground token is configured`) with zero network calls.
- **Secret heuristic:** `node scripts/secret-scan.mjs` — PASS (0 high-confidence matches; heuristic only, not a dedicated scanner).
- **GitHub Actions Application CI:** Passed on `arena/abc7b955-doorway-relay` (`0590ff1`, run <https://github.com/ShoryaPratapSinghChandrawat/doorway-relay/actions/runs/47279783059>, `verify` 53s + `docker-smoke` 49s) and on `main` (`ea84baf`, run <https://github.com/ShoryaPratapSinghChandrawat/doorway-relay/actions/runs/47280380844>). `Deploy GitHub Pages Showcase` also passed on `main` (<https://github.com/ShoryaPratapSinghChandrawat/doorway-relay/actions/runs/47280380770>).

## 7. Blocked live Ring prerequisites & owner decisions

All items below remain **BLOCKED** pending explicit owner input/authorization:

1. Live Ring credentials and authorized Ring Developer Playground / device access (local `.env` or Railway service variables only; never paste into chat/commits).
2. Real, privacy-reviewed, redacted `npm run ring:probe` report (devices + Event History) to unblock Event History adapter design and `ring_playground_recorded` provenance.
3. Explicit owner approval before enabling History Sync (remains HTTP `409` fail-closed).
4. Explicit owner approval and execution of a real browser WHEP session plus human visual review confirming mandatory Ring watermark visibility (`docs/HUMAN_VISUAL_REVIEW.md`).
5. Official confirmation of Ring's unpublished inbound Token Exchange callback body/headers/acknowledgement before enabling `RING_TOKEN_EXCHANGE_ROUTE_ENABLED`.
6. Owner execution of the Railway deployment using `railway.json` / `Dockerfile` with a mounted `/data` volume (`numReplicas: 1`), `SESSION_SECRET`, `TOKEN_ENCRYPTION_KEY`, and public domain (`docs/DEPLOYMENT.md`).
7. ~~Investigation of the GitHub Pages deployment failure on `main`~~ — **Resolved:** `Deploy GitHub Pages Showcase` passed on `main` (`ea84baf`, run `47280380770`). Added `wrangler.jsonc` (serving `./site`) and `.node-version` (`22`) for optional Cloudflare Workers Static Assets showcase deploys.
8. Any future license, copyright, or third-party asset/integration rights changes (`LICENSE` MIT held by Shorya Pratap Singh Chandrawat preserved unchanged).

## 8. Remaining risks & highest-value next work

- **No real-browser E2E/visual verification:** UI & keyboard navigation are tested in jsdom, not Chromium/Playwright; CSS responsive breakpoints and live Ring watermark visibility have not been visually verified in a real browser.
- **Scheduled off-host backup retention:** `npm run db:backup` / `db:backup:prod` creates verified online WAL-safe backups, but off-volume shipping and retention remain operator-managed.
- **SQLite file encryption & key management:** Only `ring_tokens` columns are encrypted; losing `TOKEN_ENCRYPTION_KEY` orphans stored Ring tokens.
- **Single-instance limit:** SQLite plus in-memory rate limits, Playground device selection, and active WHEP session require `numReplicas: 1`.
- **Highest-value next work:**
  1. Deploy the branch to Railway following `docs/DEPLOYMENT.md` (`SESSION_SECRET`, `TOKEN_ENCRYPTION_KEY`, `/data` volume, public domain) and register the first coordinator account.
  2. Run `npm run ring:probe` with a short-lived Playground token and supply the reviewed redacted report so Event History parsing/Sync can be implemented on real evidence.
  3. Complete a real browser visual + WHEP watermark check following `docs/HUMAN_VISUAL_REVIEW.md`.
  4. Resolve the GitHub Pages deployment step failure on `main` after inspecting repo Pages settings/logs.
