# NEXLY — Engineering Audit (2026-12-30)

Scope: full repository at `0eaf1cf` (branch `arena/f40626c4-nexly-ai`), Supabase organization
projects, Vercel account projects, and live runtime verification against a local PostgreSQL.

## Baseline verification (before changes)

| Check | Result |
|---|---|
| `tsc --noEmit` | PASS |
| `next build` (with `DATABASE_URL` set) | PASS |
| `eslint .` | **FAIL — 8 errors** (see P0-4) |
| `node scripts/verify-e2e.mjs` (live HTTP) | **20/20 PASS** after harness fix (P1-15) |
| `scripts/verify-integrations.ts` (mock GitHub/Vercel/AI) | Cannot run as shipped (needs `tsx`, env) — see P1-15 |

## Existing functionality (verified working)

- **Auth:** email/password (bcrypt), hashed session cookies (httpOnly, 14d), demo accounts, rate limiting, audit log.
- **Persistence:** PostgreSQL + Drizzle — users, sessions, settings, encrypted provider credentials & integration tokens (AES-256-GCM), projects, instructions, files, messages, builds, checkpoints, usage, audit. Tenant-scoped queries everywhere + RLS policies (`src/db/0001_rls.sql`, role `nexly_app`). RLS tenant isolation verified live.
- **Agent:** Plan/Build/Chat modes strictly enforced (read-only tools outside Build). Local deterministic architect generates real projects for react/next/html/node stacks; isolated esbuild compilation; sandboxed iframe preview with CSP; build-failure checkpoint + automated repair loop. External adapters (OpenAI-compatible, Anthropic, Gemini, DeepSeek) with tool calling, circuit breakers, retry/backoff, budget gates (paid calls require explicit opt-in + monthly budget), usage/cost logging, fallback chain.
- **Workspace UI (existing):** file explorer, code editor (autosave checkpoints on edit), preview with desktop/mobile viewport, terminal/diagnostics, instructions manager, checkpoints modal, GitHub/Vercel modals, ZIP download.
- **GitHub:** OAuth + PAT connect, repo create/link, Git Data API sync (blobs→tree→commit→ref), pull with checkpoint, branches/commits listing. Explicit authorization required for writes.
- **Vercel (in-app):** OAuth + token connect, GitHub-backed project creation, encrypted env submission, deploy requires verified build + linked repo + authorization; live URL shown **only** when Vercel reports `READY`.

## Broken functionality

### P0 — must fix
1. **No database available out of the box.** `src/db/index.ts` throws at import when `DATABASE_URL` is unset, so `next build` fails on a fresh clone/Vercel without env. *Fix: dev PGlite server (`scripts/dev-db.mjs`) + env-driven drizzle config + documented checklist. Production still requires a real `DATABASE_URL`.*
2. **Missing landing asset:** `/images/hero-orbit.png` referenced but absent (`public/` only had `favicon.svg`) → broken hero image.
3. **`drizzle.config.json` hardcoded credentials** (`postgres:postgres@127.0.0.1:5432/app_db`). *Fixed: env-based `drizzle.config.ts`.*
4. **ESLint fails (8 errors):** `Navbar` uses `<a>` for in-app anchors; `setState` synchronously in effects in `ThemeToggle`, `WorkspaceClient`, `WorkspaceModals` (×2). CI lint gate would fail.
5. **Credential encryption fallback:** `encryptionKey()` falls back to `DATABASE_URL`, then a hardcoded string, if `SESSION_SECRET`/`SECRET_ENCRYPTION_KEY` is unset — silently decryptable by anyone with the source. *Fix: require a secret in production.*
6. **OAuth connect redirect hardcodes `http://localhost:3000`** for unauthenticated users — broken on Vercel/preview hosts. *Fix: derive origin from request / `NEXT_PUBLIC_APP_URL`.*

