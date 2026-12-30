import type { SpecObject, SupportedStack } from "@/lib/types";

const PALETTES: Record<string, { primary: string; secondary: string; glow: string; surface: string }> = {
  violet: { primary: "#6254F5", secondary: "#A78BFA", glow: "rgba(98,84,245,0.16)", surface: "#F6F5FF" },
  ocean: { primary: "#2563EB", secondary: "#38BDF8", glow: "rgba(37,99,235,0.15)", surface: "#EFF6FF" },
  emerald: { primary: "#059669", secondary: "#34D399", glow: "rgba(5,150,105,0.15)", surface: "#ECFDF5" },
  coral: { primary: "#E15A4A", secondary: "#F59E0B", glow: "rgba(225,90,74,0.16)", surface: "#FFF5F2" },
  ink: { primary: "#18181B", secondary: "#64748B", glow: "rgba(24,24,27,0.11)", surface: "#F4F4F5" },
};

function choosePalette(description: string, instructions: string[]) {
  const text = `${description} ${instructions.join(" ")}`.toLowerCase();
  if (/emerald|green|mint|finance|health|eco/.test(text)) return PALETTES.emerald;
  if (/coral|orange|red|warm|food|restaurant/.test(text)) return PALETTES.coral;
  if (/ocean|blue|sky|cyan|analytic|cloud/.test(text)) return PALETTES.ocean;
  if (/black|minimal|monochrome|ink/.test(text)) return PALETTES.ink;
  return PALETTES.violet;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function humanizeSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "nexly-app";
}

function deriveFeatures(description: string, category: string, instructions: string[]): string[] {
  const lower = description.toLowerCase();
  const defaults: Record<string, string[]> = {
    dashboard: ["Real-time KPI overview", "Interactive revenue analytics", "Searchable records & status filters", "Create, edit and export records", "Workspace settings & team controls"],
    ecommerce: ["Curated product catalog", "Category & live search filtering", "Interactive shopping cart drawer", "Local checkout & order summary", "Customer favorites & product quick view"],
    website: ["Editorial hero & story", "Feature highlights", "Interactive portfolio showcase", "Client testimonials", "Working contact form"],
    booking: ["Service catalog", "Date & time slot picker", "Instant booking confirmation", "Upcoming appointments manager", "Customer notes & reminders"],
    "ai-app": ["Prompt workspace", "Smart response studio", "Saved prompt library", "Conversation history", "Export generated outputs"],
    api: ["Live API endpoint explorer", "Request & response inspector", "Collection management", "Schema documentation", "Health diagnostics"],
    "web-app": ["Interactive workspace", "Create & organize items", "Search, filter & status controls", "Persistent local data", "Activity & insights panel"],
  };
  const base = defaults[category] || defaults["web-app"];
  const detected: string[] = [];
  if (/auth|login|account|sign in/.test(lower)) detected.push("Account & access controls");
  if (/payment|billing|stripe|checkout/.test(lower)) detected.push("Checkout & billing workflow");
  if (/notification|alert|email/.test(lower)) detected.push("Notification center");
  if (/report|export|csv|pdf/.test(lower)) detected.push("Exportable reports");
  if (/calendar|schedule|date/.test(lower)) detected.push("Calendar scheduling");
  if (/review|rating|feedback/.test(lower)) detected.push("Ratings & feedback");
  for (const instruction of instructions.slice(0, 4)) {
    const clean = instruction.trim().slice(0, 54);
    if (clean && !base.some((b) => b.toLowerCase() === clean.toLowerCase()) && !detected.includes(clean)) {
      detected.push(clean);
    }
  }
  return [...base.slice(0, 4), ...detected.slice(0, 4), base[base.length - 1]].slice(0, 8);
}

export function createSpecification(input: {
  name: string;
  description: string;
  stack: SupportedStack;
  attachments?: Array<{ name: string; content: string }>;
  instructions?: string[];
}): SpecObject {
  const category = input.description.toLowerCase().match(/shop|store|commerce|cart|product|marketplace/) ? "ecommerce"
    : input.description.toLowerCase().match(/dashboard|analytics|admin|crm|management|saas/) ? "dashboard"
    : input.description.toLowerCase().match(/portfolio|landing|marketing|website|agency/) ? "website"
    : input.description.toLowerCase().match(/book|appointment|schedule|clinic|restaurant/) ? "booking"
    : input.description.toLowerCase().match(/ai|assistant|chat|copilot/) ? "ai-app"
    : input.description.toLowerCase().match(/api|backend|service/) ? "api" : "web-app";
  const features = deriveFeatures(input.description, category, input.instructions || []);
  return {
    summary: `${input.name} — ${input.description}`,
    category,
    stack: input.stack,
    targetAudience: category === "dashboard" ? "Operators, managers, and SaaS teams" : category === "ecommerce" ? "Customers and store administrators" : "End users seeking a polished digital experience",
    coreFeatures: features,
    designDirection: "Clean editorial layout, crisp typography, responsive surfaces, accessible controls, custom accent palette.",
    dataModel: ["id: string", "title: string", "status: string", "category: string", "value: number", "description: string", "createdAt: string"],
    integrations: input.stack === "next" || input.stack === "node" ? ["PostgreSQL / Supabase schema", "REST API route", "GitHub sync", "Vercel deployment"] : ["Local persistence adapter", "GitHub sync", "Vercel deployment"],
    guardrails: ["Never expose service-role keys or OAuth tokens", "Preserve existing project instructions", "Validate inputs and sanitize rendered text", "Avoid unapproved external dependencies", "Keep generated code editable and buildable"],
    sources: (input.attachments || []).map((a) => a.name),
  };
}

export function createDevelopmentPlan(spec: SpecObject): Record<string, unknown> {
  return {
    title: `Engineering blueprint for ${spec.summary.split(" — ")[0]}`,
    complexity: spec.coreFeatures.length > 6 ? "moderate" : "focused",
    architecture: {
      frontend: spec.stack === "html" ? "Semantic HTML, modular CSS, vanilla JavaScript" : spec.stack === "next" ? "Next.js App Router + React client components" : spec.stack === "node" ? "Node.js HTTP API + static web dashboard" : "Vite + React + TypeScript",
      data: "Structured local state with optional PostgreSQL schema migration",
      preview: "Isolated esbuild compilation served in sandboxed iframe",
    },
    requirementsCoverage: [...spec.coreFeatures],
    dataRequirements: spec.dataModel,
    integrations: spec.integrations,
    risks: ["External AI API usage requires valid credentials and budget authorization", "Vercel production deployment requires connected GitHub repository and Vercel token", "Browser preview runs in an isolated sandbox without server-side secrets"],
    steps: [
      { phase: "01", title: "Scaffold project", details: `Initialize ${spec.stack.toUpperCase()} source files, dependencies, configuration, and README.`, files: ["package.json", spec.stack === "html" ? "index.html" : spec.stack === "next" ? "app/page.tsx" : "src/App.tsx"] },
      { phase: "02", title: "Implement domain experience", details: `Build ${spec.category.replace("-", " ")} interface with ${spec.coreFeatures.slice(0, 3).join(", ")}.`, files: spec.stack === "html" ? ["styles.css", "app.js"] : ["src/components/Workspace.tsx", "src/styles.css"] },
      { phase: "03", title: "Data & persistence layer", details: "Wire interactive state, local persistence, and database schema for optional Supabase deployment.", files: ["supabase/schema.sql", "README.md"] },
      { phase: "04", title: "Compile, diagnose & verify", details: "Run isolated browser bundle, syntax checks, and inspect diagnostics before updating preview.", files: ["dist/preview"] },
    ],
    approved: false,
    createdAt: new Date().toISOString(),
  };
}

