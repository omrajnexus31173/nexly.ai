# NEXLY.AI

**Build Anything. Just Describe It.**  
NEXLY is a fullstack, autonomous software-development platform built with Next.js App Router, TypeScript, PostgreSQL, Drizzle ORM, Tailwind CSS, esbuild, and official third-party AI/GitHub/Vercel REST APIs.

## Core capabilities

- **Landing, authentication, dashboard, project wizard, workspace, and settings** with light and dark themes.
- **PostgreSQL + Drizzle persistence** for users, sessions, preferences, encrypted provider credentials, encrypted integration tokens, projects, persistent instructions, source files, conversations, build logs, checkpoints, deployments, model usage, and audit logs.
- **Row Level Security** policies in `src/db/0001_rls.sql` plus tenant-scoped Drizzle queries on every protected route.
- **Three operating modes:** Plan (read-only roadmap), Build (tool-driven code creation/editing and isolated compilation), and Chat (read-only inspection and Q&A). Chat/Plan never modify files.
- **Three-panel workspace:** left navigation (projects, pinned items, independent conversations, rules, activity, account), center AI conversation (streaming, attachments, stop/retry, model selector), right output tabs (live Preview, Code editor, grouped Files with change badges and generated assets, Terminal with build history).
- **Persistent instruction hierarchy:** platform security, project instructions, approved specification, and current request are sent with every agent session and survive model switches.
- **Provider-independent AI orchestration:** official adapters for OpenAI, Anthropic, Google Gemini, and DeepSeek; local deterministic architect included; health tracking, circuit breakers, exponential backoff, fallback, and usage/error logging.
- **Strict budget safety:** external billable models remain disabled until the user explicitly authorizes paid usage, sets a monthly budget, and configures a provider key or server environment key.
- **Real file tools:** `get_project_context`, `list_files`, `read_file`, `search_files`, `create_file`, `edit_file`, `delete_file`, `install_package` (allowlisted metadata only, no arbitrary host installs), `run_build`, and `create_checkpoint`.
- **Isolated preview compiler:** per-project workspace under `.nexly-workspaces/<id>`, in-memory esbuild bundling for React/Vite and Next.js client components, JavaScript syntax checks for HTML/CSS/JS and Node source, preview artifact persisted to object storage (see *Persistent storage* below), served in a sandboxed iframe.
- **GitHub integration:** OAuth or encrypted personal token, repository creation/linking, explicit-authorization Git Data API commits, branch creation, and authorized pull with automatic checkpointing.
- **Vercel integration:** OAuth or encrypted access token, GitHub-backed Vercel project setup, encrypted environment-variable submission, preview/production deployments, status polling, and deployment events. Live URLs are displayed **only** when Vercel reports `READY`.
- **Portability:** editable code editor with autosave checkpoints, checkpoint restore, project ZIP export, and encrypted account data export.
- **Independent conversations per project** with search, rename/delete, and per-conversation message scoping; pinned projects sync between dashboard and workspace.
- **Generated assets:** real PDF project reports (built-in exporter) and text-to-image generation through your configured OpenAI/Gemini provider — strictly gated on paid-usage authorization + budget + configured key; without one, NEXLY explains the missing configuration instead of faking an image.

## Environment configuration

Full annotated checklist: [`.env.example`](.env.example). Summary:

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | **Yes** (build + runtime) | PostgreSQL connection string (Supabase pooler or any Postgres). The build fails without it because server modules import the DB pool. |
| `SECRET_ENCRYPTION_KEY` (or `SESSION_SECRET`) | **Yes in production** | AES-256-GCM vault key for stored credentials. The app refuses to encrypt/decrypt credentials without it when `NODE_ENV=production`. Generate: `openssl rand -base64 32` |
| `NEXT_PUBLIC_APP_URL` | For OAuth | Public origin; must match OAuth app callback URLs |
| `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` | **Yes in production** | Persistent preview storage (Supabase Storage). Dashboard → `nexly-platform` → Settings → API. Server-only; never prefix with `NEXT_PUBLIC_`. Production refuses local-disk fallback without them |
| `GITHUB_CLIENT_ID/SECRET`, `VERCEL_CLIENT_ID/SECRET` | Optional | OAuth apps; personal access tokens in Settings work without them |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `DEEPSEEK_API_KEY` | Optional | Platform-scope AI keys (per-user keys in Settings take precedence). Paid calls also need per-user authorization + monthly budget |