### P1 — spec gaps (priority order)
7. **Workspace panel order ≠ product spec:** files left / chat right. Spec: left = navigation & projects, center = conversation, right = Preview/Code/Files/Terminal/Build tabs.
8. **No independent conversations:** messages are flat per project; no conversation threads, no "New Chat", conversation search doesn't exist.
9. **Composer gaps:** no stop-generation, no attachments, no retry affordance.
10. **Streaming not surfaced:** provider `onDelta` is a no-op in the engine; Gemini adapter doesn't stream at all.
11. **No pinned projects / project search in workspace left panel.**
12. **No image generation or PDF export** (capability must be real or honestly gated).
13. Local-architect patch path mutates files without a pre-change checkpoint (external tools do checkpoint).
14. Explicit-provider selection path doesn't enforce remaining budget (only auto-route does).
15. **Test harness defects:** verify scripts hardcode `psql`/port 5432; README commands need `tsx` (not a dependency); no unit tests; no `.env.example`.
16. Duplicate `apiErrorResponse` implementations (`auth.ts` vs `security.ts`).
17. In-memory rate limiter + circuit breakers are per-instance (documented limitation; fine for single-instance/Vercel hobby, needs Redis/DB for scale).

## Database / Supabase findings

- Schema is Supabase-compatible PostgreSQL; `0001_rls.sql` verified live (tenant isolation under `nexly_app`).
- **Supabase organization audit (2026-12-30):** 6 projects exist (`flow-board-om-prod`, `Nexus Arcade`, `NEXUS EDUVERSE`, `healthplex`, `NEXUS APEX`, `flow-board`) — **all INACTIVE/paused**, database queries return "possibly not accessible". **None is a NEXLY project.** No tables were touched. Provisioning a dedicated `nexly` project + applying migrations is additive and reversible, but changes account state and needs an explicit go-ahead (plus a `DATABASE_URL` decision for Vercel). Migration SQL ships in-repo (`src/db/0001_rls.sql`, `src/db/0002_*.sql`).

## Vercel findings

- **No NEXLY project exists in the connected Vercel account** (search `nexly` → 0 projects). Nothing was deployed; no production env was touched.
- App code is Vercel-ready pending env (`DATABASE_URL`, `SESSION_SECRET`/`SECRET_ENCRYPTION_KEY`, optional OAuth/provider keys). Build requires `DATABASE_URL` at build time (P0-1). Dev-preview hosts need `allowedDevOrigins`.
- In-app Vercel deployment flow (for user projects) is implemented and honest (READY-only URLs).

## Security notes

- Good: bcrypt, hashed session tokens, AES-256-GCM credential vault, path traversal guards (`safeProjectPath`, workspace containment), preview CSP + sandboxed iframe, no arbitrary shell/`npm install` on host (allowlisted esbuild bundling), explicit authorization for GitHub/Vercel writes, budget gates before any paid call.
- Fix in this pass: P0-5 (encryption key), P0-6 (OAuth redirect), local patch checkpoint (P1-13).
- Accepted/documented: in-memory rate limits; demo endpoint creates accounts (rate-limited per IP).

## Repair plan (this session)

1. ✅ Checkpoint + audit (this file). 2. Core reliability: lint, encryption key, OAuth origin, hero asset, env/drizzle/test-harness fixes. 3. Workspace redesign to spec (left nav/projects/conversations · center chat · right tabs). 4. Conversations + pins (migration 0002, backward-compatible). 5. Streaming deltas (incl. Gemini SSE), stop button, composer attachments, retry. 6. Real PDF export + gated image generation (assets). 7. Unit tests + full E2E/integration rerun. 8. README/env checklist; Vercel/Supabase provisioning only with explicit authorization.

## Resolution status (2026-12-30, later same day)

All P0 items fixed and verified. P1 items 7–16 implemented. Final verification:
`tsc` clean · `eslint` clean (0 errors) · unit tests **20/20** · `next build` passes ·
E2E **24/24** · mock integrations **5/5** groups pass.