function generateCss(palette: ReturnType<typeof choosePalette>, darkPreferred: boolean) {
  const bg = darkPreferred ? "#0E1017" : "#F9FAFC";
  const surface = darkPreferred ? "#171A24" : "#FFFFFF";
  const text = darkPreferred ? "#F4F5F9" : "#171821";
  const muted = darkPreferred ? "#A1A5B5" : "#697084";
  const border = darkPreferred ? "#2A2E3D" : "#E6E8F0";
  return `:root {
  --primary: ${palette.primary};
  --secondary: ${palette.secondary};
  --glow: ${palette.glow};
  --soft: ${palette.surface};
  --bg: ${bg};
  --surface: ${surface};
  --text: ${text};
  --muted: ${muted};
  --border: ${border};
  --radius: 18px;
  --shadow: 0 12px 32px rgba(20, 24, 45, 0.07);
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: var(--bg); color: var(--text); font-family: Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
body { min-height: 100vh; }
button, input, textarea, select { font: inherit; }
button { cursor: pointer; }
.app-shell { min-height: 100vh; display: grid; grid-template-columns: 232px minmax(0, 1fr); }
.sidebar { background: var(--surface); border-right: 1px solid var(--border); padding: 24px 16px; display: flex; flex-direction: column; gap: 22px; }
.brand { display: flex; align-items: center; gap: 11px; padding: 2px 8px; font-weight: 800; font-size: 16px; letter-spacing: -0.03em; }
.brand-mark { width: 32px; height: 32px; border-radius: 10px; background: var(--primary); color: white; display: grid; place-items: center; font-size: 15px; }
.nav-label { font-size: 10px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; color: var(--muted); padding: 0 10px; }
.nav { display: flex; flex-direction: column; gap: 4px; }
.nav button { background: transparent; border: 0; color: var(--muted); padding: 10px 12px; border-radius: 11px; text-align: left; font-size: 13px; font-weight: 600; display: flex; align-items: center; gap: 10px; }
.nav button.active, .nav button:hover { background: var(--soft); color: var(--primary); }
.sidebar-foot { margin-top: auto; border: 1px solid var(--border); border-radius: 14px; padding: 14px; font-size: 12px; color: var(--muted); }
.sidebar-foot strong { display: block; color: var(--text); margin-bottom: 4px; font-size: 12px; }
.main { min-width: 0; padding: 24px 28px 42px; max-width: 1240px; width: 100%; margin: 0 auto; }
.topbar { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 24px; }
.breadcrumb { font-size: 12px; color: var(--muted); font-weight: 600; }
.topbar-actions { display: flex; align-items: center; gap: 10px; }
.icon-btn { width: 36px; height: 36px; border-radius: 10px; border: 1px solid var(--border); background: var(--surface); color: var(--text); display: grid; place-items: center; }
.btn { border: 1px solid var(--border); background: var(--surface); color: var(--text); border-radius: 10px; padding: 9px 14px; font-size: 13px; font-weight: 650; transition: transform .15s, opacity .15s; }
.btn:hover { transform: translateY(-1px); }
.btn.primary { background: var(--primary); border-color: var(--primary); color: #fff; box-shadow: 0 6px 16px var(--glow); }
.hero { background: linear-gradient(135deg, var(--surface) 0%, var(--soft) 100%); border: 1px solid var(--border); border-radius: 22px; padding: 26px; display: flex; align-items: center; justify-content: space-between; gap: 20px; box-shadow: var(--shadow); }
.hero h1 { margin: 8px 0 8px; font-size: clamp(22px, 2.6vw, 31px); line-height: 1.15; letter-spacing: -0.04em; }
.hero p { margin: 0; color: var(--muted); font-size: 13.5px; line-height: 1.6; max-width: 580px; }
.eyebrow { display: inline-flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 700; color: var(--primary); background: var(--surface); padding: 5px 10px; border-radius: 999px; border: 1px solid var(--border); }
.hero-art { width: 140px; height: 112px; border-radius: 18px; background: radial-gradient(circle at 72% 26%, var(--secondary), transparent 55%), linear-gradient(140deg, var(--primary), #1b1c3a); position: relative; flex: none; overflow: hidden; }
.hero-art::before { content: ""; position: absolute; width: 98px; height: 98px; border-radius: 26px; background: rgba(255,255,255,0.2); transform: rotate(28deg); left: 22px; top: 16px; backdrop-filter: blur(5px); }
.hero-art::after { content: ""; position: absolute; width: 56px; height: 56px; border-radius: 15px; background: rgba(255,255,255,0.65); right: 14px; bottom: 14px; }
.stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; margin: 18px 0 22px; }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 18px; box-shadow: var(--shadow); }
.stat-label { font-size: 12px; color: var(--muted); font-weight: 600; }
.stat-value { font-size: 24px; font-weight: 800; letter-spacing: -0.04em; margin-top: 7px; }
.stat-delta { display: inline-block; margin-top: 6px; font-size: 11px; font-weight: 700; color: #059669; background: rgba(5,150,105,0.1); padding: 3px 7px; border-radius: 999px; }
.section-head { display: flex; align-items: center; justify-content: space-between; margin: 22px 0 12px; gap: 12px; }
.section-head h2 { margin: 0; font-size: 16px; letter-spacing: -0.02em; }
.toolbar { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
.search { border: 1px solid var(--border); background: var(--surface); color: var(--text); border-radius: 10px; padding: 9px 12px; font-size: 13px; min-width: 210px; outline: none; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(238px, 1fr)); gap: 14px; }
.item-card { background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 16px; transition: transform .15s, box-shadow .15s; display: flex; flex-direction: column; gap: 10px; }
.item-card:hover { transform: translateY(-2px); box-shadow: 0 12px 26px rgba(24,24,40,0.1); }
.badge { display: inline-flex; padding: 4px 8px; border-radius: 999px; font-size: 10px; font-weight: 750; background: var(--soft); color: var(--primary); width: fit-content; }
.item-title { margin: 0; font-size: 15px; font-weight: 750; letter-spacing: -0.02em; }
.item-desc { margin: 0; font-size: 12px; color: var(--muted); line-height: 1.55; flex: 1; }
.item-footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-top: 8px; border-top: 1px solid var(--border); }
.price { font-weight: 800; font-size: 15px; }
.item-actions { display: flex; gap: 6px; }
.small-btn { border: 1px solid var(--border); background: var(--bg); color: var(--text); border-radius: 8px; padding: 6px 9px; font-size: 11px; font-weight: 650; }
.small-btn.active, .small-btn:hover { background: var(--primary); color: #fff; border-color: var(--primary); }
.table-wrap { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th { text-align: left; color: var(--muted); font-size: 11px; text-transform: uppercase; letter-spacing: .07em; padding: 10px 12px; border-bottom: 1px solid var(--border); }
td { padding: 12px; border-bottom: 1px solid var(--border); }
.status { padding: 4px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; background: rgba(5,150,105,0.11); color: #059669; }
.status.pending { background: rgba(245,158,11,0.14); color: #B45309; }
.feature-strip { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin-top: 18px; }
.feature-pill { background: var(--surface); border: 1px solid var(--border); border-radius: 13px; padding: 14px; font-size: 12px; font-weight: 650; }
.feature-pill span { color: var(--primary); display: block; font-size: 16px; margin-bottom: 6px; }
.modal-backdrop { position: fixed; inset: 0; background: rgba(15,18,30,0.48); display: grid; place-items: center; padding: 16px; z-index: 40; }
.modal { width: min(440px, 100%); background: var(--surface); color: var(--text); border: 1px solid var(--border); border-radius: 18px; padding: 22px; box-shadow: 0 24px 70px rgba(0,0,0,.25); }
.modal h3 { margin: 0 0 14px; font-size: 17px; }
.field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; font-size: 12px; font-weight: 650; }
.field input, .field select, .field textarea { width: 100%; border: 1px solid var(--border); background: var(--bg); color: var(--text); border-radius: 9px; padding: 10px; font-size: 13px; }
.modal-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
.toast { position: fixed; bottom: 20px; right: 20px; background: var(--text); color: var(--surface); padding: 11px 16px; border-radius: 10px; font-size: 12px; font-weight: 650; z-index: 60; }
.chart-bars { height: 132px; display: flex; align-items: end; gap: 9px; padding: 12px 4px 0; }
.chart-bars div { flex: 1; background: linear-gradient(180deg, var(--secondary), var(--primary)); border-radius: 8px 8px 3px 3px; min-height: 12px; transition: height .3s; }
.cart-drawer { position: fixed; top: 0; right: 0; bottom: 0; width: min(360px, 90vw); background: var(--surface); border-left: 1px solid var(--border); padding: 22px; z-index: 45; box-shadow: -12px 0 38px rgba(0,0,0,.12); }
.qty { display: flex; align-items: center; gap: 8px; }
@media (max-width: 840px) {
  .app-shell { grid-template-columns: 1fr; }
  .sidebar { display: none; }
  .main { padding: 16px; }
  .stats { grid-template-columns: 1fr 1fr; }
  .hero-art { display: none; }
  .hero { padding: 20px; }
}
@media (max-width: 520px) {
  .stats { grid-template-columns: 1fr; }
  .topbar { flex-wrap: wrap; }
  .breadcrumb { font-size: 16px; }
}
`;
}

