import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  alternates: { canonical: "/privacy" },
  title: "Privacy Policy — NEXLY.AI",
  description: "How NEXLY AI handles account data, project content, attachments, and AI-provider traffic.",
};

const OWNER_PLACEHOLDER = "[TO BE COMPLETED BY THE OWNER before public launch: legal operator name and contact email]";

const sections: Array<[string, string[]]> = [
  ["1. Who operates this service", [
    OWNER_PLACEHOLDER,
    "This policy describes the data practices of the NEXLY AI application you are using. It will be updated with the operator's details before public launch.",
  ]],
  ["2. Data we store", [
    "Account data: your name and email address, and a bcrypt hash of your password (your plain password is never stored).",
    "Project data: the projects, source files, conversations, messages, instructions, checkpoints, build results, and assets you create in the workspace.",
    "Usage records: for each AI request we log the provider and model used, input/output token counts, the estimated cost, success or failure, and timestamps. These records power your monthly budget and the usage indicator in the workspace header, and are scoped to your account only.",
    "Security records: sign-in session records (tokens are stored hashed, never in plain text) and audit log entries for security-relevant actions.",
    "Integration credentials: if you connect GitHub, Vercel, or Supabase, the tokens you supply are encrypted at rest on the server and are used only for actions you initiate (sync, deploy, database operations).",
  ]],
  ["3. How attachments are processed", [
    "Images and PDFs you attach are processed on our servers to extract text (including OCR for scanned pages) and to render relevant pages as images, so the selected AI model can analyze them. Attachment contents are not retained as separate files beyond your project/message records described above, and file contents are never written to application logs.",
  ]],
  ["4. Data shared with third parties", [
    "AI providers you choose: when you send a prompt, the conversation content (including extracted attachment text and images) is sent to the AI provider you selected — OpenAI, Anthropic, Google Gemini, or DeepSeek — using either your own API key (BYOK) or server credentials where configured. Each provider processes that data under its own privacy policy.",
    "Web search: when a response uses web search, your query terms may be sent to the search providers we integrate (Firecrawl, Tavily, Exa, SerpApi, Wikipedia).",
    "The built-in Local Architect model runs deterministically on our servers and sends nothing to external AI providers.",
    "Hosting: the application and database are hosted on our infrastructure providers (Vercel and Supabase), which process data on our behalf to operate the service.",
  ]],
  ["5. Cookies and sessions", [
    "We use a single essential session cookie to keep you signed in. It is HttpOnly (not accessible to page scripts), SameSite=Lax, expires after 14 days, and is marked Secure whenever the site is served over HTTPS. We do not use advertising or tracking cookies. [OWNER TO CONFIRM: confirm no analytics tooling is added without updating this section.]",
  ]],
  ["6. Your controls", [
    "Export: you can export your data from Settings at any time.",
    "Provider keys: you control which provider API keys are stored (encrypted) and can remove them in Settings; stored keys are never returned to the browser after saving.",
    "Budgets: paid AI usage is off by default and only runs when you enable it and set a monthly budget.",
    "Deletion: there is currently no self-service account deletion button. To request deletion of your account and associated data, contact the operator once the contact details above are completed. [OWNER TO CONFIRM: add self-service deletion or a monitored contact channel before launch.]",
  ]],
  ["7. Security measures", [
    "Passwords are hashed with bcrypt; session tokens are stored as SHA-256 hashes; API keys and integration tokens are encrypted at rest.",
    "Uploads are validated by file content (magic bytes), not by filename or declared type, with size limits per file and per message.",
    "Access is scoped per user: project, conversation, and usage data are only ever returned to their owner, and every API route requires an authenticated session.",
    "Rate limits apply to sign-in, registration, project creation, and AI requests.",
  ]],
  ["8. Changes to this policy", [
    "If these practices change materially, this page will be updated with a new 'last updated' date. [OWNER TO CONFIRM: add a change-notification commitment appropriate to your launch.]",
  ]],
];

export default function PrivacyPage() {
  return (
    <main className="nx-container" style={{ maxWidth: 780, padding: "56px 0 72px" }}>
      <p style={{ fontSize: 12, fontWeight: 800, letterSpacing: ".12em", color: "var(--brand)" }}>NEXLY.AI</p>
      <h1 style={{ fontSize: 34, fontWeight: 850, margin: "10px 0 6px" }}>Privacy Policy</h1>
      <p style={{ color: "var(--muted)", fontSize: 14 }}>Last updated: December 30, 2026</p>
      <div style={{ marginTop: 28, display: "grid", gap: 26 }}>
        {sections.map(([title, paragraphs]) => (
          <section key={title}>
            <h2 style={{ fontSize: 18, fontWeight: 760, marginBottom: 8 }}>{title}</h2>
            {paragraphs.map((p) => (
              <p key={p.slice(0, 40)} style={{ fontSize: 14.5, lineHeight: 1.65, color: "var(--ink)", marginBottom: 8 }}>{p}</p>
            ))}
          </section>
        ))}
      </div>
      <p style={{ marginTop: 36, fontSize: 13 }}>
        <Link href="/" style={{ color: "var(--brand)", fontWeight: 650 }}>← Back to NEXLY.AI home</Link>
      </p>
    </main>
  );
}
