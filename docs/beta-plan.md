# NEXLY AI — Controlled Beta Plan (Phase 8)

Status: infrastructure ready; **no real users recruited yet**. Nothing in
this plan has been sent to anyone. Real-user validation begins only when
the owner personally invites the first cohort.

## Cohort design

- **Size:** 10–25 invited testers (small enough to read every feedback
  item and fix within a week).
- **Admission:** invite codes only. Set `BETA_INVITE_CODES` (comma-separated
  codes) in the Vercel project env; each tester gets one code and registers
  at `/auth?mode=register&invite=CODE` (or pastes the code on the register
  form). Codes are shared secrets — generate with a CSPRNG, e.g.
  `openssl rand -hex 16`, one per tester so a leaked code can be revoked by
  removing just that entry.
- **Revocation:** remove the code from `BETA_INVITE_CODES` and redeploy
  (env changes apply on deploy). Existing accounts keep working — the gate
  only affects *new* registrations. To disable a specific account, there is
  no admin UI by design; the owner can rotate sessions indirectly by
  changing `SESSION_SECRET` (affects everyone) — prefer code revocation.
- **Existing accounts:** preserved. Login is never gated; only new
  registrations and new demo accounts are. When the gate is on, the public
  demo button returns 403 with a clear message instead of creating
  throwaway accounts.
- **Open mode:** unset/empty `BETA_INVITE_CODES` = registration open to
  everyone (pre-beta behavior). Turning the gate off is a one-env change.

## Owner identity & metrics

- `NEXLY_OWNER_EMAILS` (comma-separated, server env) is the only owner
  identity. There is no role column and no client-side way to claim owner
  status. Unset = nobody is owner = metrics endpoint returns 403 to
  everyone, including real users.
- `GET /api/admin/metrics` (owner session required) returns counts only —
  no emails, message content, feedback text, or API keys. Definitions are
  included in the payload (`definitions`) and mirror
  `src/lib/admin-metrics.ts`:
  - *registeredUsers*: rows in `users`; 7d/30d by `created_at`.
  - *activeUsers*: distinct users with ≥1 successful AI request in window.
  - *aiRequests30d*: ledger rows by status (failures never billed).
  - *modelDistribution30d*: successful requests grouped by model.
  - *attachmentMessages30d*: user messages with attachment metadata.
  - *providerFailures30d*: failed ledger rows by provider + error kind.
  - *uploadRejections30d*: `attachments.rejected` audit counts (instrumented
    at beta start; earlier rejections were not recorded).
  - *feedback30d*: `user_feedback` audit events by category (counts only).
- This is historical reporting from database records with an explicit
  `generatedAt` timestamp — it does not claim real-time analytics. No
  third-party analytics/tracking is installed.

## Feedback channel

- In-workspace **Send feedback** (top-right menu) → private, owner-only.
  Stored as `user_feedback` audit-log entries; never published to GitHub.
- Submitted: category + the message the user types. Conversations,
  documents, and API keys are **never** attached automatically.
- Optional excerpt: sent only when the user ticks explicit consent; the
  server drops excerpts without a literal `true` consent regardless of
  client claims. Caps: message 2,000 chars, excerpt 500 chars.
- Rate-limited: 10/hour/user. Public GitHub template remains available for
  non-sensitive feedback only (it warns against private data).

## Validation plan A–M (per tester run, ~45–60 minutes)

Run against production with a real account. Record pass/fail + the exact
error text seen; separate *live-provider* results from *mock/local* ones.

| # | Check | How |
|---|-------|-----|
| A | Registration with invite code | `/auth?mode=register&invite=CODE`; wrong/absent code → clear 403 message |
| B | Login / logout / session persistence | reload, revisit `/dashboard` and a project |
| C | Streaming text chat (Local Architect, zero credentials) | ask a coding question; expect streamed answer + saved history |
| D | Stop button | start a long generation, stop mid-stream; expect stopped state, no further spend |
| E | Each real provider with a key configured (BYOK or platform key) | one short prompt per provider; note model label shown |
| F | Image question (vision model) | attach `tests/fixtures/table.jpg` or a screenshot; ask about contents |
| G | Text-layer PDF | `report-text.pdf`: ask page-specific questions for pages 1–3 |
| H | Scanned PDF (OCR) | `scanned.pdf`: invoice number/total/vendor questions |
| I | Multi-page / mixed PDF | `mixed.pdf`: page 2 delivery-receipt question |
| J | Budget exhaustion behavior | small budget + repeated requests → ring state, clear error, no overspend; failures unbilled |
| K | History & reopen | close/reopen project and conversations; files and checkpoints intact |
| L | Desktop + mobile | same flow at phone width; composer and usage ring usable, no overlap |
| M | Feedback submission | each category once; confirm owner sees it in metrics/audit; confirm no excerpt stored without consent |

Sandbox caveat (standing): CI/agents without provider keys or a browser
cannot execute E–I live or L visually — those rows need either a human run
or owner-provided credentials. Mock-provider results must never be reported
as live-provider results.

## Beta review process (weekly)

1. Owner pulls `/api/admin/metrics` (30d windows) and reads new
   `user_feedback` audit entries (private — never paste into public issues).
2. Triage: P0 (data loss / security / spend without approval) → fix before
   new invites; P1 (wrong answers on images/PDFs, broken flows) → next
   release; P2 (polish) → backlog.
3. Run regression suite (`npm test`), lint, typecheck, production build.
4. Re-run any failed A–M rows from that week; update this file's status.
5. Only then invite the next small batch. No public claims about user
   numbers or testimonials before they exist.

## Weekly improvement cycle

- **Mon:** metrics + feedback review; pick ≤3 fixes.
- **Tue–Thu:** implement with tests; keep changes small and reversible.
- **Fri:** full gates + production smoke (health, auth, Local Architect
  chat, usage ring, feedback round-trip); merge via PR; verify Vercel.
- **Ongoing:** invite codes live in the owner’s password manager, never in
  chat/docs/issues.

## Rollback (beta-specific changes)

All Phase 8 changes are additive and migration-free:

1. **Invite gate unwanted:** unset `BETA_INVITE_CODES` → open registration
   returns immediately (no code change). Existing accounts unaffected.
2. **Demo button:** same env controls it — unset gate re-enables demo.
3. **Feedback/metrics routes:** revert the Phase 8 PR (single commit) —
   no schema change to unwind; `audit_logs` rows already written contain
   `user_feedback`/`attachments.rejected` entries that are harmless and
   queryable for history.
4. **Full feature rollback:** `git revert <phase8-merge>` on main → Vercel
   redeploys previous behavior. Database backward-compatible throughout
   (no columns added/removed/altered).