function generateReactComponent(spec: SpecObject, category: string) {
  const heading = spec.summary.split(" — ")[0];
  const categoryCopy: Record<string, { eyebrow: string; heroSubtitle: string; cta: string; itemNoun: string; secondNoun: string }> = {
    dashboard: { eyebrow: "OPERATIONS WORKSPACE", heroSubtitle: `Track key metrics, manage records, and keep your team aligned inside ${heading}.`, cta: "New Record", itemNoun: "Active Records", secondNoun: "Recent Activity" },
    ecommerce: { eyebrow: "CURATED STOREFRONT", heroSubtitle: `Discover thoughtfully selected products at ${heading}. Add favorites and check out in seconds.`, cta: "Explore Collection", itemNoun: "Featured Collection", secondNoun: "Why Shop With Us" },
    website: { eyebrow: "DIGITAL EXPERIENCE", heroSubtitle: `Explore the story, capabilities, and services behind ${heading}.`, cta: "Get in Touch", itemNoun: "Highlights", secondNoun: "What We Deliver" },
    booking: { eyebrow: "APPOINTMENTS & SCHEDULING", heroSubtitle: `Choose a service, pick a time, and confirm your appointment with ${heading}.`, cta: "Book a Session", itemNoun: "Available Services", secondNoun: "Upcoming Bookings" },
    "ai-app": { eyebrow: "AI WORKSPACE", heroSubtitle: `Organize prompts, draft outputs, and manage AI-assisted workflows inside ${heading}.`, cta: "New Prompt", itemNoun: "Prompt Library", secondNoun: "Generated Outputs" },
    api: { eyebrow: "DEVELOPER CONSOLE", heroSubtitle: `Inspect endpoints, test request payloads, and review response schemas for ${heading}.`, cta: "New Endpoint", itemNoun: "API Collections", secondNoun: "Endpoint Health" },
    "web-app": { eyebrow: "INTERACTIVE WORKSPACE", heroSubtitle: `Organize work, track progress, and collaborate effortlessly in ${heading}.`, cta: "Create Item", itemNoun: "Workspace Items", secondNoun: "Activity Feed" },
  };
  const copy = categoryCopy[category] || categoryCopy["web-app"];
  return `import React, { useEffect, useMemo, useState } from "react";
import { config, initialItems, type WorkspaceItem } from "./data";

type View = "overview" | "items" | "insights" | "settings";

function StatCard({ label, value, delta }: { label: string; value: string; delta: string }) {
  return <div className="card"><div className="stat-label">{label}</div><div className="stat-value">{value}</div><span className="stat-delta">{delta}</span></div>;
}

export default function App() {
  const [view, setView] = useState<View>("overview");
  const [items, setItems] = useState<WorkspaceItem[]>(() => {
    try {
      const saved = localStorage.getItem(config.storageKey);
      if (saved) return JSON.parse(saved) as WorkspaceItem[];
    } catch { /* storage unavailable in restricted browser contexts */ }
    return initialItems;
  });
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [modalOpen, setModalOpen] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [form, setForm] = useState({ title: "", category: "General", status: "Active", value: 49, description: "" });
  const [toast, setToast] = useState("");
  const [period, setPeriod] = useState("7D");

  useEffect(() => {
    try { localStorage.setItem(config.storageKey, JSON.stringify(items)); } catch { /* ignore */ }
  }, [items]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 3000);
    return () => clearTimeout(timer);
  }, [toast]);

  const filtered = useMemo(() => items.filter((item) => {
    const matchesQuery = (item.title + " " + item.description + " " + item.category).toLowerCase().includes(query.toLowerCase());
    const matchesStatus = statusFilter === "all" || item.status.toLowerCase() === statusFilter.toLowerCase();
    return matchesQuery && matchesStatus;
  }), [items, query, statusFilter]);

  const metrics = useMemo(() => {
    const total = items.reduce((sum, item) => sum + Number(item.value || 0), 0);
    const active = items.filter((item) => item.status === "Active").length;
    return [
      { label: "Total Items", value: String(items.length), delta: "+12.4% this month" },
      { label: "Tracked Value", value: "$" + total.toLocaleString(), delta: "+8.2% vs prior" },
      { label: "Active Now", value: String(active), delta: "On track" },
    ];
  }, [items]);

  const bars = period === "30D" ? [38, 52, 46, 70, 62, 84, 78, 91, 74, 96] : period === "90D" ? [65, 42, 58, 77, 52, 88, 69, 82, 93, 100] : [35, 58, 44, 66, 55, 79, 62, 86, 73, 95];

  function addItem(event: React.FormEvent) {
    event.preventDefault();
    if (!form.title.trim()) { setToast("Please enter a title."); return; }
    const next: WorkspaceItem = { id: "item-" + Date.now(), title: form.title.trim(), category: form.category || "General", status: form.status || "Active", value: Number(form.value) || 0, description: form.description.trim() || "Created in your live workspace.", createdAt: new Date().toISOString().slice(0, 10) };
    setItems((current) => [next, ...current]);
    setForm({ title: "", category: "General", status: "Active", value: 49, description: "" });
    setModalOpen(false);
    setToast(form.status === "Completed" ? "Record added" : "Created " + next.title);
  }

  function toggleStatus(id: string) {
    setItems((current) => current.map((item) => item.id === id ? { ...item, status: item.status === "Active" ? "Completed" : "Active" } : item));
    setToast("Status updated");
  }

  function removeItem(id: string) {
    setItems((current) => current.filter((item) => item.id !== id));
    setToast("Item removed");
  }

  function addToCart(id: string) {
    setCart((current) => ({ ...current, [id]: (current[id] || 0) + 1 }));
    setCartOpen(true);
    setToast("Added to cart");
  }

  const cartCount = Object.values(cart).reduce((a, b) => a + b, 0);
  const cartTotal = Object.entries(cart).reduce((sum, [id, qty]) => sum + (items.find((i) => i.id === id)?.value || 0) * qty, 0);

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark">${escapeHtml(heading.charAt(0).toUpperCase() || "N")}</span><span>${escapeHtml(heading)}</span></div>
      <div><div className="nav-label">Workspace</div><nav className="nav">
        <button className={view === "overview" ? "active" : ""} onClick={() => setView("overview")}>◈ &nbsp; Overview</button>
        <button className={view === "items" ? "active" : ""} onClick={() => setView("items")}>▦ &nbsp; ${escapeHtml(copy.itemNoun)}</button>
        <button className={view === "insights" ? "active" : ""} onClick={() => setView("insights")}>◔ &nbsp; Insights</button>
        <button className={view === "settings" ? "active" : ""} onClick={() => setView("settings")}>⚙ &nbsp; Settings</button>
      </nav></div>
      <div className="sidebar-foot"><strong>${escapeHtml(heading)}</strong>${escapeHtml(spec.category.replace("-", " "))} · Interactive live build<br/>Changes persist locally in this preview.</div>
    </aside>
    <main className="main">
      <header className="topbar">
        <div className="breadcrumb">${escapeHtml(heading)} / <strong>{view}</strong></div>
        <div className="topbar-actions">
          ${category === "ecommerce" ? `<button className="icon-btn" onClick={() => setCartOpen(true)}>🛒 {cartCount > 0 && <span style={{ color: "var(--primary)", fontWeight: 800, marginLeft: 4 }}>{cartCount}</span>}</button>` : ""}
          <button className="btn primary" onClick={() => setModalOpen(true)}>+ ${escapeHtml(copy.cta)}</button>
        </div>
      </header>
      <section className="hero">
        <div><span className="eyebrow">● ${escapeHtml(copy.eyebrow)}</span><h1>${escapeHtml(heading)}</h1><p>${escapeHtml(copy.heroSubtitle)}</p></div>
        <div className="hero-art" aria-hidden="true" />
      </section>
      {view === "overview" && <>
        <section className="stats">{metrics.map((metric) => <StatCard key={metric.label} {...metric} />)}</section>
        <section className="card">
          <div className="section-head" style={{ marginTop: 0 }}><h2>Performance Snapshot</h2><div className="toolbar">{["7D", "30D", "90D"].map((p) => <button key={p} className={"small-btn " + (period === p ? "active" : "")} onClick={() => setPeriod(p)}>{p}</button>)}</div></div>
          <div className="chart-bars">{bars.map((height, index) => <div key={index} style={{ height: height + "%" }} title={"Period " + (index + 1) + ": " + height} />)}</div>
        </section>
        <div className="section-head"><h2>${escapeHtml(copy.itemNoun)}</h2><button className="small-btn" onClick={() => setView("items")}>View all →</button></div>
        <section className="grid">{items.slice(0, 4).map((item) => <article className="item-card" key={item.id}>
          <span className="badge">{escapeHtml(item.category)}</span><h3 className="item-title">{escapeHtml(item.title)}</h3><p className="item-desc">{escapeHtml(item.description)}</p>
          <div className="item-footer"><span className="price">\${Number(item.value).toLocaleString()}</span>{category === "ecommerce" ? <button className="small-btn active" onClick={() => addToCart(item.id)}>Add to cart</button> : <button className="small-btn" onClick={() => toggleStatus(item.id)}>{item.status}</button>}</div>
        </article>)}</section>
      </>}
      {view === "items" && <>
        <div className="section-head"><h2>${escapeHtml(copy.itemNoun)} ({filtered.length})</h2><div className="toolbar"><input className="search" placeholder="Search items..." value={query} onChange={(e) => setQuery(e.target.value)} /><select className="search" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option value="all">All statuses</option><option value="Active">Active</option><option value="Completed">Completed</option></select></div></div>
        <section className="grid">{filtered.map((item) => <article className="item-card" key={item.id}>
          <span className="badge">{escapeHtml(item.category)}</span><h3 className="item-title">{escapeHtml(item.title)}</h3><p className="item-desc">{escapeHtml(item.description)}</p>
          <div className="item-footer"><span className="price">\${Number(item.value).toLocaleString()}</span><div className="item-actions">{category === "ecommerce" ? <button className="small-btn active" onClick={() => addToCart(item.id)}>Add</button> : <button className="small-btn" onClick={() => toggleStatus(item.id)}>{item.status === "Active" ? "Complete" : "Reopen"}</button>}<button className="small-btn" onClick={() => removeItem(item.id)}>Remove</button></div></div>
        </article>)}{filtered.length === 0 && <div className="card" style={{ color: "var(--muted)" }}>No matching items. Create one to get started.</div>}</section>
      </>}
      {view === "insights" && <>
        <div className="section-head"><h2>${escapeHtml(copy.secondNoun)}</h2><span className="eyebrow">{items.length} records tracked</span></div>
        <section className="card table-wrap"><table><thead><tr><th>Name</th><th>Category</th><th>Status</th><th>Value</th><th>Created</th></tr></thead><tbody>{items.map((item) => <tr key={item.id}><td><strong>{escapeHtml(item.title)}</strong></td><td>{escapeHtml(item.category)}</td><td><span className={"status " + (item.status === "Completed" ? "pending" : "")}>{escapeHtml(item.status)}</span></td><td>\${Number(item.value).toLocaleString()}</td><td>{escapeHtml(item.createdAt)}</td></tr>)}</tbody></table></section>
        <div className="feature-strip">{config.features.map((feature, idx) => <div className="feature-pill" key={idx}><span>0{idx + 1}</span>{escapeHtml(feature)}</div>)}</div>
      </>}
      {view === "settings" && <section className="card"><h2 style={{ marginTop: 0 }}>Project configuration</h2><p style={{ color: "var(--muted)", fontSize: 13 }}>{config.description}</p><div className="feature-strip">{config.features.map((feature, idx) => <div className="feature-pill" key={idx}><span>✓</span>{escapeHtml(feature)}</div>)}</div><p style={{ fontSize: 12, color: "var(--muted)" }}>Storage namespace: <code>{config.storageKey}</code></p></section>}
    </main>
    {modalOpen && <div className="modal-backdrop" onClick={() => setModalOpen(false)}><div className="modal" onClick={(e) => e.stopPropagation()}><h3>${escapeHtml(copy.cta)}</h3><form onSubmit={addItem}><label className="field">Name<input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Enter a name..." required /></label><label className="field">Category<input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} /></label><label className="field">Status<select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}><option>Active</option><option>Completed</option></select></label><label className="field">Value ($)<input type="number" value={form.value} onChange={(e) => setForm({ ...form, value: Number(e.target.value) })} /></label><label className="field">Description<textarea rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label><div className="modal-actions"><button type="button" className="btn" onClick={() => setModalOpen(false)}>Cancel</button><button type="submit" className="btn primary">Save</button></div></form></div></div>}
    {cartOpen && category === "ecommerce" && <div className="cart-drawer"><div className="section-head"><h2>Shopping Cart ({cartCount})</h2><button className="small-btn" onClick={() => setCartOpen(false)}>Close</button></div>{Object.entries(cart).filter(([, qty]) => qty > 0).map(([id, qty]) => { const item = items.find((i) => i.id === id); if (!item) return null; return <div key={id} style={{ padding: "12px 0", borderBottom: "1px solid var(--border)", display: "flex", justifyContent: "space-between" }}><div><strong>{escapeHtml(item.title)}</strong><div className="qty"><button className="small-btn" onClick={() => setCart((c) => ({ ...c, [id]: Math.max(0, (c[id] || 0) - 1) }))}>−</button><span>{qty}</span><button className="small-btn" onClick={() => addToCart(id)}>+</button></div></div><strong>\${(item.value * qty).toLocaleString()}</strong></div>; })}<div style={{ marginTop: 20, display: "flex", justifyContent: "space-between", fontSize: 16 }}><strong>Total</strong><strong>\${cartTotal.toLocaleString()}</strong></div><button className="btn primary" style={{ width: "100%", marginTop: 16 }} onClick={() => { setCart({}); setCartOpen(false); setToast("Order saved locally"); }}>Place Demo Order</button></div>}
    {toast && <div className="toast">{toast}</div>}
  </div>;
}
`;
}