Notable reproduced defect found during repair: `drizzle-kit push` recreated `projects`
and `project_files` when 0002 added FKs, silently dropping RLS enablement
(`relrowsecurity=false`). Diagnosed via `pg_class`, fixed by re-applying 0001+0002,
and documented as a required post-push step in the README. Tenant-scoped app queries
protected data throughout (RLS is defense-in-depth under app-level `user_id` scoping).

Still open (require user decisions/credentials, by design):
- Dedicated Supabase `nexly` project provisioning (existing 6 projects are paused; untouched).
- Vercel project creation + deployment of the platform itself (code is ready; needs `DATABASE_URL` + `SECRET_ENCRYPTION_KEY`).
- Real GitHub/Vercel/AI-provider calls (mock-verified only; no credentials in sandbox).
- Image generation with a real key (honest 403/503 gating verified; success path mock-shaped but not live-tested).

## Post-implementation verification (2026-12-30)

Scope: prove genuine end-to-end function (not just compilation) after the repair/redesign implementation. No production deployment was made and no production env vars were changed.

### GitHub
- Branch `arena/f40626c4-nexly-ai` verified pushed at `56ada26e4166efdcbb4dbfa7decf536028b61005`; local == remote; tree clean before this pass. URL: https://github.com/omrajnexus31173/nexly.ai/tree/arena/f40626c4-nexly-ai

### Supabase
- Previously recorded project `nexly-platform` ref `gffujipfgqhrykwjexfa`: `get_project` returns 404 "Resource has been removed"; `list_projects` shows only the same 6 unrelated, paused projects — the recorded project no longer exists/is inaccessible in the connected account. Nothing was reset/overwritten anywhere.
- With explicit authorization, created NEW dedicated project `nexly-platform` — ref `szhdghyfdikpbbhotwwi`, org `ixutbgjogzdgvvbszest`, region `ap-south-1` (Mumbai, India), Postgres 17, `ACTIVE_HEALTHY` (all services healthy incl. pooler).
- Schema applied via Supabase migrations `create_nexly_core_tables` + `create_nexly_project_tables` (the new canonical `src/db/0000_schema.sql`: 15 tables, 23 FKs, 30 indexes), then idempotent `0001_rls.sql` + `0002_conversations_assets.sql`. Verified by introspection: 15/15 tables, `projects.is_pinned` + `project_messages.conversation_id` present, 12 RLS-enabled tables + 12 policies, role `nexly_app` NOBYPASSRLS.
- Live tenant-isolation probe: two throwaway users/projects inserted; under the RLS-enforced `authenticator` role with `app.user_id` set per tenant, each tenant saw exactly 1 project (visible_a=1, visible_b=1). Probe rows deleted; database left empty.
- `0000+0001+0002` also re-applied cleanly on local PGlite (12 RLS-enabled tables) — the same files work on both engines.
- This sandbox's outbound network cannot reach Supabase directly (pooler and direct connections rejected/terminated), so the app could not be pointed at Supabase from here; app↔schema compatibility is verified against the identical schema on PGlite, and the pooler reports `ACTIVE_HEALTHY`. First app→pooler connection will occur on Vercel.
- Supabase Auth config left untouched (NEXLY uses its own user store; Supabase Auth is unused by the app).

### Security fix in this pass
- OAuth `state` (GitHub/Vercel account linking) was unsigned base64url JSON containing `userId` — forgeable (account-linking login-CSRF). Now HMAC-SHA256-signed (`createOAuthState`/`verifyOAuthState` in `src/lib/security.ts`): signature over provider+payload, constant-time comparison, 10-minute expiry, random nonce; production requires `SESSION_SECRET`/`SECRET_ENCRYPTION_KEY`. Covered by 4 new unit tests (24/24 total pass).