## Quick start (local, zero-install database)

```bash
npm install
npm run db:dev        # PGlite (WASM Postgres) on 127.0.0.1:5433 — dev only
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/postgres npm run db:push
# then apply RLS SQL (0001, then 0002) via any Postgres client — see below
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/postgres npm run dev
```

> **Important:** `drizzle-kit push` can recreate tables when relationships change, which silently drops RLS enablement/policies. Always (re)apply `src/db/0001_rls.sql` and `src/db/0002_conversations_assets.sql` **after** every push. This was reproduced and fixed during the 2026-12-30 audit (see `AUDIT.md`).

## Database & Supabase

- Schema: `src/db/schema.ts` (Drizzle) + versioned SQL migrations: `0000_schema.sql` (canonical fresh-database schema, idempotent), `0001_rls.sql` (tenant RLS), and `0002_conversations_assets.sql` (conversations, pins, assets — additive/backward-compatible). Apply in order `0000 → 0001 → 0002` on a fresh database.
- **Production database (provisioned 2026-12-30):** dedicated Supabase project **`nexly-platform`** (ref `szhdghyfdikpbbhotwwi`, region `ap-south-1`, PostgreSQL 17) in org `ixutbgjogzdgvvbszest`. The previously recorded project (`gffujipfgqhrykwjexfa`) was confirmed removed (404) and the account's other 6 projects are unrelated/paused, so a new dedicated project was created with explicit authorization. Migrations `create_nexly_core_tables` + `create_nexly_project_tables` (the 0000 schema) plus idempotent application of 0001+0002 are recorded/applied; verified: 15 tables, 23 foreign keys, 30 indexes, 12 RLS-enabled tables with 12 tenant policies, and a live two-tenant isolation probe under an RLS-enforced role (probe rows deleted afterwards; database left empty).
- Production `DATABASE_URL` uses the Supabase **pooler**: `postgresql://postgres.szhdghyfdikpbbhotwwi:<DB_PASSWORD>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres` (password from the Supabase dashboard — never commit it). PGlite (`npm run db:dev`) remains strictly a local-development database; `drizzle.config.ts` refuses a localhost database when `NODE_ENV=production`.

## Persistent storage (serverless-safe)

NEXLY must not depend on the host filesystem in production (Vercel functions are ephemeral and scale across instances). Data is placed as follows (`src/lib/storage.ts`):

| Data | Home | Why |
|---|---|---|
| Source files, instructions, checkpoints, build records, conversations, assets | PostgreSQL (`project_files`, `project_checkpoints`, …) | Source of truth; survives any host |
| Build *staging* (files materialised for esbuild) | OS temp dir, per build, deleted after | Scratch only — always re-derivable from PostgreSQL |
| Compiled preview artifacts (single-file HTML) | **Supabase Storage**, private bucket `nexly-previews`, key `previews/<userId>/<projectId>/v<previewVersion>.html` | Survives across serverless instances; versioned for rollback |