function generateSeedItems(spec: SpecObject) {
  const category = spec.category;
  if (category === "ecommerce") {
    return [
      { id: "prod-1", title: "Studio Wireless Headphones", category: "Audio", status: "Active", value: 249, description: "Immersive sound, all-day comfort, and refined matte finishes.", createdAt: "2026-11-18" },
      { id: "prod-2", title: "Nomad Everyday Backpack", category: "Accessories", status: "Active", value: 139, description: "Weather-resistant organization built for modern workdays.", createdAt: "2026-11-19" },
      { id: "prod-3", title: "Aura Desk Lamp", category: "Home", status: "Active", value: 189, description: "Sculptural task lighting with warm ambient illumination.", createdAt: "2026-11-20" },
      { id: "prod-4", title: "Craft Ceramic Tumbler", category: "Lifestyle", status: "Active", value: 38, description: "Hand-finished stoneware designed for daily rituals.", createdAt: "2026-11-21" },
      { id: "prod-5", title: "Field Notes Journal Set", category: "Stationery", status: "Active", value: 29, description: "Premium notebooks for ideas, planning, and sketches.", createdAt: "2026-11-22" },
      { id: "prod-6", title: "Pulse Mechanical Keyboard", category: "Workspace", status: "Active", value: 179, description: "Tactile typing experience in a compact aluminum frame.", createdAt: "2026-11-23" },
    ];
  }
  if (category === "booking") {
    return [
      { id: "svc-1", title: "Discovery Consultation", category: "30 Minutes", status: "Active", value: 95, description: "A focused session to understand goals and next steps.", createdAt: "2026-11-18" },
      { id: "svc-2", title: "Strategy Deep Dive", category: "60 Minutes", status: "Active", value: 195, description: "Comprehensive roadmap and actionable recommendations.", createdAt: "2026-11-19" },
      { id: "svc-3", title: "Design Review", category: "45 Minutes", status: "Active", value: 145, description: "Detailed critique of product flows and visual polish.", createdAt: "2026-11-20" },
      { id: "svc-4", title: "Priority Support Session", category: "60 Minutes", status: "Active", value: 225, description: "Hands-on troubleshooting with a dedicated specialist.", createdAt: "2026-11-21" },
    ];
  }
  return [
    { id: "item-1", title: "Q4 Product Launch", category: "Strategy", status: "Active", value: 24800, description: "Coordinate positioning, launch assets, and cross-functional readiness.", createdAt: "2026-11-18" },
    { id: "item-2", title: "Customer Onboarding Flow", category: "Experience", status: "Active", value: 12600, description: "Improve activation with guided setup and clearer milestones.", createdAt: "2026-11-19" },
    { id: "item-3", title: "Growth Analytics Pipeline", category: "Analytics", status: "Completed", value: 18400, description: "Unify retention, revenue, and acquisition metrics in one view.", createdAt: "2026-11-20" },
    { id: "item-4", title: "Mobile Performance Audit", category: "Engineering", status: "Active", value: 8900, description: "Optimize load speed and interaction latency on smaller devices.", createdAt: "2026-11-21" },
    { id: "item-5", title: "Partner Portal Refresh", category: "Platform", status: "Completed", value: 15200, description: "Deliver a cleaner self-service hub for partner teams.", createdAt: "2026-11-22" },
    { id: "item-6", title: "Automated Reporting", category: "Operations", status: "Active", value: 11200, description: "Scheduled executive summaries and CSV export workflows.", createdAt: "2026-11-23" },
  ];
}

