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
