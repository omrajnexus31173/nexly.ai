import Link from "next/link";
import {
  ArrowRight,
  Blocks,
  Boxes,
  GitBranch,
  Layers,
  LayoutDashboard,
  LockKeyhole,
  Play,
  Rocket,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Terminal,
  Workflow,
  Code2,
  Eye,
  SlidersHorizontal,
  Image as ImageIcon,
  FileText,
  ScanText,
} from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { isGithubOauthConfigured } from "@/lib/integrations/github";
import { isVercelOauthConfigured } from "@/lib/integrations/vercel";
import { Navbar } from "@/components/Navbar";

export const dynamic = "force-dynamic";

const EXAMPLES = [
  { title: "SaaS Operations Dashboard", desc: "KPI cards, revenue analytics, searchable customer records, and CSV-ready reporting.", badge: "Dashboard", stack: "react", icon: LayoutDashboard, gradient: "linear-gradient(135deg, #eef2ff, #f5f3ff)" },
  { title: "Curated Commerce Store", desc: "Product catalog, instant search, category filters, shopping cart, and order summary.", badge: "E-commerce", stack: "react", icon: ShoppingBag, gradient: "linear-gradient(135deg, #fff7ed, #fef2f2)" },
  { title: "Studio Portfolio Website", desc: "Editorial design, responsive sections, project showcase, and interactive contact form.", badge: "Website", stack: "html", icon: Layers, gradient: "linear-gradient(135deg, #ecfdf5, #eff6ff)" },
  { title: "AI Prompt Workspace", desc: "A focused prompt library, structured output studio, and saved workflow templates.", badge: "AI App", stack: "react", icon: Sparkles, gradient: "linear-gradient(135deg, #fdf4ff, #eef2ff)" },
];

