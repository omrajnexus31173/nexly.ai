# NEXLY AI — Draft Growth Materials (Phase 8)

> **DRAFTS — NOT SENT.** Nothing below has been sent, posted, or published.
> No users have been contacted. The owner reviews, personalizes, and sends
> personally. Bracketed items `[like this]` must be filled in by the owner.

---

## 1. Invitation message (email/chat, per tester)

Subject: You’re invited to the private NEXLY AI beta

Hi [Name],

I’m opening NEXLY AI to a small beta group, and I’d like you to try it.

NEXLY is an AI software studio: describe what you want to build, and it
plans the architecture, writes real editable project files, builds a live
preview, and can sync to GitHub/Vercel. You can also attach screenshots,
photos, diagrams, and PDFs (including scanned ones) and ask questions about
them, switch between AI models, and see exactly how much AI usage you’ve
used with the usage ring in the header.

Your invite link (creates your account):
`https://nexlyai.vercel.app/auth?mode=register&invite=YOUR-CODE`

Please keep the code private — it’s tied to your invitation. If the link
doesn’t work, register at the same address and paste the code into the
“Beta invite code” field.

What I’m asking of beta testers:
- Try the flows in `docs/beta-plan.md` A–M (about an hour, or just explore).
- Use **Send feedback** in the workspace menu for bugs, wrong answers,
  image/PDF problems, slowness, or feature ideas. Feedback is private
  (only I see it) and nothing from your conversations is attached unless
  you explicitly tick the consent box.
- It’s a beta: some things will break. Telling me exactly what happened
  (and which model you used) helps more than anything.

Thank you,
[Owner name]
[Contact email/channel]

---

## 2. Product intro (short — for a tester’s first session)

NEXLY AI turns a description into real software:

1. **Start a project** from the dashboard (or use the welcome project).
2. **Describe your goal** in chat. NEXLY plans, writes files, and builds a
   live preview you can open immediately.
3. **Attach context**: screenshots, photos of diagrams/whiteboards, Excel
   screenshots, and PDFs — digital, scanned (OCR), and multi-page. Ask
   page-specific questions like “What does page 2 of this PDF say about…?”
4. **Pick your model** in the composer. Local Architect works with zero
   API keys. For OpenAI/Anthropic/Gemini/DeepSeek, add your own key in
   Settings (BYOK) or use platform keys if configured — paid calls only
   run when you’ve enabled them and set a budget.
5. **Watch your usage** in the header ring: spent vs. budget this month.
   It’s computed server-side from actual billed calls; failed calls are
   never charged.
6. **Ship it**: download the project (.zip), sync to GitHub, or deploy a
   preview/production build to Vercel from the workspace menus.
7. **Stop anytime**: the Stop button cancels generation immediately.

Honest limits: DOCX and XLSX *files* aren’t supported yet (screenshots of
spreadsheets are). Vision questions need a vision-capable model; if you
pick a text-only model, NEXLY tells you instead of guessing.

---

## 3. Feedback request (to send after first use)

Hi [Name] — quick beta feedback ask (2 minutes):

1. Did registration + your first conversation work smoothly?
2. Did anything confuse you or feel broken? (model picker, attaching
   images/PDFs, the usage ring, error messages…)
3. If you tried an image or PDF: was the answer right? Which file type?
4. One thing you wish NEXLY did that it doesn’t?

Fastest way: **Send feedback** in the workspace top-right menu — pick the
category closest to your issue. It goes privately to me. Please don’t
paste API keys into feedback, and only include a conversation excerpt if
you tick the consent box (it’s optional and off by default).

Thanks again for testing,
[Owner name]

---

## 4. Onboarding instructions (first 10 minutes)

1. Open your invite link, create your account (invite code pre-filled).
2. Land on the dashboard → open your welcome project (or create one).
3. In the composer, keep **Local Architect** selected and ask:
   “Build a small todo app with a settings page.” Watch it stream, then
   open the **Preview** tab.
4. Attach a screenshot or PDF with the paperclip button and ask one
   question about it. (For images/PDFs, pick a vision-capable model if
   asked — the UI will tell you when one is needed.)
5. Check the **usage ring** top-right: hover/click it to see spent vs.
   budget for this month.
6. Try **Stop** during a generation. Then reopen the project later —
   everything is saved.
7. Optional: add an API key in **Settings → Providers** and set a small
   monthly budget before your first paid call.
8. Found a problem? **Send feedback** (top-right menu) while it’s fresh.

---

## 5. What we will NOT do

- No fake testers, reviews, testimonials, or user counts — ever. Metrics
  come from the real database (`/api/admin/metrics`, owner-only) and are
  described with their definitions and date ranges.
- No mass outreach, ads, or posting without the owner’s explicit approval
  per channel.
- No private conversation/document data in public GitHub issues. Sensitive
  feedback stays in the private in-app channel.
- No tracking/analytics scripts added without transparency and consent.