### Functional verification (actual runs, this pass)
- `tsc --noEmit` clean · `eslint .` clean · unit tests **24/24** · `next build` PASS (all routes incl. integrations/assets/conversations).
- Live E2E (`scripts/verify-e2e.mjs`): **25/25 PASS** — health, landing, unauthenticated block, registration + welcome project, cross-user denial, plan/spec persistence, Chat + Plan read-only, Build 9+ files + compile + preview, CSS/data patch preserving instructions, syntax-error checkpoint repair, checkpoint/delete-safeguard/restore, ZIP export, unconfigured paid-provider block (zero external calls), NEXT/NODE/HTML stack previews, conversations + attachments scoping, pinning, real PDF (owner-scoped), image-gate refusal, RLS isolation, workspace/dashboard SSR.
- Mock integration suite (`scripts/verify-integrations.ts`): **5/5 groups PASS** (GitHub OAuth/token flows, Vercel deploy flow, model selection, provider-failure fallback, AES-256-GCM vault). These use local stub servers — real external calls remain **not verified** (no credentials).
- Manual page matrix (live server, demo session): `/` 200 · `/auth` 200 · `/dashboard` 307 unauth / 200 demo · `/settings` 307/200 · `/projects/new` 307/200 · `/projects/<id>` workspace 307/200 · `/api/projects` 401 unauth / 200 demo.
- Security greps: no non-`NEXT_PUBLIC_APP_URL` public secrets; no secret logging in app code (the only `console.log` is inside the generated-project scaffold template); no `eval`/`exec`/`child_process` in `src`; no hardcoded secret-shaped literals; audit-log details contain no tokens or keys.

### Vercel readiness
- Connected Vercel account (`omrajnexus31173`) reachable; **no NEXLY project exists there yet** and nothing is deployed; no NEXLY env vars exist to audit (none created/read/changed). Production build passes.
- Known serverless caveat (unchanged, documented): per-project build workspaces/previews use the local FS (`.nexly-workspaces/`, `.nexly-builds/`) — fine on long-lived hosts; on Vercel serverless this only survives a single invocation/ephemeral FS, so persistent previews need external storage or a worker. ZIP/full-source download works anywhere. In-memory rate limits are per-instance.
- To deploy (needs explicit authorization): create the Vercel project (Next.js) from this repo/branch, set `DATABASE_URL` (Supabase pooler for `szhdghyfdikpbbhotwwi`), `SECRET_ENCRYPTION_KEY`, `SESSION_SECRET`, `NEXT_PUBLIC_APP_URL`, optional OAuth/provider keys. Migrations are already applied on Supabase.

### Still not verified / open
- Real GitHub/Vercel/AI-provider API calls (no credentials) — mock-verified only.
- Image-generation success path with a real key (honest gating verified live).
- App server ↔ Supabase pooler connectivity from a network that can reach Supabase (sandbox egress blocked).
- Vercel deployment itself (not authorized yet).

## Infrastructure readiness (2026-12-30)

Scope: production-safe persistent storage + serverless readiness. No deployment, no purchases, no new external projects, no production env changes.

### Deployment source verification
- `git ls-remote origin arena/f40626c4-nexly-ai` = `b7848d61f838b50aba95356cb584d99b4ac2668a` (== local HEAD at phase start); tree clean. This branch/commit is the intended deployment source. Note: `main` still points at the pre-work baseline `0eaf1cf` — deploy from this branch directly, or merge to `main` first when deployment is approved (merge not performed; needs approval).