- Access is server-side only via the service role key; the bucket is **private**. The preview route enforces ownership from PostgreSQL (`getOwnedProject`) before fetching, so tenants can never read each other's previews. Local development falls back to `./.nexly-storage/` automatically; production **fails loudly** instead of silently using ephemeral disk when `SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY` are missing.
- Cost at launch: **$0** — Supabase Free includes 1 GB of Storage and 10 GB/month of bandwidth (org-wide, shared with the database). Overage is only possible on paid plans ($0.0213/GB-month beyond the included 100 GB on Pro). Alternatives evaluated: Vercel Blob (simple, but per-GB + operations pricing and a second vendor), AWS S3 (cheapest headline $/GB, most operations/egress overhead), Cloudflare R2 (cheapest at scale, zero egress — revisit if preview egress outgrows the free bandwidth pool).
- Lifecycle note: old preview versions are retained for rollback. A future cleanup job should prune versions older than the current one per project.

## Vercel deployment (platform)

1. Create/import the project in Vercel (framework: Next.js; no custom build settings needed).
2. Set `DATABASE_URL`, `SECRET_ENCRYPTION_KEY`, `SESSION_SECRET`, `NEXT_PUBLIC_APP_URL`, `SUPABASE_URL`, and `SUPABASE_SERVICE_ROLE_KEY` (see checklist above) for Production + Preview.
3. Migrations 0000→0001→0002 are already applied on Supabase `nexly-platform`, and the private `nexly-previews` storage bucket is created — then deploy.
4. Optional: set GitHub/Vercel OAuth apps with callbacks `${NEXT_PUBLIC_APP_URL}/api/integrations/github/callback` and `.../vercel/callback`.

Status: the production build passes and the Supabase database above is provisioned and verified. The connected Vercel account (`omrajnexus31173`) has **no NEXLY project yet and nothing is deployed** — creating the project, setting env vars, and deploying still need an explicit go-ahead. The development sandbox cannot reach Supabase directly (outbound network restricted), so the app was verified against the identical schema on local PGlite and the Supabase Storage adapter is covered by unit tests with a stubbed transport; the first real pooler + Storage connections will happen on Vercel.

## Honest limitations

- **Execution sandbox:** generated browser apps compile with esbuild using an allowlist (`react`, `react-dom`, `lucide-react`); no arbitrary shell or `npm install` runs on the host. Next.js projects generate real App Router source plus a compiled client preview; Node projects generate a real HTTP API plus an explorer preview. Full server runtimes happen in the downloaded/deployed project, not inside NEXLY.
- **Local Architect** is a deterministic generator (no network, no cost). Open-ended reasoning requires a configured provider key with paid usage authorized.
- **Image generation** requires OpenAI (`gpt-image-1`) or Gemini image access with paid authorization; otherwise the API returns an actionable 503/403 — never a fabricated image.
- Rate limits and provider circuit breakers are in-memory per instance (fine for single-instance deployments; use Redis/DB for multi-instance scale-out).
- The demo endpoint creates isolated demo accounts (rate-limited per IP).

## Verification

```bash
npm test                                   # 24 unit tests (security vault, OAuth state signing, paths, PDF writer, scaffold)
npm run typecheck                          # tsc --noEmit
npm run lint                               # eslint
DATABASE_URL=... npm run build             # production build
DATABASE_URL=... npm run start             # then, in another terminal:
DATABASE_URL=... node scripts/verify-e2e.mjs          # 25 live HTTP checks (auth, tenancy, agent modes, builds, previews, conversations, pins, PDF, RLS, SSR)
DATABASE_URL=... npx tsx scripts/verify-integrations.ts  # mock GitHub/Vercel/AI: commits, deploys, fallback, encryption
```

Latest verified results (2026-12-30 post-implementation verification): typecheck clean, lint clean, unit 24/24, production build passes, live E2E 25/25, mock integrations 5/5 groups pass, Supabase `nexly-platform` schema + RLS tenant isolation verified live (see Database section). GitHub/Vercel OAuth `state` parameters are now HMAC-signed with a 10-minute expiry (previously unsigned base64 JSON). Real GitHub/Vercel/AI-provider calls remain **not verified** (no credentials in this environment) — the mock suite exercises the same code paths against local stub servers.
