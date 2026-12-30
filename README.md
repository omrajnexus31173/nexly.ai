# NEXLY.AI

**Build Anything. Just Describe It.**  
NEXLY is a fullstack, autonomous software-development platform built with Next.js App Router, TypeScript, PostgreSQL, Drizzle ORM, Tailwind CSS, esbuild, and official third-party AI/GitHub/Vercel REST APIs.

## Core capabilities

- **Landing, authentication, dashboard, project wizard, workspace, and settings** with light and dark themes.
- **PostgreSQL + Drizzle persistence** for users, sessions, preferences, encrypted provider credentials, encrypted integration tokens, projects, persistent instructions, source files, conversations, build logs, checkpoints, deployments, model usage, and audit logs.
- **Row Level Security** policies in `src/db/0001_rls.sql` plus tenant-scoped Drizzle queries on every protected route.
- **Three operating modes:** Plan (read-only roadmap), Build (tool-driven code creation/editing and isolated compilation), and Chat (read-only inspection and Q&A).
- **Persistent instruction hierarchy:** platform security, project instructions, approved specification, and current request are sent with every agent session and survive model switches.
- **Provider-independent AI orchestration:** official adapters for OpenAI, Anthropic, Google Gemini, and DeepSeek; local deterministic architect included; health tracking, circuit breakers, exponential backoff, fallback, and usage/error logging.
- **Strict budget safety:** external billable models remain disabled until the user explicitly authorizes paid usage, sets a monthly budget, and configures a provider key or server environment key.
- **Real file tools:** `get_project_context`, `list_files`, `read_file`, `search_files`, `create_file`, `edit_file`, `delete_file`, `install_package` (allowlisted metadata only, no arbitrary host installs), `run_build`, and `create_checkpoint`.
- **Isolated preview compiler:** per-project workspace under `.nexly-workspaces/<id>`, in-memory esbuild bundling for React/Vite and Next.js client components, JavaScript syntax checks for HTML/CSS/JS and Node source, preview artifact in `.nexly-builds/<id>/index.html`, served in a sandboxed iframe.
- **GitHub integration:** OAuth or encrypted personal token, repository creation/linking, explicit-authorization Git Data API commits, branch creation, and authorized pull with automatic checkpointing.
- **Vercel integration:** OAuth or encrypted access token, GitHub-backed Vercel project setup, encrypted environment-variable submission, preview/production deployments, status polling, and deployment events. Live URLs are displayed **only** when Vercel reports `READY`.
- **Portability:** editable code editor with autosave checkpoints, checkpoint restore, project ZIP export, and encrypted account data export.

## Environment configuration

Required in `.env`:

```text
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/app_db
```

Optional server-side configuration:

```text
SESSION_SECRET=...                 # strengthens session token hashing / credential vault
GITHUB_CLIENT_ID=...               # optional GitHub OAuth app
GITHUB_CLIENT_SECRET=...
VERCEL_CLIENT_ID=...               # optional Vercel OAuth app
VERCEL_CLIENT_SECRET=...
NEXT_PUBLIC_APP_URL=https://...    # OAuth callback origin
OPENAI_API_KEY=...
ANTHROPIC_API_KEY=...
GEMINI_API_KEY=...
DEEPSEEK_API_KEY=...
```

Users can also add personal AI provider API keys, GitHub tokens, Vercel tokens, and optional external Supabase project credentials in `/settings`. Credentials are encrypted server-side with AES-256-GCM and are never returned to the browser.

## Important environment findings & honest limitations

At inspection time, Arena provided **only `DATABASE_URL`**. No GitHub, Vercel, Supabase, OpenAI, Anthropic, Gemini, or DeepSeek credentials were present in the sandbox environment.

- **Database:** This runtime provides local PostgreSQL, not a hosted Supabase project. NEXLY applies the Supabase-compatible Drizzle schema and PostgreSQL RLS policies immediately. Linking an external Supabase project is available in Settings once project URL and keys are supplied.
- **GitHub & Vercel:** OAuth routes are implemented and become active when OAuth app credentials are configured. Users can connect encrypted personal access tokens in Settings immediately. Real repository creation, commits, pulls, and deployments execute against GitHub/Vercel APIs only when connected and explicitly authorized.
- **AI models:** The free deterministic NEXLY Local Architect builds complete React/Vite, HTML/CSS/JS, Next.js client-preview, and Node.js + Web API projects without external keys. External provider models only run after a key is configured, paid usage is authorized, and a monthly budget is set.
- **Execution sandbox:** NEXLY compiles generated browser assets programmatically with esbuild using an approved package allowlist (`react`, `react-dom`, `lucide-react`); it does **not** execute arbitrary generated shell commands or `npm install` on the host. Next.js projects generate real Next.js App Router source plus a compiled live preview of their client page; full server-side Next.js runtime features require running the downloaded project in a separate Node/Vercel environment. Node.js projects generate a real Node HTTP API plus an interactive web explorer preview.

## Database & RLS setup

```bash
npx drizzle-kit push --force
psql "$DATABASE_URL" -f src/db/0001_rls.sql
```

The RLS migration creates a `nexly_app` NOBYPASSRLS role and tenant policies on all project, instruction, file, conversation, build, checkpoint, credential, integration, usage, and audit tables. Application queries also scope by authenticated `user_id`.

## Verification

```bash
npx next typegen
npm exec tsc -- --noEmit --pretty false
npm run build
npm run start   # or use the platform preview runtime
node scripts/verify-e2e.mjs
source .env; npx tsx scripts/verify-integrations.ts
```

`verify-e2e.mjs` tests live HTTP registration/login, tenant isolation, plan/build/chat modes, project generation across React/Next/HTML/Node, live preview artifacts, file edits, compiler error diagnosis and repair, checkpoints, ZIP exports, budget gates, and RLS enforcement under `nexly_app`.

`verify-integrations.ts` uses local mock GitHub, Vercel, and AI provider endpoints to test authorized repository creation, Git Data commits and pulls, branch/commit history, Vercel deployment gating and real-URL-only status updates, provider instruction forwarding, automatic fallback after 429/5xx errors, and credential encryption. No real tokens or paid calls are used during the mock tests.
