import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  alternates: { canonical: "/terms" },
  title: "Terms of Service — NEXLY.AI",
  description: "Terms governing use of the NEXLY AI application, including AI output, BYOK provider keys, and acceptable use.",
};

const OWNER_PLACEHOLDER = "[TO BE COMPLETED BY THE OWNER before public launch: legal operator name and contact email]";

const sections: Array<[string, string[]]> = [
  ["1. The service", [
    OWNER_PLACEHOLDER,
    "NEXLY AI is an AI-assisted software development workspace: you describe what you want to build, and the application plans, generates and edits source files, builds previews, and can sync and deploy them to your own GitHub/Vercel accounts. Features, models, and limits may change over time.",
  ]],
  ["2. Your account", [
    "You are responsible for the accuracy of your account details, for keeping your credentials confidential, and for all activity under your account. Notify the operator (once contact details above are completed) if you suspect unauthorized access.",
    "You must be legally permitted to form a binding contract to use the service, or use it through a guardian/organization that is.",
  ]],
  ["3. AI-generated output", [
    "Responses and generated code may be inaccurate, incomplete, or unsuitable for a particular purpose. You are responsible for reviewing, testing, and verifying everything the service generates before relying on or deploying it. Nothing generated constitutes professional (legal, financial, medical, or other) advice.",
    "Unless a specific open-source license is displayed with a generated project, ownership and licensing of generated output are [OWNER TO CONFIRM: state the launch licensing position for generated code and project files].",
  ]],
  ["4. Bring-your-own-key providers and third-party services", [
    "When you supply your own AI provider API keys (BYOK), those keys are used under your own agreements with those providers, and provider charges are billed by them to you. You are responsible for each provider's acceptable-use policies and for any costs your keys incur.",
    "GitHub, Vercel, and Supabase integrations act on your connected accounts at your direction; their terms govern those services.",
  ]],
  ["5. Acceptable use", [
    "Do not use the service to create unlawful, infringing, or harmful content; to attack or probe other users' data or the service infrastructure; to circumvent rate limits, budgets, or access controls; or to resell access provided here. The service may suspend accounts that abuse it, interfere with other users, or create security risk.",
    "Usage limits (including spend budgets you set, and any service-side fair-use limits) are enforced by our usage ledger. Budgets are estimates based on provider token pricing and may differ slightly from a provider's final invoice.",
  ]],
  ["6. Your content", [
    "You retain ownership of the code, prompts, and files you create. By using AI features you authorize us to process that content as described in the Privacy Policy, including sending it to the AI and search providers you select.",
    "Do not upload content you do not have the right to upload, including others' confidential material or credentials. API keys belong in Settings/Secrets fields, never in prompts or file contents.",
  ]],
  ["7. Availability and liability", [
    "The service is provided “as is” and “as available”, without warranties of any kind, express or implied, including fitness for a particular purpose and non-infringement. To the maximum extent permitted by law, the operator is not liable for indirect, incidental, or consequential damages arising from use of the service or reliance on generated output. [OWNER TO CONFIRM with legal counsel: liability caps, warranty disclaimers, and governing law before public launch.]",
    "We may modify, suspend, or discontinue features, and may change these terms with notice on this page.",
  ]],
  ["8. Governing terms", [
    "[OWNER TO COMPLETE BEFORE LAUNCH: governing law/jurisdiction, dispute resolution, and any required consumer disclosures for your structure and region.]",
  ]],
];

export default function TermsPage() {
  return (
    <main className="nx-container" style={{ maxWidth: 780, padding: "56px 0 72px" }}>
      <p style={{ fontSize: 12, fontWeight: 800, letterSpacing: ".12em", color: "var(--brand)" }}>NEXLY.AI</p>
      <h1 style={{ fontSize: 34, fontWeight: 850, margin: "10px 0 6px" }}>Terms of Service</h1>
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
        {" · "}
        <Link href="/privacy" style={{ color: "var(--brand)", fontWeight: 650 }}>Privacy Policy</Link>
      </p>
    </main>
  );
}