function generateSqlSchema(spec: SpecObject): string {
  const table = spec.category === "ecommerce" ? "products" : spec.category === "booking" ? "bookings" : "workspace_items";
  return `-- ${spec.summary} — Supabase / PostgreSQL schema
create table if not exists public.${table} (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  category text not null default 'General',
  status text not null default 'Active',
  value numeric(12, 2) not null default 0,
  description text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists ${table}_owner_idx on public.${table}(owner_id);
alter table public.${table} enable row level security;
create policy "${table}_owner_read" on public.${table} for select using (auth.uid() = owner_id);
create policy "${table}_owner_write" on public.${table} for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
`;
}

export function generateProjectFiles(input: {
  name: string;
  description: string;
  stack: SupportedStack;
  attachments?: Array<{ name: string; content: string }>;
  instructions?: string[];
}): Record<string, string> {
  const spec = createSpecification(input);
  const category = spec.category;
  const palette = choosePalette(`${input.description} ${category}`, input.instructions || []);
  const darkPreferred = /dark mode|dark theme/i.test(`${input.description} ${(input.instructions || []).join(" ")}`);
  const slug = humanizeSlug(input.name);
  const css = generateCss(palette, darkPreferred);
  const component = generateReactComponent(spec, category);
  const configContent = `export type WorkspaceItem = {
  id: string;
  title: string;
  category: string;
  status: string;
  value: number;
  description: string;
  createdAt: string;
};

export const config = ${JSON.stringify({
    name: input.name,
    description: input.description,
    category,
    features: spec.coreFeatures,
    storageKey: `nexly:${slug}:items`,
  }, null, 2)};

export const initialItems: WorkspaceItem[] = ${JSON.stringify(generateSeedItems(spec), null, 2)};
`;
  const schema = generateSqlSchema(spec);
  const readme = `# ${input.name}\n\n${input.description}\n\nGenerated by NEXLY.AI.\n\n## Stack\n${input.stack.toUpperCase()}\n\n## Features\n${spec.coreFeatures.map((f) => `- ${f}`).join("\n")}\n\n## Development\n${input.stack === "react" ? "npm install && npm run dev" : input.stack === "next" ? "npm install && npm run dev" : input.stack === "node" ? "node server/index.mjs" : "Open index.html in a browser"}\n\n## Database\nA Supabase/PostgreSQL migration with Row Level Security is included at \`supabase/schema.sql\`.\n\n## Security\nNever commit API keys, OAuth tokens, or service-role credentials. Use server-side environment variables.\n`;

  if (input.stack === "html") {
    const title = escapeHtml(input.name);
    const desc = escapeHtml(input.description);
    const html = `<!doctype html><html lang="en"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${title}</title><link rel="stylesheet" href="styles.css"/></head><body><div class="app-shell"><aside class="sidebar"><div class="brand"><span class="brand-mark">${escapeHtml(input.name.charAt(0).toUpperCase())}</span><span>${title}</span></div><div><div class="nav-label">Navigation</div><nav class="nav"><button class="active" data-tab="overview">◈ Overview</button><button data-tab="items">▦ ${escapeHtml(category === "ecommerce" ? "Products" : "Items")}</button><button data-tab="about">✦ About</button></nav></div><div class="sidebar-foot"><strong>${title}</strong>${desc}</div></aside><main class="main"><header class="topbar"><div class="breadcrumb">${title} / <span id="section-label">overview</span></div><button class="btn primary" id="open-modal">+ Add Item</button></header><section class="hero"><div><span class="eyebrow">● LIVE APPLICATION</span><h1>${title}</h1><p>${desc}</p></div><div class="hero-art"></div></section><section class="stats" id="stats"></section><div class="section-head"><h2>${escapeHtml(category === "ecommerce" ? "Featured Collection" : "Workspace Items")}</h2><input class="search" id="search" placeholder="Search..." /></div><section class="grid" id="items"></section><section class="card" id="about" style="display:none;margin-top:18px"><h2>Project capabilities</h2><div class="feature-strip">${spec.coreFeatures.map((feature) => `<div class="feature-pill">${escapeHtml(feature)}</div>`).join("")}</div></section></main></div><div class="modal-backdrop" id="modal" style="display:none"><div class="modal"><h3>Create item</h3><form id="item-form"><label class="field">Title<input name="title" required/></label><label class="field">Category<input name="category" value="General"/></label><label class="field">Description<textarea name="description" rows="3"></textarea></label><div class="modal-actions"><button type="button" class="btn" id="close-modal">Cancel</button><button class="btn primary">Save</button></div></form></div></div><script src="app.js"></script></body></html>`;
    const js = `const STORAGE_KEY = ${JSON.stringify(`nexly:${slug}:items`)};
const INITIAL_ITEMS = ${JSON.stringify(generateSeedItems(spec), null, 2)};
const CONFIG = ${JSON.stringify({ name: input.name, category, features: spec.coreFeatures }, null, 2)};
let items;
try { const saved = localStorage.getItem(STORAGE_KEY); items = saved ? JSON.parse(saved) : INITIAL_ITEMS; } catch { items = INITIAL_ITEMS; }
let query = "";
let tab = "overview";
const esc = (text) => String(text).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
function render() {
  const stats = document.getElementById("stats");
  stats.innerHTML = [
    ["Total Items", items.length, "+12.4% this month"],
    ["Active", items.filter((i) => i.status === "Active").length, "On track"],
    ["Total Value", "$" + items.reduce((sum, i) => sum + Number(i.value || 0), 0).toLocaleString(), "+8.2% vs prior"],
  ].map(([label, value, delta]) => \`<div class="card"><div class="stat-label">\${label}</div><div class="stat-value">\${value}</div><span class="stat-delta">\${delta}</span></div>\`).join("");
  const visible = items.filter((item) => (item.title + item.description + item.category).toLowerCase().includes(query.toLowerCase()));
  document.getElementById("items").innerHTML = visible.map((item) => \`<article class="item-card"><span class="badge">\${esc(item.category)}</span><h3 class="item-title">\${esc(item.title)}</h3><p class="item-desc">\${esc(item.description)}</p><div class="item-footer"><span class="price">$\${Number(item.value || 0).toLocaleString()}</span><div class="item-actions"><button class="small-btn" data-toggle="\${esc(item.id)}">\${esc(item.status)}</button><button class="small-btn" data-delete="\${esc(item.id)}">Remove</button></div></div></article>\`).join("") || '<div class="card">No matching items.</div>';
  document.querySelectorAll("[data-toggle]").forEach((btn) => btn.onclick = () => { const target = items.find((i) => i.id === btn.dataset.toggle); if (target) { target.status = target.status === "Active" ? "Completed" : "Active"; persist(); } });
  document.querySelectorAll("[data-delete]").forEach((btn) => btn.onclick = () => { items = items.filter((i) => i.id !== btn.dataset.delete); persist(); });
}
function persist() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(items)); } catch {} render(); }
document.getElementById("search").oninput = (event) => { query = event.target.value; render(); };
document.getElementById("open-modal").onclick = () => { document.getElementById("modal").style.display = "grid"; };
document.getElementById("close-modal").onclick = () => { document.getElementById("modal").style.display = "none"; };
document.getElementById("item-form").onsubmit = (event) => { event.preventDefault(); const data = new FormData(event.target); const title = String(data.get("title") || "").trim(); if (!title) return; items.unshift({ id: "item-" + Date.now(), title, category: String(data.get("category") || "General"), description: String(data.get("description") || "Added in the workspace"), status: "Active", value: 49, createdAt: new Date().toISOString().slice(0, 10) }); event.target.reset(); document.getElementById("modal").style.display = "none"; persist(); };
document.querySelectorAll("[data-tab]").forEach((btn) => btn.onclick = () => { tab = btn.dataset.tab || "overview"; document.querySelectorAll("[data-tab]").forEach((b) => b.classList.toggle("active", b === btn)); document.getElementById("section-label").textContent = tab; document.getElementById("about").style.display = tab === "about" ? "block" : "none"; document.getElementById("stats").style.display = tab === "items" ? "none" : "grid"; });
render();`;
    return {
      "index.html": html,
      "styles.css": css,
      "app.js": js,
      "package.json": JSON.stringify({ name: slug, private: true, version: "1.0.0", scripts: { dev: "npx serve ." } }, null, 2),
      "README.md": readme,
      "supabase/schema.sql": schema,
    };
  }

  if (input.stack === "next") {
    return {
      "package.json": JSON.stringify({ name: slug, private: true, version: "1.0.0", scripts: { dev: "next dev", build: "next build", start: "next start" }, dependencies: { next: "^16.0.0", react: "^19.0.0", "react-dom": "^19.0.0" }, devDependencies: { typescript: "^5.8.0", "@types/react": "^19.0.0", "@types/node": "^22.0.0" } }, null, 2),
      "tsconfig.json": JSON.stringify({ compilerOptions: { target: "ES2022", lib: ["dom", "esnext"], jsx: "preserve", module: "esnext", moduleResolution: "bundler", strict: true, esModuleInterop: true, allowJs: true, skipLibCheck: true }, include: ["app/**/*", "lib/**/*"] }, null, 2),
      "app/page.tsx": `"use client";\nimport { Workspace } from "./workspace";\nexport default function Page() { return <Workspace />; }\n`,
      "app/workspace.tsx": component.replace('from "./data"', 'from "../lib/data"').replace("export default function App()", "export function Workspace()") + "\nexport default Workspace;\n",
      "app/globals.css": css,
      "app/layout.tsx": `import type { Metadata } from "next";\nimport "./globals.css";\nexport const metadata: Metadata = { title: ${JSON.stringify(input.name)}, description: ${JSON.stringify(input.description)} };\nexport default function RootLayout({ children }: { children: React.ReactNode }) { return <html lang="en"><body>{children}</body></html>; }\n`,
      "lib/data.ts": configContent,
      "app/api/items/route.ts": `import { NextResponse } from "next/server";\nconst items = ${JSON.stringify(generateSeedItems(spec), null, 2)};\nexport async function GET() { return NextResponse.json({ items }); }\nexport async function POST(request: Request) { const body = await request.json(); const created = { id: "item-" + Date.now(), title: String(body.title || "Untitled"), category: String(body.category || "General"), status: "Active", value: Number(body.value || 0), description: String(body.description || ""), createdAt: new Date().toISOString().slice(0, 10) }; items.unshift(created); return NextResponse.json({ item: created }, { status: 201 }); }\n`,
      "supabase/schema.sql": schema,
      "README.md": readme,
    };
  }

  if (input.stack === "node") {
    return {
      "package.json": JSON.stringify({ name: slug, private: true, version: "1.0.0", type: "module", scripts: { dev: "node server/index.mjs", start: "node server/index.mjs" } }, null, 2),
      "server/index.mjs": `import http from "node:http";\nimport fs from "node:fs";\nimport path from "node:path";\nimport { fileURLToPath } from "node:url";\nconst __dirname = path.dirname(fileURLToPath(import.meta.url));\nconst items = ${JSON.stringify(generateSeedItems(spec), null, 2)};\nconst server = http.createServer((req, res) => {\n  res.setHeader("Content-Type", "application/json");\n  if (req.url === "/api/health") { res.end(JSON.stringify({ ok: true, project: ${JSON.stringify(input.name)} })); return; }\n  if (req.url === "/api/items" && req.method === "GET") { res.end(JSON.stringify({ items })); return; }\n  if (req.url === "/api/items" && req.method === "POST") { let body = ""; req.on("data", (chunk) => body += chunk); req.on("end", () => { try { const parsed = JSON.parse(body); const item = { id: "item-" + Date.now(), title: String(parsed.title || "Untitled"), category: String(parsed.category || "General"), status: "Active", value: Number(parsed.value || 0), description: String(parsed.description || ""), createdAt: new Date().toISOString().slice(0, 10) }; items.unshift(item); res.statusCode = 201; res.end(JSON.stringify({ item })); } catch { res.statusCode = 400; res.end(JSON.stringify({ error: "Invalid JSON" })); } }); return; }\n  const filePath = path.join(__dirname, "../public/index.html");\n  if (req.url === "/" && fs.existsSync(filePath)) { res.setHeader("Content-Type", "text/html"); fs.createReadStream(filePath).pipe(res); return; }\n  res.statusCode = 404; res.end(JSON.stringify({ error: "Not found" }));\n});\nconst PORT = Number(process.env.PORT || 3001);\nserver.listen(PORT, () => console.log(${JSON.stringify(input.name)} + " listening on port " + PORT));\n`,
      "public/index.html": `<!doctype html><html lang="en"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${escapeHtml(input.name)}</title><style>${css}</style></head><body><div class="app-shell"><aside class="sidebar"><div class="brand"><span class="brand-mark">${escapeHtml(input.name.charAt(0).toUpperCase())}</span><span>${escapeHtml(input.name)}</span></div><nav class="nav"><button class="active">◈ API Explorer</button></nav><div class="sidebar-foot"><strong>Node.js API</strong>Endpoints: /api/health, /api/items</div></aside><main class="main"><section class="hero"><div><span class="eyebrow">● NODE.JS SERVICE</span><h1>${escapeHtml(input.name)}</h1><p>${escapeHtml(input.description)}</p></div><div class="hero-art"></div></section><section class="stats"><div class="card"><div class="stat-label">Runtime</div><div class="stat-value">Node 20</div><span class="stat-delta">Zero external runtime deps</span></div><div class="card"><div class="stat-label">Endpoints</div><div class="stat-value">3</div><span class="stat-delta">GET / POST</span></div><div class="card"><div class="stat-label">Database Migration</div><div class="stat-value">Ready</div><span class="stat-delta">supabase/schema.sql</span></div></section><div class="section-head"><h2>Project Endpoints</h2></div><section class="grid"><article class="item-card"><span class="badge">GET</span><h3 class="item-title">/api/health</h3><p class="item-desc">Returns service readiness and project identity.</p></article><article class="item-card"><span class="badge">GET</span><h3 class="item-title">/api/items</h3><p class="item-desc">Returns structured workspace records.</p></article><article class="item-card"><span class="badge">POST</span><h3 class="item-title">/api/items</h3><p class="item-desc">Creates a validated workspace record.</p></article></section><div class="feature-strip">${spec.coreFeatures.map((feature) => `<div class="feature-pill">${escapeHtml(feature)}</div>`).join("")}</div></main></body></html>`,
      "supabase/schema.sql": schema,
      "README.md": readme,
    };
  }

  return {
    "package.json": JSON.stringify({ name: slug, private: true, version: "1.0.0", type: "module", scripts: { dev: "vite --host 0.0.0.0", build: "vite build", preview: "vite preview" }, dependencies: { react: "^19.0.0", "react-dom": "^19.0.0" }, devDependencies: { vite: "^7.0.0", typescript: "^5.8.0", "@vitejs/plugin-react": "^5.0.0" } }, null, 2),
    "index.html": `<!doctype html><html lang="en"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1.0"/><title>${escapeHtml(input.name)}</title></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>`,
    "vite.config.ts": `import { defineConfig } from "vite";\nimport react from "@vitejs/plugin-react";\nexport default defineConfig({ plugins: [react()] });\n`,
    "tsconfig.json": JSON.stringify({ compilerOptions: { target: "ES2022", lib: ["ES2022", "DOM", "DOM.Iterable"], module: "ESNext", moduleResolution: "Bundler", jsx: "react-jsx", strict: true, skipLibCheck: true, noEmit: true }, include: ["src"] }, null, 2),
    "src/main.tsx": `import React from "react";\nimport { createRoot } from "react-dom/client";\nimport App from "./App";\nimport "./styles.css";\ncreateRoot(document.getElementById("root")!).render(<React.StrictMode><App /></React.StrictMode>);\n`,
    "src/App.tsx": component,
    "src/data.ts": configContent,
    "src/styles.css": css,
    "supabase/schema.sql": schema,
    "README.md": readme,
  };
}

