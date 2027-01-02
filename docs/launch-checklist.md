# NEXLY AI — Public Launch Checklist

_Last reviewed against production `main` (PR #36, merge `edca0b6`) and the Phase 7 launch-prep PR. Status key: ✅ done · 🟡 pending (owner/manual) · ⛔ blocked._

## Branding & presentation
- ✅ Consistent identity: Brand logo, favicon, design tokens (CSS variables), hero imagery (`public/images/hero-orbit.png`)
- ✅ Landing page: hero, templates, capabilities, multimodal/budget sections, workflow, integrations, FAQ, final CTA, footer (Privacy · Terms · Feedback)
- ✅ Primary CTA "Start using NEXLY AI"; secondary demo CTA
- 🟡 Owner: confirm brand assets/social profiles if a public launch announcement is planned

## Landing & discoverability (SEO)
- ✅ Page titles/descriptions; canonical URLs (`metadataBase` + per-page alternates)
- ✅ Open Graph + Twitter large-card metadata with the real hero image
- ✅ `sitemap.xml` (public pages only) and `robots.txt` (authenticated areas disallowed)
- ✅ Semantic sections/headings, meaningful image alt text, native `<details>` FAQ (keyboard accessible)

## Registration & authentication
- ✅ Register/login/logout, bcrypt(11) passwords, hashed session tokens, HttpOnly/SameSite cookies (`Secure` under HTTPS)
- ✅ Rate limits on register/login/demo; wrong-password handling verified
- 🟡 Owner: set `NEXT_PUBLIC_APP_URL=https://nexlyai.vercel.app` in Vercel env (reinforces cookie `Secure`)

## AI functionality
- ✅ Chat (streaming, Stop cancels provider spend), Plan/Build modes, conversation history
- ✅ Five provider integrations wired: OpenAI, Anthropic, Gemini, DeepSeek, Local Architect; vision-aware routing; automatic fallback
- ✅ Image understanding (PNG/JPG/WEBP/GIF), PDF text + scanned OCR + page renders, page-specific Q&A with citations
- ⛔ **Blocked on owner credentials:** live smoke per external provider (no keys in dev environment; provider egress blocked there). Local Architect verified live with zero credentials.
- 🟡 Owner: run the per-provider smoke (text + image + PDF page question) after adding keys in Vercel env or Settings

## File uploads & security
- ✅ Magic-byte validation (never trusts filename/MIME), size caps, ≤4 attachments, honest rejection reasons (DOCX/XLSX unsupported and said so)
- ✅ Per-user data isolation (cross-user access returns 404), encrypted stored API keys, security headers
- ✅ Atomic budget reservations — concurrent calls cannot overspend the monthly budget

## Usage & billing transparency
- ✅ Server-side usage ledger (per-call token-priced estimates; failures unbilled)
- ✅ Usage ring in workspace header (used/remaining/budget, states, reset date); refreshes after every run
- 🟡 Owner: note ledger costs are estimates — provider invoices (BYOK) are authoritative

## Legal pages
- ✅ Privacy Policy + Terms live at `/privacy`, `/terms`, accurate to the implemented architecture
- 🟡 **Owner placeholders to complete before claiming full public launch** (grep `OWNER` in `src/app/privacy`, `src/app/terms`):
  - [ ] Legal operator name + contact email
  - [ ] Data-deletion channel (no self-service deletion today; Settings export exists)
  - [ ] Generated-code licensing position
  - [ ] Liability cap + governing law (legal review advised)
  - [ ] Analytics-tooling confirmation for the cookies section

## Feedback & support
- ✅ Footer Feedback → GitHub Issues with categorized template (bug / incorrect AI answer / document problem / feature / general) instructing users not to paste private data
- 🟡 Owner: monitor the repo issues inbox; consider a support email once the operator identity is published

## Mobile & browser experience
- ✅ Responsive layouts in code (mobile tabs, collapsible drawer, hide-on-mobile labels)
- 🟡 **Owner/manual:** one desktop + one mobile browser pass (register → chat → uploads → usage ring → Stop → logout) — no browser automation available in the dev sandbox

## Production monitoring
- ✅ Usage ledger + audit logs + provider failure cooldowns/circuit breakers as the telemetry source; `/api/health` probe
- 🟡 Owner: check Vercel dashboard logs periodically; consider an uptime check
- ⛔ No external analytics installed (deliberate: no tracking without approval; ledger/audit data is the current source for registrations/activity/error counts)

## Phase 8 additions — controlled beta (owner actions marked 🟡)
- ✅ Invite-only registration available: set `BETA_INVITE_CODES` (comma-separated) in Vercel env; unset = open registration (unchanged). Existing accounts/login unaffected; demo button blocked while gate is on
- ✅ Private in-app feedback (workspace menu → Send feedback): category + typed message only; excerpt strictly opt-in with server-enforced consent; never auto-attaches conversations/documents/keys; stored in private audit log
- ✅ Owner-only metrics at `GET /api/admin/metrics`, gated by `NEXLY_OWNER_EMAILS` server env allowlist (403 for everyone when unset). Counts only — no emails/content/keys; definitions + generatedAt included
- ✅ Beta plan A–M + weekly review process: `docs/beta-plan.md`
- ✅ Draft invitation/onboarding/feedback-request materials: `docs/growth-materials.md` (drafts, not sent)
- 🟡 **Owner:** generate invite codes (`openssl rand -hex 16`, one per tester), set `BETA_INVITE_CODES` + `NEXLY_OWNER_EMAILS` in Vercel, redeploy, then invite the first 10–25 testers personally
- 🟡 **Owner:** run/assign validation rows E–I + L (live providers, browser/device checks) — sandbox has no provider keys/browser
- ⛔ No real users recruited in Phase 8; no fake metrics/testimonials; nothing sent or published
