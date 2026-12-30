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
- **Isolated preview compiler:** per-project workspace under `.nexly-workspaces/<id>`, in-memory esbuild bundling for React/Vite and Next.js client components, JavaScript syntax checks for HTML/CSS/JS and Node source, preview artifact in `.nexly-builds/<id>/index.html`, served in a sandboxed iframe.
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

- Schema: `src/db/schema.ts` (Drizzle) + versioned SQL migrations `src/db/0001_rls.sql` (tenant RLS) and `src/db/0002_conversations_assets.sql` (conversations, pins, assets — additive/backward-compatible).
- Works against Supabase via its pooler `DATABASE_URL`, or any PostgreSQL 14+.
- Audit finding (2026-12-30): the connected Supabase organization has 6 projects, all paused (`INACTIVE`), none named NEXLY — their databases are not accessible until restored. Provisioning a dedicated `nexly` Supabase project and applying migrations 0001+0002 is the supported path; no existing Supabase project was modified.

## Vercel deployment (platform)

1. Create/import the project in Vercel (framework: Next.js; no custom build settings needed).
2. Set `DATABASE_URL` and `SECRET_ENCRYPTION_KEY` (see checklist above) for Production + Preview.
3. Apply migrations 0001+0002 to that database, then deploy.
4. Optional: set GitHub/Vercel OAuth apps with callbacks `${NEXT_PUBLIC_APP_URL}/api/integrations/github/callback` and `.../vercel/callback`.

Status: the codebase is deployment-ready, but **no Vercel project exists yet in the connected account and nothing has been deployed** — provisioning needs an explicit go-ahead plus the `DATABASE_URL` decision above.

## Honest limitations

- **Execution sandbox:** generated browser apps compile with esbuild using an allowlist (`react`, `react-dom`, `lucide-react`); no arbitrary shell or `npm install` runs on the host. Next.js projects generate real App Router source plus a compiled client preview; Node projects generate a real HTTP API plus an explorer preview. Full server runtimes happen in the downloaded/deployed project, not inside NEXLY.
- **Local Architect** is a deterministic generator (no network, no cost). Open-ended reasoning requires a configured provider key with paid usage authorized.
- **Image generation** requires OpenAI (`gpt-image-1`) or Gemini image access with paid authorization; otherwise the API returns an actionable 503/403 — never a fabricated image.
- Rate limits and provider circuit breakers are in-memory per instance (fine for single-instance deployments; use Redis/DB for multi-instance scale-out).
- The demo endpoint creates isolated demo accounts (rate-limited per IP).

## Verification

```bash
npm test                                   # 20 unit tests (security vault, paths, PDF writer, scaffold)
npm run typecheck                          # tsc --noEmit
npm run lint                               # eslint
DATABASE_URL=... npm run build             # production build
DATABASE_URL=... npm run start             # then, in another terminal:
DATABASE_URL=... node scripts/verify-e2e.mjs          # 24 live HTTP checks (auth, tenancy, agent modes, builds, previews, conversations, pins, PDF, RLS)
DATABASE_URL=... npx tsx scripts/verify-integrations.ts  # mock GitHub/Vercel/AI: commits, deploys, fallback, encryption
```

Latest verified results (2026-12-30): typecheck clean, lint clean, unit 20/20, production build passes, E2E 24/24, mock integrations 5/5 groups pass. Real GitHub/Vercel/provider calls remain **not verified** (no credentials in this environment) — the mock suite exercises the same code paths against local stub servers.