export function patchProjectFiles(existing: Record<string, string>, prompt: string, diagnostics: Array<{ file?: string; message: string }> = []): { files: Record<string, string>; summary: string; changedPaths: string[] } {
  const files = { ...existing };
  const changedPaths: string[] = [];
  const changes: string[] = [];
  const lower = prompt.toLowerCase();

  // Build-error repair: regenerate only corrupted scaffold-owned entry files while preserving unrelated user files.
  if (diagnostics.length > 0) {
    const repairableSources = ["src/App.tsx", "src/data.ts", "src/main.tsx", "app/page.tsx", "app/workspace.tsx", "lib/data.ts"];
    const affected = diagnostics.map((d) => {
      if (!d.file) return null;
      const normalized = d.file
        .replace(/\\/g, "/")
        .replace(/^.*(?:\.nexly-workspaces\/[^/]+\/|nexly-build-[^/]+\/)/, "")
        .replace(/^(\.\.?\/)+/, "")
        .replace(/^\//, "");
      return repairableSources.includes(normalized) ? normalized : null;
    }).filter((file): file is string => Boolean(file));
    if (affected.length) {
      try {
        const dataText = files["src/data.ts"] || files["lib/data.ts"] || "";
        const configMatch = dataText.match(/"description":\s*"([^"]{10,300})"/);
        const nameMatch = dataText.match(/"name":\s*"([^"]{2,100})"/);
        const pkgMatch = JSON.parse(files["package.json"] || "{}") as { name?: string };
        const repairedName = nameMatch?.[1] || pkgMatch.name || "Recovered App";
        const repairedDescription = configMatch?.[1] || "A complete working web application generated by NEXLY.";
        const stack: SupportedStack = files["app/page.tsx"] ? "next" : "react";
        const template = generateProjectFiles({ name: repairedName, description: repairedDescription, stack });
        for (const target of [...new Set(affected)]) {
          if (template[target]) {
            files[target] = template[target];
            changedPaths.push(target);
            changes.push(`Diagnosed build failure in ${target} and restored compiled scaffold source from project metadata`);
          }
        }
      } catch {
        changes.push("Could not reconstruct scaffold metadata for automatic repair; manual code inspection is required.");
      }
    } else {
      changes.push(`Build diagnostics inspected (${diagnostics.map((d) => d.message).join("; ").slice(0, 220)}); no scaffold-owned file can be safely auto-replaced. Edit the reported file manually.`);
    }
  }

  const cssPath = Object.keys(files).find((p) => p.endsWith(".css"));
  if (cssPath) {
    let css = files[cssPath];
    let didCss = false;
    const colorMap: Array<[RegExp, string, string]> = [
      [/blue|ocean|cobalt/i, "#2563EB", "#38BDF8"],
      [/green|emerald|mint/i, "#059669", "#34D399"],
      [/orange|coral|red|warm/i, "#E15A4A", "#F59E0B"],
      [/purple|violet|indigo/i, "#6254F5", "#A78BFA"],
      [/ pink /i, "#DB2777", "#F472B6"],
    ];
    for (const [pattern, primary, secondary] of colorMap) {
      if (pattern.test(lower)) {
        css = css.replace(/--primary:\s*[^;]+;/, `--primary: ${primary};`).replace(/--secondary:\s*[^;]+;/, `--secondary: ${secondary};`);
        didCss = true;
        changes.push(`Updated accent palette in ${cssPath}`);
        break;
      }
    }
    if (/dark\s*(mode|theme)/.test(lower) && !/light\s*(mode|theme)/.test(lower)) {
      css = css.replace(/--bg:\s*[^;]+;/, "--bg: #0E1017;").replace(/--surface:\s*[^;]+;/, "--surface: #171A24;").replace(/--text:\s*[^;]+;/, "--text: #F4F5F9;").replace(/--muted:\s*[^;]+;/, "--muted: #A1A5B5;").replace(/--border:\s*[^;]+;/, "--border: #2A2E3D;");
      didCss = true;
      changes.push(`Applied dark theme tokens in ${cssPath}`);
    } else if (/light\s*(mode|theme)/.test(lower)) {
      css = css.replace(/--bg:\s*[^;]+;/, "--bg: #F9FAFC;").replace(/--surface:\s*[^;]+;/, "--surface: #FFFFFF;").replace(/--text:\s*[^;]+;/, "--text: #171821;").replace(/--muted:\s*[^;]+;/, "--muted: #697084;").replace(/--border:\s*[^;]+;/, "--border: #E6E8F0;");
      didCss = true;
      changes.push(`Applied light theme tokens in ${cssPath}`);
    }
    if (didCss) { files[cssPath] = css; changedPaths.push(cssPath); }
  }

  const dataPath = ["src/data.ts", "lib/data.ts"].find((p) => files[p]);
  const appPath = ["src/App.tsx", "app/workspace.tsx", "index.html"].find((p) => files[p]);

  // Title / heading updates
  const titleMatch = prompt.match(/(?:rename|change (?:the )?(?:title|heading|name)|set (?:the )?title)\s+(?:to\s+)?["']?([^"'\n.!?]{2,48})/i);
  if (titleMatch && appPath) {
    const nextTitle = titleMatch[1].trim();
    if (appPath.endsWith(".html")) {
      files[appPath] = files[appPath].replace(/<h1>[\s\S]*?<\/h1>/, `<h1>${nextTitle.replace(/</g, "&lt;")}</h1>`).replace(/<title>[\s\S]*?<\/title>/, `<title>${nextTitle.replace(/</g, "&lt;")}</title>`);
    } else {
      files[appPath] = files[appPath].replace(/const heading = .*?;/, `const heading = ${JSON.stringify(nextTitle)};`);
    }
    changedPaths.push(appPath);
    changes.push(`Updated heading in ${appPath}`);
  }

  // Structured feature / section additions
  const featureMatch = prompt.match(/(?:add|include|create)\s+(?:a|an|new)?\s*([^"'\n.!?]{3,54}?)\s+(?:section|page|feature|panel|module|widget|tool)(?:\s+(?:called|named|for)\s+([^"'\n.!?]{3,40}))?/i);
  if (featureMatch && dataPath) {
    const featureName = (featureMatch[2] || featureMatch[1]).trim();
    let data = files[dataPath];
    const arrayMatch = data.match(/"features":\s*\[([\s\S]*?)\]/);
    if (arrayMatch && !arrayMatch[1].toLowerCase().includes(featureName.toLowerCase())) {
      const trimmed = arrayMatch[1].trim();
      const prefix = trimmed ? `${trimmed}, ` : "";
      data = data.replace(/"features":\s*\[[\s\S]*?\]/, `"features": [${prefix}${JSON.stringify(featureName)}]`);
      files[dataPath] = data;
      changedPaths.push(dataPath);
      changes.push(`Added feature "${featureName}" to ${dataPath} configuration and visible insights view`);
    }
  }

  // Explicit create file instruction
  const createMatch = prompt.match(/(?:create|add)\s+(?:file\s+)?[`"]?([a-zA-Z0-9._/-]+\.(?:tsx?|jsx?|css|json|md|html|sql))[`"]?/i);
  if (createMatch && createMatch[1]) {
    const targetPath = createMatch[1].replace(/^\/+/, "");
    if (targetPath.startsWith("src/") || targetPath.startsWith("app/") || targetPath.startsWith("lib/") || targetPath.startsWith("public/") || targetPath.startsWith("supabase/")) {
      if (!files[targetPath]) {
        const content = targetPath.endsWith(".md") ? `# ${targetPath}\n\n${prompt}\n`
          : targetPath.endsWith(".json") ? `{\n  "name": ${JSON.stringify(targetPath)},\n  "description": ${JSON.stringify(prompt)}\n}\n`
          : targetPath.endsWith(".css") ? `/* Added via NEXLY instruction */\n`
          : targetPath.endsWith(".sql") ? `-- Added via NEXLY instruction\nselect 1;\n`
          : `// ${targetPath}\n// Requested: ${prompt.replace(/\*\//g, "")}\nexport const note = ${JSON.stringify(prompt)};\n`;
        files[targetPath] = content;
        changedPaths.push(targetPath);
        changes.push(`Created ${targetPath}`);
      }
    }
  }

  if (changedPaths.length === 0) {
    changes.push("Inspected existing files and preserved architecture; no targeted automated patch matched this request. Configure an external AI provider in Settings for open-ended code edits.");
  }
  return { files, summary: changes.join(" "), changedPaths };
}