export default async function HomePage() {
  const user = await getCurrentUser();
  const githubOauth = isGithubOauthConfigured();
  const vercelOauth = isVercelOauthConfigured();
  return <div style={{ background: "var(--bg)" }}>
    <Navbar user={user ? { name: user.name, email: user.email } : null} />
    <main>
      <section className="hero-section">
        <div className="nx-container hero-grid">
          <div>
            <div className="hero-kicker"><Sparkles size={14} /> Meet your autonomous software studio</div>
            <h1 className="hero-title">Build anything.<br /><span style={{ color: "var(--brand)" }}>Just describe it.</span></h1>
            <p className="hero-subtitle">NEXLY turns natural language into complete, editable, testable software projects. Plan the architecture, generate real source files, inspect a live preview, and ship through GitHub and Vercel.</p>
            <div className="hero-actions">
              <Link href={user ? "/projects/new" : "/auth?mode=register"} className="nx-button primary" style={{ padding: "13px 20px", fontSize: 14 }}>Start using NEXLY AI <ArrowRight size={17} /></Link>
              <Link href="/auth" className="nx-button" style={{ padding: "13px 18px" }}><Play size={15} /> Explore live demo</Link>
            </div>
            <div className="hero-trust">
              <span className="inline-flex items-center gap-1.5"><ShieldCheck size={15} style={{ color: "var(--mint)" }} /> Private by default</span>
              <span className="inline-flex items-center gap-1.5"><Code2 size={15} style={{ color: "var(--brand)" }} /> Real source files</span>
              <span className="inline-flex items-center gap-1.5"><LockKeyhole size={15} style={{ color: "var(--amber)" }} /> No silent paid AI usage</span>
            </div>
          </div>
          <div className="hero-visual">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/images/hero-orbit.png" alt="Abstract glass modules representing modular software built with NEXLY" />
            <div className="hero-orb-pill"><span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-emerald-400" />Isolated live preview</div>
            <div className="hero-prompt-card">
              <div className="mb-2 flex items-center justify-between text-[11px] font-bold"><span className="inline-flex items-center gap-1.5" style={{ color: "var(--brand)" }}><Sparkles size={13} /> NEXLY Studio</span><span className="nx-pill success" style={{ padding: "2px 8px", fontSize: 10 }}>BUILD VERIFIED</span></div>
              <p className="m-0 text-[12px] leading-relaxed nx-muted">“Create a SaaS analytics dashboard with revenue metrics, searchable customers, and clean responsive design...”</p>
              <div className="mt-3 flex items-center justify-between"><span className="text-[11px] font-semibold nx-muted">14 files · React + Vite · Supabase SQL</span><Link href="/auth" className="nx-button primary sm" style={{ padding: "6px 11px", fontSize: 11 }}>Open workspace <ArrowRight size={12} /></Link></div>
            </div>
          </div>
        </div>
      </section>

      <section id="templates" className="nx-container py-16">
        <div className="mb-7 flex flex-wrap items-end justify-between gap-4"><div><span className="nx-pill brand">STARTING POINTS</span><h2 className="nx-section-title mt-3">From idea to interactive product</h2><p className="nx-muted mt-2 text-[14.5px]">Pick an example or start with a blank prompt. Every project is yours to edit, export, and deploy.</p></div></div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {EXAMPLES.map((item) => { const Icon = item.icon; const href = user ? `/projects/new?prompt=${encodeURIComponent(item.desc)}&name=${encodeURIComponent(item.title)}&stack=${item.stack}` : `/auth?mode=register`; return <Link key={item.title} href={href} className="nx-card example-card"><div className="flex items-center justify-between"><div className="example-icon"><Icon size={19} /></div><span className="nx-pill" style={{ fontSize: 10 }}>{item.badge}</span></div><div style={{ background: item.gradient }} className="flex h-24 items-center justify-center rounded-xl"><Icon size={32} style={{ color: "var(--brand)", opacity: .55 }} /></div><div><h3 className="text-[15.5px] font-bold tracking-tight">{item.title}</h3><p className="nx-muted mt-1.5 text-[12.5px] leading-relaxed">{item.desc}</p></div><span className="mt-auto inline-flex items-center gap-1.5 text-[12px] font-bold" style={{ color: "var(--brand)" }}>Use template <ArrowRight size={13} /></span></Link>; })}
        </div>
      </section>

      <section id="capabilities" className="nx-container py-16">
        <div className="text-center"><span className="nx-pill brand">BUILT LIKE AN ENGINEERING TEAM</span><h2 className="nx-section-title mt-3">More than a chatbot with a button</h2><p className="nx-muted mx-auto mt-2 max-w-2xl text-[14.5px]">NEXLY combines planning, tool-driven source editing, isolated builds, persistent memory, and transparent model routing in one workspace.</p></div>
        <div className="mt-9 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[
            { icon: Workflow, title: "Plan, Build & Chat modes", desc: "Review a structured engineering plan before edits, authorize builds, or investigate your code read-only in Chat mode." },
            { icon: Terminal, title: "Real builds & error repair", desc: "We build your app for real — React, Next.js, plain HTML, or Node — and fix errors for you." },
            { icon: Eye, title: "Live application preview", desc: "Test the generated application in desktop and mobile viewports. Refresh instantly after verified builds." },
            { icon: Blocks, title: "Strict instruction engine", desc: "Persist project requirements, stack choices, and design preferences across sessions and model switches." },
            { icon: SlidersHorizontal, title: "Multi-model orchestration", desc: "Route across OpenAI, Anthropic, Gemini, and DeepSeek through official APIs with automatic fallback and strict budget gates." },
            { icon: Boxes, title: "Full project portability", desc: "Explore files, edit code manually, restore checkpoints, and download your complete project as a ZIP archive." },
          ].map((feature) => { const Icon = feature.icon; return <div key={feature.title} className="nx-card feature-card"><div className="example-icon"><Icon size={19} /></div><h3 className="text-[16px] font-bold">{feature.title}</h3><p className="nx-muted m-0 text-[13px] leading-relaxed">{feature.desc}</p></div>; })}
        </div>
      </section>

      <section id="multimodal" className="nx-container py-16">
        <div className="text-center"><span className="nx-pill brand">FILES IN, ANSWERS OUT</span><h2 className="nx-section-title mt-3">Understand documents, not just prompts</h2><p className="nx-muted mx-auto mt-2 max-w-2xl text-[14.5px]">Attach a screenshot, a scanned PDF, or a research paper. NEXLY extracts the text, renders the pages, runs OCR where needed, and grounds its answers in what is actually on the page.</p></div>
        <div className="mt-9 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {[
            { icon: ImageIcon, title: "Image understanding", desc: "Screenshots, error screens, architecture diagrams, flowcharts, and Excel tables are analyzed by vision-capable models, with visible facts kept separate from interpretation." },
            { icon: ScanText, title: "Scanned PDFs via OCR", desc: "Image-based and mixed PDFs are read page by page — OCR text plus rendered page images — so scans answer just as reliably as digital files." },
            { icon: FileText, title: "Page-specific answers", desc: "Ask about page 6 of a paper and the answer comes from page 6, tables and charts included, cited by page number." },
            { icon: ShieldCheck, title: "Transparent budgets", desc: "A usage ring in the workspace shows spend against your monthly budget from the server ledger. Paid calls pause at your limit; the free built-in model keeps working." },
          ].map((feature) => { const Icon = feature.icon; return <div key={feature.title} className="nx-card feature-card"><div className="example-icon"><Icon size={19} /></div><h3 className="text-[16px] font-bold">{feature.title}</h3><p className="nx-muted m-0 text-[13px] leading-relaxed">{feature.desc}</p></div>; })}
        </div>
      </section>

      <section id="workflow" className="nx-container py-16">
        <div className="nx-card p-7 sm:p-10">
          <div className="grid gap-8 lg:grid-cols-[.8fr_1.2fr] lg:items-center">
            <div><span className="nx-pill brand">THE WORKFLOW</span><h2 className="nx-section-title mt-3">Describe. Refine. Preview. Ship.</h2><p className="nx-muted mt-3 text-[14px] leading-relaxed">A calm, approachable workflow for beginners with the depth developers expect. Your source files and project history are always accessible.</p><Link href={user ? "/projects/new" : "/auth?mode=register"} className="nx-button primary mt-5">Create your first project <ArrowRight size={15} /></Link></div>
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                ["01", "Describe", "Explain your product in ordinary language. Beginners never need to configure infrastructure."],
                ["02", "Plan & approve", "Review architecture, features, data model, and risks before substantial modifications."],
                ["03", "Build & verify", "Generate source files, run isolated compilation, and inspect actual live output."],
                ["04", "Sync & deploy", "Commit to your GitHub repository and trigger a real Vercel deployment with your approval."],
              ].map(([num, title, desc]) => <div key={num} className="rounded-2xl border p-4" style={{ borderColor: "var(--border)", background: "var(--surface-2)" }}><span className="text-[11px] font-extrabold" style={{ color: "var(--brand)" }}>STEP {num}</span><h3 className="mt-1 text-[15px] font-bold">{title}</h3><p className="nx-muted mt-1 text-[12px] leading-relaxed">{desc}</p></div>)}
            </div>
          </div>
        </div>
      </section>

      <section id="integrations" className="nx-container py-16">
        <div className="flex flex-wrap items-end justify-between gap-4"><div><span className="nx-pill brand">OPEN & TRANSPARENT</span><h2 className="nx-section-title mt-3">Works with the tools you trust</h2><p className="nx-muted mt-2 max-w-xl text-[14px]">Connect accounts securely in Settings. Secrets are encrypted server-side and never returned to your browser.</p></div></div>
        <div className="mt-6 grid gap-4 md:grid-cols-4">
          {[
            { name: "PostgreSQL / Supabase", detail: "Row Level Security + project persistence", status: "Database active" },
            { name: "GitHub", detail: "OAuth or token · repo creation, commits & sync", status: githubOauth ? "OAuth ready" : "Token / OAuth setup" },
            { name: "Vercel", detail: "Real preview & production deployments via API", status: vercelOauth ? "OAuth ready" : "Token / OAuth setup" },
            { name: "AI Providers", detail: "OpenAI, Anthropic, Gemini, DeepSeek + Local Architect", status: "Budget-gated BYOK" },
          ].map((integration) => <div key={integration.name} className="nx-card p-5"><div className="flex items-center justify-between gap-2"><h3 className="text-[14.5px] font-bold">{integration.name}</h3><GitBranch size={16} style={{ color: "var(--brand)" }} /></div><p className="nx-muted mt-2 text-[12.5px] leading-relaxed">{integration.detail}</p><span className="nx-pill success mt-4" style={{ fontSize: 10 }}>{integration.status}</span></div>)}
        </div>
      </section>

      <section id="faq" className="nx-container py-16">
        <div className="text-center"><span className="nx-pill brand">QUESTIONS</span><h2 className="nx-section-title mt-3">Frequently asked questions</h2></div>
        <div className="mx-auto mt-9 grid max-w-3xl gap-3">
          {[
            { q: "Which AI models can I use?", a: "OpenAI, Anthropic, Gemini, and DeepSeek — with your own API keys (BYOK) stored encrypted in Settings — plus a free built-in Local Architect that works with no keys at all. NEXLY routes each request to the best eligible model and falls back automatically if a provider fails." },
            { q: "What files can I attach?", a: "PNG, JPG, WEBP, and GIF images; PDFs — text-based, scanned (read via OCR), mixed, and multi-page; and text files (TXT, Markdown, JSON, CSV, HTML, JS/TS/CSS). You can attach up to 4 files per message. DOCX and XLSX are not supported yet — save those as PDF or text first." },
            { q: "Can it read documents and charts accurately?", a: "NEXLY extracts the text layer, renders relevant pages as images, and OCRs scanned pages, then instructs the model to quote values exactly as shown, cite page numbers, and say when something is unreadable instead of guessing." },
            { q: "How much will it cost me?", a: "The Local Architect is free. Paid models only run when you enable paid usage and set a monthly budget in Settings; a ring in the workspace shows spend vs. budget in real time, and paid calls pause at your limit. With your own keys, the provider bills you directly." },
            { q: "Is my data private?", a: "Projects and conversations are scoped to your account, passwords and session tokens are hashed, and API keys are encrypted and never sent back to your browser. Attachments are sent only to the AI provider you select. The full details are in the Privacy Policy." },
            { q: "Can I take my work with me?", a: "Yes. Download any project as a ZIP, export your data from Settings, or sync generated code to your own GitHub repository and deploy with your Vercel account." },
          ].map((item) => (
            <details key={item.q} className="nx-card" style={{ padding: "16px 20px" }}>
              <summary style={{ fontWeight: 700, fontSize: 15, cursor: "pointer" }}>{item.q}</summary>
              <p className="nx-muted" style={{ margin: "10px 0 0", fontSize: 13.5, lineHeight: 1.65 }}>{item.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="nx-container pb-20 pt-4">
        <div className="rounded-[26px] px-7 py-12 text-center text-white sm:px-12" style={{ background: "linear-gradient(135deg,#1a1a33,#302584 55%,#5c4cf5)" }}>
          <Rocket size={26} className="mx-auto mb-3 opacity-90" />
          <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">Your next product starts with one sentence.</h2>
          <p className="mx-auto mt-3 max-w-lg text-sm text-indigo-100">No fake builds. No fake deployments. Just a real engineering workspace ready when you are.</p>
          <div className="mt-6 flex flex-wrap justify-center gap-3"><Link href={user ? "/projects/new" : "/auth?mode=register"} className="nx-button" style={{ background: "#fff", color: "#1e1b4b", borderColor: "#fff" }}>Start building <ArrowRight size={15} /></Link><Link href="/auth" className="nx-button" style={{ background: "rgba(255,255,255,.12)", color: "#fff", borderColor: "rgba(255,255,255,.25)" }}>Try interactive demo</Link></div>
        </div>
      </section>
    </main>
    <footer className="border-t py-6" style={{ borderColor: "var(--border)" }}><div className="nx-container flex flex-wrap items-center justify-between gap-4 text-[12px] nx-muted"><span>© 2026 NEXLY.AI · Build Anything. Just Describe It.</span><span className="flex flex-wrap items-center gap-4"><Link href="/privacy" style={{ color: "inherit" }}>Privacy Policy</Link><Link href="/terms" style={{ color: "inherit" }}>Terms of Service</Link><a href="https://github.com/omrajnexus31173/nexly.ai/issues" target="_blank" rel="noreferrer" style={{ color: "inherit" }}>Feedback</a></span><span>Powered by official third-party AI APIs and your connected GitHub / Vercel accounts.</span></div></footer>
  </div>;
}