### Storage architecture (implemented)
Problem found: builds staged sources in cwd `.nexly-workspaces/<id>/` and wrote preview artifacts to `.nexly-builds/<id>/index.html` — both ephemeral/unshared on Vercel serverless.
Design (`src/lib/storage.ts`, adapter interface):
- **PostgreSQL = source of truth** (already true): source files, checkpoints (full snapshots), builds, conversations, messages, asset blobs. Survives any host.
- **Build staging = OS temp dir** (`fs.mkdtemp(os.tmpdir()/nexly-build-…)`), deleted in `finally`. Scratch only; re-materialised from PostgreSQL per build. Verified: zero staging leftovers after E2E.
- **Preview artifacts → Supabase Storage**: private bucket `nexly-previews` (created + verified live on project `szhdghyfdikpbbhotwwi`), keys `previews/<userId>/<projectId>/v<version>.html`, service-role REST access (server-only), ownership enforced in the preview route via PostgreSQL before fetch. Local dev falls back to `./.nexly-storage/`; **production without `SUPABASE_URL`+`SUPABASE_SERVICE_ROLE_KEY` throws a loud config error** instead of silently using ephemeral disk (builds still succeed from PostgreSQL sources; preview persistence failure is logged in build output + `previewStored:false`).
- Regression found & fixed during implementation: diagnostic-path normalization in `scaffold.ts` repair logic assumed the legacy `.nexly-workspaces/` prefix; temp staging broke auto-repair (E2E caught it: syntax-error repair check failed). Fixed at both layers (staging-agnostic stripping in scaffold + proper relativization in `build.ts`); E2E back to 25/25.
- Sandbox egress cannot reach `*.supabase.co` (curl 000), so a live Storage upload/download round-trip could not be run from here: bucket creation/verification done live via the Supabase API; adapter covered by unit tests with stubbed `fetch` (URL/headers/upsert/404/500 mapping) + local-adapter end-to-end via E2E. First real Storage REST call happens on Vercel.

### Options evaluated (costs/limits)
- **Supabase Storage (selected)**: inside the existing project; Free = 1 GB storage + 10 GB/mo bandwidth org-wide (shared with DB); Pro ($25/mo) includes 100 GB, overage $0.0213/GB-mo. Preview artifacts are ~50 KB–1 MB, versioned — free tier holds thousands of previews. Zero new vendors/credentials beyond the existing service-role key.
- Vercel Blob: simplest DX, but per-GB storage + operations + egress pricing, second vendor. Rejected for now.
- AWS S3: ~$0.023/GB-mo headline, plus request/egress fees and IAM/ops overhead. Rejected for now.
- Cloudflare R2: ~$0.015/GB-mo, 10 GB free, zero egress — cheapest at scale; revisit if preview egress approaches the free bandwidth pool.
No paid service was purchased or enabled; everything runs on the existing free-plan project.

### DATABASE_URL / connection strategy (re-verified)
- Supabase `db` + `pooler` services `ACTIVE_HEALTHY` today. Production URL: pooler `postgresql://postgres.szhdghyfdikpbbhotwwi:<password>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres`. Serverless note: prefer the transaction pooler (port 6543) under high instance counts; the app's `pg` pool (`max: 12`, reused via `globalThis` outside production) is compatible (no named prepared statements). `drizzle.config.ts` refuses localhost DBs in production. PGlite remains dev-only.

### Serverless compatibility review
- esbuild runs in-process (allowlist bundling, no shell) — compatible; `serverExternalPackages: ["esbuild"]` already set.
- Agent (SSE streaming) + build routes now declare `maxDuration = 300` and `dynamic = "force-dynamic"` (Hobby caps at 60s regardless; Pro allows 300s). Typical builds finish in ~1–2 s; provider calls have 15 s timeouts + circuit breakers.
- Uploads: agent attachments capped at 4 × 20 KB chars (≪ Vercel's ~4.5 MB body limit); prompts ≤ 6000 chars.
- Preview delivery: authenticated API route proxies artifact from Storage with strict CSP + `nosniff`; no FS dependency.
- `settings/rls` route reads `src/db/0001_rls.sql` from disk: added `outputFileTracingIncludes` so the file is bundled into the serverless function.
- Rate limits remain in-memory per instance (documented accepted limitation; move to DB/Redis when scaling beyond one instance).

### Required production env vars (where configured)
| Variable | Configure in | Notes |
|---|---|---|
| `DATABASE_URL` | Vercel project env (Production+Preview) | Supabase pooler string; password from Supabase dashboard |
| `SECRET_ENCRYPTION_KEY` | Vercel project env | `openssl rand -base64 32`; vault refuses prod without it |
| `SESSION_SECRET` | Vercel project env | Session signing + OAuth state HMAC key |
| `NEXT_PUBLIC_APP_URL` | Vercel project env + GitHub/Vercel OAuth apps | Must match callback URLs exactly |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Vercel project env | Dashboard → nexly-platform → Settings → API; server-only secrets |
| `GITHUB_CLIENT_ID/SECRET`, `VERCEL_CLIENT_ID/SECRET` | Vercel env + respective OAuth apps | Optional (PAT fallback exists) |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `DEEPSEEK_API_KEY` | Vercel env (platform scope) | Optional; per-user keys in Settings take precedence |

### Regression results (after infra changes, actual runs)
`tsc` clean · `eslint` clean · unit tests **32/32** (incl. 8 new storage tests) · `next build` PASS · live E2E **25/25 PASS** (preview artifacts now written via storage adapter; staging cleanup verified) · mock integrations **5/5 PASS**.

### Remaining blockers / next steps
1. **Your approval to deploy** (create Vercel project from `arena/f40626c4-nexly-ai` @ `b7848d6`+, set env vars above). Decision: deploy branch directly or merge to `main` first.
2. First live app→Supabase (pooler + Storage REST) connection happens at deploy; verify preview persistence across instances then.
3. Real credentials still needed for: GitHub/Vercel provider calls, AI providers, image-generation success path.
4. Lifecycle TODO: prune old preview versions in `nexly-previews` (retained for rollback now); move rate limits to shared store at multi-instance scale.

## Final integrity audit (2026-12-30)

Scope: storage failure handling, preview persistence, DB consistency, serverless constraints, security. Fixes limited to defects in these areas; no features added, no UI changes, nothing deployed/merged, Supabase project/db/bucket/history preserved.

### Defects found & fixed (each with test/probe evidence)
1. **False-success risk in agent build reporting** — engine emitted build events without `previewStored` and the final message claimed "Preview is ready" whenever compilation succeeded, even if artifact storage failed. Fixed: build events now carry `previewStored` + `previewVersion` (both emit sites), final message distinguishes stored vs regenerate-on-open, `run_build` tool output states stored yes/no.
2. **`saveFileMap` was non-transactional** — delete+upsert loop could leave a half-applied file set on crash/concurrent writes. Fixed: mutations now run in a single `db.transaction` (callers already checkpoint before patching).
3. **Local adapter wrote artifacts non-atomically** — crash mid-write could truncate. Fixed: temp-file + `rename` atomic replace with cleanup on error.
4. **Storage failure modes untested** — added 5 unit tests (37 total): PUT 401/403/404/500 all reject; PUT timeout/network (AbortError) propagates; failed PUT preserves the previous artifact byte-for-byte and leaves the new version absent; same-key retries overwrite idempotently (no duplicates); local writes leave no temp files and failed writes preserve prior artifacts.

### Live probes (actual runs)
- **Happy path:** build → `previewStored:true`, preview 200 (645,091-byte bundle).
- **Concurrency:** two parallel builds of the same project both succeeded (`stored:true`), project files hash **unchanged** (builds never mutate sources), preview consistent. Note: both builds compute the same next version and write the same key (last-writer-wins, atomic replace, equivalent content from the same file snapshot); no corruption possible, pairing ambiguity only. Rebuild byte-differences are solely the esbuild banner comment containing the random temp-staging path — content identical.
- **Cross-user:** another user's preview fetch → 404, no content leaked.
- **Restart persistence:** preview SHA-256 identical before/after full app restart (`e60145e9…`); all versions v1–v5 retained; files hash unchanged; login/project state consistent.
- **Broken-storage production instance** (bogus `SUPABASE_URL` + dummy key, port 3002): build honestly returned `compileStatus=success, previewStored=false` with WARNING in output (no false success); preview still served 200 by rebuilding from PostgreSQL (graceful degradation); `/api/settings/rls` served the SQL (4,317 bytes) proving `outputFileTracingIncludes` in the prod build; health OK. Probe instance stopped; probe users/artifacts cleaned from local dev DB.
- **Bucket posture (live SQL):** `nexly-previews` `public=false`; **zero** storage.objects policies → anon/authenticated have no access at all; only the server-side service role (bypasses RLS) operates. Bucket empty (0 objects) — sandbox egress still blocks live REST uploads (see unverified).

### Serverless constraints (verified against current Vercel docs, Dec 2026)
- Duration (Fluid compute): Hobby default/max 300 s; Pro 300 s default / 800 s max / 1800 s extended beta. Our `maxDuration=300` is valid on **every** plan; typical builds ~1–2 s, provider calls capped at 15–90 s timeouts.
- Memory: Fluid default 2 GB/1 vCPU (Hobby and Pro; Pro configurable to 4 GB) — ample for allowlist esbuild bundling of generated apps.
- Request body 4.5 MB default; our largest payloads (attachments 4×20 KB, prompts ≤6000 chars) are far below.
- Streaming/cancellation: agent SSE uses `AbortController` propagated into the engine; user Stop aborts generation; provider fetches have timeouts. If a function is killed at the duration cap mid-session, user messages, file patches and checkpoints already persisted remain durable; the in-flight assistant reply is lost (acceptable, documented).
- Background-worker candidates (none implemented, none needed at current scale): very long multi-provider agent chains (>5 min), bulk checkpoint cleanup, large-project bundle compilations. Revisit if session durations grow.

### Security re-checks
- Service-role key: read only in `src/lib/storage.ts` factory; never `NEXT_PUBLIC_`, never logged (error messages carry HTTP status + ≤200-char storage error body, which do not echo credentials); HEAD-tree secret scan clean; only `.env.example` (placeholders) is committed; `.env.supabase.local` gitignored.
- Path traversal: storage keys built from sanitized segments only; local adapter resolves + prefix-checks paths; preview route enforces DB ownership before any storage read.
- Cross-tenant: preview 404 cross-user (live probe + E2E), RLS isolation (E2E + prior live Supabase probe).

### Regression (after fixes, actual runs)
`tsc` clean · `eslint` clean · unit tests **37/37** · `next build` **PASS** · live E2E **25/25 PASS** · mock integrations **5/5 PASS**. No skipped tests.

### Confirmed working vs still unverified
Confirmed: storage failure honesty + degradation, preview versioning/retention/ownership, restart persistence, concurrent-build safety, transactional file saves, prod-build file tracing, full regression suite.
Unverified (unchanged, credential/network-bound): live Supabase Storage REST round-trip and app↔pooler connection from a reachable network (sandbox egress blocked); real GitHub/Vercel/AI-provider calls; image-generation success path; behavior under true multi-instance concurrency on Vercel (architecture is instance-safe by construction: DB truth + object storage + temp staging).

### Exact deployment checklist (needs explicit approval)
1. Decide source: deploy `arena/f40626c4-nexly-ai` (HEAD after this audit) directly, or approve merge to `main` first.
2. Vercel: create/import project (framework Next.js, root as-is).
3. Set env (Production + Preview): `DATABASE_URL` (Supabase pooler), `SECRET_ENCRYPTION_KEY`, `SESSION_SECRET`, `NEXT_PUBLIC_APP_URL` (deployed origin), `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (dashboard values). Optional: GitHub/Vercel OAuth pair + callback URLs; AI provider keys.
4. Deploy; smoke test: register → create project → build → preview loads → rebuild → preview updates → restart/redeploy → preview still loads (proves pooler + Storage paths live).
5. Configure OAuth callback URLs in GitHub/Vercel apps to the deployed origin.
6. Post-launch hygiene: prune old preview versions periodically; move rate limits to shared store when scaling beyond one instance.
