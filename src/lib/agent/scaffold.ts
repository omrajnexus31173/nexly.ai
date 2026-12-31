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

export const GENERIC_CATEGORY_CAPABILITIES: Record<string, string[]> = {
  dashboard: ["Operations records (sample data)", "Searchable records & status filters", "Create, complete/reopen and remove records", "Record-value chart from the sample records"],
  ecommerce: ["Product catalog (sample data)", "Search & category text filtering", "Local shopping cart (session only)", "Demo checkout — no payment, no order storage"],
  website: ["Hero & story (sample copy)", "Feature highlights", "Items showcase (sample data)", "Session-only preview data"],
  booking: ["Service catalog (sample data)", "Create booking-style records", "Status tracking", "Session-only preview data"],
  "ai-app": ["Prompt-style records (sample data)", "Create & organize items", "Search & status controls", "Session-only preview data"],
  api: ["Endpoint-style records (sample data)", "Create & organize items", "Search & status controls", "Session-only preview data"],
  "web-app": ["Interactive workspace (sample data)", "Create, edit, complete and remove items", "Search, filter & status controls", "Session-only preview data"],
};

export const KIND_CAPABILITIES: Record<Exclude<AppKind, "dashboard">, string[]> = {
  calculator: ["Working calculator that runs entirely in the browser", "Keyboard input support"],
  "landing-page": ["Hero, features and pricing sections (sample copy)"],
  website: ["Multi-section business website built from your description", "Hero, about, services and contact sections (sample content)", "Mobile-friendly navigation that stays reachable on small screens", "Contact form is a demo — submissions stay in this browser session"],
  portfolio: ["Portfolio showcase with sample projects", "About and skills sections (sample content)"],
  todo: ["Add, complete and remove tasks", "Tasks saved in this browser (preview session only)"],
  crud: ["Record table with sample records", "Add, edit, complete/reopen and delete records", "Search and status filter", "Session-only data — no database is connected"],
  form: ["Form with validation and a demo submission list", "Submissions stay in this browser only — nothing is sent to a server"],
};

function deriveFeatures(description: string, category: string, instructions: string[]): string[] {
  // Feature claims must only promise what the generator actually builds.
  void description;
  void instructions;
  return [...(GENERIC_CATEGORY_CAPABILITIES[category] || GENERIC_CATEGORY_CAPABILITIES["web-app"])];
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
    integrations: input.stack === "next" || input.stack === "node" ? ["PostgreSQL / Supabase schema", "REST API route", "GitHub sync", "Vercel deployment"] : ["Preview-session state (no database connected)", "GitHub sync", "Vercel deployment"],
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
      data: "Preview-session state; a PostgreSQL schema file is included for optional Supabase deployment (NEXLY does not apply it automatically)",
      preview: "Isolated esbuild compilation served in sandboxed iframe",
    },
    requirementsCoverage: [...spec.coreFeatures],
    dataRequirements: spec.dataModel,
    integrations: spec.integrations,
    risks: ["External AI API usage requires valid credentials and budget authorization", "Vercel production deployment requires connected GitHub repository and Vercel token", "Browser preview runs in an isolated sandbox without server-side secrets"],
    steps: [
      { phase: "01", title: "Scaffold project", details: `Initialize ${spec.stack.toUpperCase()} source files, dependencies, configuration, and README.`, files: ["package.json", spec.stack === "html" ? "index.html" : spec.stack === "next" ? "app/page.tsx" : "src/App.tsx"] },
      { phase: "02", title: "Implement domain experience", details: `Build ${spec.category.replace("-", " ")} interface with ${spec.coreFeatures.slice(0, 3).join(", ")}.`, files: spec.stack === "html" ? ["styles.css", "app.js"] : ["src/components/Workspace.tsx", "src/styles.css"] },
      { phase: "03", title: "Data & persistence layer", details: "Wire interactive state (preview-session data) and include a database schema file for optional Supabase deployment.", files: ["supabase/schema.sql", "README.md"] },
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
.sample-note { color: var(--muted); font-size: 12.5px; margin: 10px 2px 0; }
.chart-bars { height: 132px; display: flex; align-items: end; gap: 9px; padding: 12px 4px 0; }
.chart-bars div { flex: 1; background: linear-gradient(180deg, var(--secondary), var(--primary)); border-radius: 8px 8px 3px 3px; min-height: 12px; transition: height .3s; }
.cart-drawer { position: fixed; top: 0; right: 0; bottom: 0; width: min(360px, 90vw); background: var(--surface); border-left: 1px solid var(--border); padding: 22px; z-index: 45; box-shadow: -12px 0 38px rgba(0,0,0,.12); }
.qty { display: flex; align-items: center; gap: 8px; }
@media (max-width: 840px) {
  .app-shell { grid-template-columns: 1fr; }
  .sidebar { padding: 12px 16px; gap: 10px; border-right: 0; border-bottom: 1px solid var(--border); }
  .nav { flex-direction: row; overflow-x: auto; padding-bottom: 4px; }
  .nav button { white-space: nowrap; flex: none; }
  .nav-label { display: none; }
  .sidebar-foot { display: none; }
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
      { label: "Total Items", value: String(items.length), delta: "Sample data" },
      { label: "Tracked Value", value: "$" + total.toLocaleString(), delta: "Sample data" },
      { label: "Active Now", value: String(active), delta: "Sample data" },
    ];
  }, [items]);

  const maxItemValue = Math.max(1, ...items.map((i) => Number(i.value) || 0));
  const bars = items.slice(0, 10).map((i) => Math.max(6, Math.round(((Number(i.value) || 0) / maxItemValue) * 100)));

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

  const category = config.category;

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark">${escapeHtml(heading.charAt(0).toUpperCase() || "N")}</span><span>${escapeHtml(heading)}</span></div>
      <div><div className="nav-label">Workspace</div><nav className="nav">
        <button className={view === "overview" ? "active" : ""} onClick={() => setView("overview")}>◈ &nbsp; Overview</button>
        <button className={view === "items" ? "active" : ""} onClick={() => setView("items")}>▦ &nbsp; ${escapeHtml(copy.itemNoun)}</button>
        <button className={view === "insights" ? "active" : ""} onClick={() => setView("insights")}>◔ &nbsp; Insights</button>
        <button className={view === "settings" ? "active" : ""} onClick={() => setView("settings")}>⚙ &nbsp; Settings</button>
      </nav></div>
      <div className="sidebar-foot"><strong>${escapeHtml(heading)}</strong>${escapeHtml(spec.category.replace("-", " "))} · Interactive live build<br/>Preview data is session-only and resets on reload.</div>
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
      <p className="sample-note">Sample data — records you add here live only in this preview session and reset on reload.</p>
      {view === "overview" && <>
        <section className="stats">{metrics.map((metric) => <StatCard key={metric.label} {...metric} />)}</section>
        <section className="card">
          <div className="section-head" style={{ marginTop: 0 }}><h2>Record Values</h2><span className="eyebrow">From sample records</span></div>
          <div className="chart-bars">{bars.map((height, index) => <div key={index} style={{ height: height + "%" }} title={"Period " + (index + 1) + ": " + height} />)}</div>
        </section>
        <div className="section-head"><h2>${escapeHtml(copy.itemNoun)}</h2><button className="small-btn" onClick={() => setView("items")}>View all →</button></div>
        <section className="grid">{items.slice(0, 4).map((item) => <article className="item-card" key={item.id}>
          <span className="badge">{item.category}</span><h3 className="item-title">{item.title}</h3><p className="item-desc">{item.description}</p>
          <div className="item-footer"><span className="price">\${Number(item.value).toLocaleString()}</span>{category === "ecommerce" ? <button className="small-btn active" onClick={() => addToCart(item.id)}>Add to cart</button> : <button className="small-btn" onClick={() => toggleStatus(item.id)}>{item.status}</button>}</div>
        </article>)}</section>
      </>}
      {view === "items" && <>
        <div className="section-head"><h2>${escapeHtml(copy.itemNoun)} ({filtered.length})</h2><div className="toolbar"><input className="search" placeholder="Search items..." value={query} onChange={(e) => setQuery(e.target.value)} /><select className="search" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option value="all">All statuses</option><option value="Active">Active</option><option value="Completed">Completed</option></select></div></div>
        <section className="grid">{filtered.map((item) => <article className="item-card" key={item.id}>
          <span className="badge">{item.category}</span><h3 className="item-title">{item.title}</h3><p className="item-desc">{item.description}</p>
          <div className="item-footer"><span className="price">\${Number(item.value).toLocaleString()}</span><div className="item-actions">{category === "ecommerce" ? <button className="small-btn active" onClick={() => addToCart(item.id)}>Add</button> : <button className="small-btn" onClick={() => toggleStatus(item.id)}>{item.status === "Active" ? "Complete" : "Reopen"}</button>}<button className="small-btn" onClick={() => removeItem(item.id)}>Remove</button></div></div>
        </article>)}{filtered.length === 0 && <div className="card" style={{ color: "var(--muted)" }}>No matching items. Create one to get started.</div>}</section>
      </>}
      {view === "insights" && <>
        <div className="section-head"><h2>${escapeHtml(copy.secondNoun)}</h2><span className="eyebrow">{items.length} records tracked</span></div>
        <section className="card table-wrap"><table><thead><tr><th>Name</th><th>Category</th><th>Status</th><th>Value</th><th>Created</th></tr></thead><tbody>{items.map((item) => <tr key={item.id}><td><strong>{item.title}</strong></td><td>{item.category}</td><td><span className={"status " + (item.status === "Completed" ? "pending" : "")}>{item.status}</span></td><td>\${Number(item.value).toLocaleString()}</td><td>{item.createdAt}</td></tr>)}</tbody></table></section>
        <div className="feature-strip">{config.features.map((feature, idx) => <div className="feature-pill" key={idx}><span>0{idx + 1}</span>{feature}</div>)}</div>
      </>}
      {view === "settings" && <section className="card"><h2 style={{ marginTop: 0 }}>Project configuration</h2><p style={{ color: "var(--muted)", fontSize: 13 }}>{config.description}</p><div className="feature-strip">{config.features.map((feature, idx) => <div className="feature-pill" key={idx}><span>✓</span>{feature}</div>)}</div><p style={{ fontSize: 12, color: "var(--muted)" }}>Storage namespace: <code>{config.storageKey}</code></p></section>}
    </main>
    {modalOpen && <div className="modal-backdrop" onClick={() => setModalOpen(false)}><div className="modal" onClick={(e) => e.stopPropagation()}><h3>${escapeHtml(copy.cta)}</h3><form onSubmit={addItem}><label className="field">Name<input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Enter a name..." required /></label><label className="field">Category<input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} /></label><label className="field">Status<select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}><option>Active</option><option>Completed</option></select></label><label className="field">Value ($)<input type="number" value={form.value} onChange={(e) => setForm({ ...form, value: Number(e.target.value) })} /></label><label className="field">Description<textarea rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label><div className="modal-actions"><button type="button" className="btn" onClick={() => setModalOpen(false)}>Cancel</button><button type="submit" className="btn primary">Save</button></div></form></div></div>}
    {cartOpen && category === "ecommerce" && <div className="cart-drawer"><div className="section-head"><h2>Shopping Cart ({cartCount})</h2><button className="small-btn" onClick={() => setCartOpen(false)}>Close</button></div>{Object.entries(cart).filter(([, qty]) => qty > 0).map(([id, qty]) => { const item = items.find((i) => i.id === id); if (!item) return null; return <div key={id} style={{ padding: "12px 0", borderBottom: "1px solid var(--border)", display: "flex", justifyContent: "space-between" }}><div><strong>{item.title}</strong><div className="qty"><button className="small-btn" onClick={() => setCart((c) => ({ ...c, [id]: Math.max(0, (c[id] || 0) - 1) }))}>−</button><span>{qty}</span><button className="small-btn" onClick={() => addToCart(id)}>+</button></div></div><strong>\${(item.value * qty).toLocaleString()}</strong></div>; })}<div style={{ marginTop: 20, display: "flex", justifyContent: "space-between", fontSize: 16 }}><strong>Total</strong><strong>\${cartTotal.toLocaleString()}</strong></div><button className="btn primary" style={{ width: "100%", marginTop: 16 }} onClick={() => { setCart({}); setCartOpen(false); setToast("Order saved locally"); }}>Place Demo Order</button></div>}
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

// ---------------------------------------------------------------------------
// Dedicated application generators (built-in, deterministic).
//
// The generic workspace scaffold above is a dashboard/record manager. When a
// user asks to create a specific kind of app ("create a calculator website"),
// patchProjectFiles/generateProjectFiles route here instead so the result is
// an app that actually matches the request. These generators are honest
// built-in templates for common app types — they are NOT unrestricted AI
// generation, and the agent says so when a request matches none of them.
// All scaffold-time interpolation uses escapeHtml()/JSON.stringify(); the
// generated code never references scaffold-only helpers at runtime.
// ---------------------------------------------------------------------------

export type AppKind = "calculator" | "landing-page" | "portfolio" | "todo" | "dashboard" | "crud" | "form" | "website";

export const APP_KIND_LABELS: Record<Exclude<AppKind, "dashboard">, string> = {
  calculator: "Calculator",
  "landing-page": "Landing page",
  website: "Website",
  portfolio: "Portfolio",
  todo: "To-do list",
  crud: "CRUD records",
  form: "Form",
};

export function detectAppKind(text: string): AppKind | null {
  const lower = text.toLowerCase();
  if (/\bcalculator\b|\bcalc app\b|arithmetic/i.test(lower)) return "calculator";
  if (/portfolio/i.test(lower)) return "portfolio";
  if (/landing page|marketing (page|site|website)|product landing|waitlist/i.test(lower)) return "landing-page";
  if (/\btodo\b|to-do|task (list|manager|tracker|app)|checklist app|things to do/i.test(lower)) return "todo";
  if (/\bcrud\b|expense tracker|budget tracker|inventory (manager|tracker|app|system)|record (manager|tracker)|manage (customers|products|inventory|employees|students|records|orders)\b/i.test(lower)) return "crud";
  if (/dashboard|admin panel|analytics (dashboard|panel)/i.test(lower)) return "dashboard";
  if (/\bwebsite\b|\bweb site\b|\bhomepage\b|\bsite for\b|(business|company|official) (site|website|web page)/i.test(lower)) return "website";
  if (/\bform\b|survey|questionnaire|registration page|sign-?up form|contact form|feedback form|application form/i.test(lower)) return "form";
  return null;
}

export function detectCreationRequest(prompt: string): Exclude<AppKind, "dashboard"> | null {
  const kind = detectAppKind(prompt);
  if (!kind || kind === "dashboard") return null;
  const lower = prompt.toLowerCase().trim();
  // "add a calculator feature/widget" is an edit request, not app creation.
  if (/\b(add|attach|insert|include)\b[^.]{0,40}\b(feature|widget|section|panel|module)\b/.test(lower)) return null;
  if (/\b(create|build|make|generate|design|develop|convert|replace)\b/.test(lower)) return kind;
  // Edit requests ("update my calculator app") must never trigger replacement.
  if (/\b(update|fix|change|modify|edit|improve|restyle|redesign|refresh|tweak|adjust|remove|delete)\b/.test(lower)) return null;
  if (/^(a|an|the)?\s*(simple\s+|new\s+)?(calculator|landing|portfolio|todo|to-do|crud|form|website)\b/.test(lower)) return kind;
  if (/\b(website|web app|webapp|site|app|page|tool)\b/.test(lower)) return kind;
  return null;
}

export function resolveTemplateSource(input: { description: string; stack: SupportedStack; instructions?: string[] }): { source: string; tier: "template-starter"; kind: Exclude<AppKind, "dashboard"> | null } {
  const kind = input.stack === "node" ? null : detectAppKind(`${input.description} ${(input.instructions || []).join(" ")}`);
  if (kind && kind !== "dashboard") return { source: `template:${kind}`, tier: "template-starter", kind };
  return { source: "template:generic", tier: "template-starter", kind: null };
}

const KIND_BASE_CSS = `* { box-sizing: border-box; }
body { margin: 0; font-family: Inter, system-ui, -apple-system, "Segoe UI", sans-serif; background: #f6f7fb; color: #171821; }
button, input, textarea, select { font-family: inherit; }
a { color: inherit; }
`;

const CALCULATOR_CSS = KIND_BASE_CSS + `
.calc-shell { min-height: 100vh; display: grid; place-items: center; padding: 24px 16px; background: radial-gradient(1100px 560px at 15% -10%, #33477d 0%, rgba(51,71,125,0) 55%), #0d1117; }
.calc-card { width: min(384px, 100%); background: #171c26; border: 1px solid #263043; border-radius: 20px; padding: 20px; color: #eef2f8; box-shadow: 0 24px 60px rgba(0,0,0,.45); }
.calc-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
.calc-brand { display: flex; gap: 10px; align-items: center; }
.calc-mark { width: 36px; height: 36px; border-radius: 10px; background: #2f7d4f; color: #fff; display: grid; place-items: center; font-weight: 800; font-size: 17px; }
.calc-brand strong { display: block; font-size: 15px; line-height: 1.1; }
.calc-brand small { color: #8fa3b8; font-size: 12px; }
.calc-badge { font-size: 11px; color: #9fd8b4; border: 1px solid #274a36; background: #14241b; padding: 4px 8px; border-radius: 999px; }
.calc-expression { min-height: 20px; text-align: right; color: #8fa3b8; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.calc-display { display: block; text-align: right; font-size: 44px; font-weight: 650; min-height: 58px; padding: 6px 2px 14px; overflow-wrap: anywhere; }
.calc-keys { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
.calc-key { height: 58px; border: 0; border-radius: 14px; background: #232c3b; color: #eef2f8; font-size: 20px; font-weight: 600; cursor: pointer; transition: transform .05s ease, background .15s ease; }
.calc-key:hover { background: #2c384e; }
.calc-key:active { transform: scale(.96); }
.calc-op { color: #9fd8b4; }
.calc-clear { color: #ff9d94; }
.calc-eq { background: #2f7d4f; color: #fff; }
.calc-eq:hover { background: #37915c; }
.calc-hint { color: #71839a; font-size: 12px; margin: 14px 2px 0; }
.calc-history { margin-top: 16px; border-top: 1px solid #263043; padding-top: 12px; }
.calc-history h2 { font-size: 13px; margin: 0 0 8px; color: #aebdd0; }
.calc-history ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
.calc-history li { display: flex; justify-content: space-between; gap: 12px; font-size: 14px; color: #c6d2e0; }
.calc-history li strong { color: #fff; }
.calc-clear-history { margin-top: 10px; background: none; border: 0; color: #8fa3b8; font-size: 12px; cursor: pointer; padding: 0; }
.calc-clear-history:hover { color: #fff; }
`;

const LANDING_CSS = KIND_BASE_CSS + `
.land-shell { --accent: #2563eb; --ink: #101828; --muted: #55607a; max-width: 1120px; margin: 0 auto; padding: 0 20px 40px; }
.land-nav { display: flex; align-items: center; gap: 22px; padding: 18px 0; }
.land-brand { display: flex; align-items: center; gap: 9px; font-weight: 800; font-size: 17px; text-decoration: none; margin-right: auto; }
.land-mark { width: 30px; height: 30px; border-radius: 8px; background: var(--accent); color: #fff; display: grid; place-items: center; font-size: 15px; }
.land-nav nav { display: flex; gap: 18px; }
.land-nav nav a { text-decoration: none; color: var(--muted); font-size: 14px; font-weight: 600; }
.land-nav nav a:hover { color: var(--ink); }
.land-btn { display: inline-block; text-decoration: none; border: 1px solid #d5dbe8; background: #fff; color: var(--ink); padding: 9px 16px; border-radius: 10px; font-size: 14px; font-weight: 650; cursor: pointer; }
.land-btn-primary { background: var(--accent); border-color: var(--accent); color: #fff; }
.land-hero { text-align: center; padding: 64px 12px 48px; }
.land-eyebrow { color: var(--accent); font-weight: 700; font-size: 13px; letter-spacing: .04em; }
.land-hero h1 { font-size: clamp(32px, 5vw, 52px); line-height: 1.08; margin: 14px auto 16px; max-width: 820px; letter-spacing: -0.02em; }
.land-sub { color: var(--muted); font-size: 17px; line-height: 1.55; max-width: 640px; margin: 0 auto 26px; }
.land-ctas { display: flex; gap: 12px; justify-content: center; flex-wrap: wrap; }
.land-section { padding: 40px 0; }
.land-section h2 { font-size: 28px; margin: 0 0 6px; letter-spacing: -0.01em; }
.land-section-sub { color: var(--muted); margin: 0 0 20px; }
.land-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 16px; margin-top: 18px; }
.land-card { position: relative; background: #fff; border: 1px solid #e2e7f0; border-radius: 16px; padding: 20px; }
.land-card h3 { margin: 6px 0 8px; font-size: 17px; }
.land-card p { color: var(--muted); line-height: 1.5; margin: 0; }
.land-card ul { margin: 12px 0 0; padding-left: 18px; color: var(--muted); line-height: 1.6; }
.land-num { color: var(--accent); font-weight: 800; font-size: 13px; }
.land-featured { border-color: var(--accent); box-shadow: 0 12px 32px rgba(37,99,235,.14); }
.land-pop { position: absolute; top: -11px; right: 14px; background: var(--accent); color: #fff; font-size: 11px; font-weight: 700; padding: 3px 9px; border-radius: 999px; }
.land-price { font-size: 34px; font-weight: 800; color: var(--ink); margin: 8px 0 2px; }
.land-price span { font-size: 14px; color: var(--muted); font-weight: 600; }
.land-sample-note { color: var(--muted); font-size: 12.5px; margin-top: 10px; }
.land-contact { text-align: center; }
.land-contact p { color: var(--muted); max-width: 560px; margin: 8px auto 18px; line-height: 1.55; }
.land-foot { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; border-top: 1px solid #e2e7f0; padding: 18px 0 4px; color: var(--muted); font-size: 13px; }
@media (max-width: 640px) { .land-nav { flex-wrap: wrap; } .land-nav nav { flex-wrap: wrap; gap: 12px; } .land-hero { padding: 40px 4px 32px; } }
`;

const PORTFOLIO_CSS = KIND_BASE_CSS + `
.pf-shell { --accent: #7c3aed; --ink: #14101d; --muted: #5f5872; max-width: 1020px; margin: 0 auto; padding: 0 20px 40px; }
.pf-nav { display: flex; align-items: center; gap: 20px; padding: 18px 0; }
.pf-brand { display: flex; align-items: center; gap: 9px; font-weight: 800; font-size: 17px; text-decoration: none; margin-right: auto; }
.pf-mark { width: 30px; height: 30px; border-radius: 8px; background: var(--accent); color: #fff; display: grid; place-items: center; font-size: 15px; }
.pf-nav nav { display: flex; gap: 18px; }
.pf-nav nav a { text-decoration: none; color: var(--muted); font-size: 14px; font-weight: 600; }
.pf-btn { display: inline-block; text-decoration: none; border: 1px solid #ddd3f5; background: #fff; color: var(--ink); padding: 9px 16px; border-radius: 10px; font-size: 14px; font-weight: 650; cursor: pointer; }
.pf-btn-primary { background: var(--accent); border-color: var(--accent); color: #fff; }
.pf-hero { padding: 56px 0 40px; }
.pf-eyebrow { color: var(--accent); font-weight: 700; font-size: 13px; letter-spacing: .06em; text-transform: uppercase; }
.pf-hero h1 { font-size: clamp(34px, 6vw, 58px); margin: 10px 0 14px; letter-spacing: -0.02em; }
.pf-lead { color: var(--muted); font-size: 18px; line-height: 1.55; max-width: 680px; margin: 0 0 18px; }
.pf-chips { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 24px; }
.pf-chip { background: #efe9fd; color: #5b21b6; border-radius: 999px; padding: 5px 12px; font-size: 13px; font-weight: 650; }
.pf-section { padding: 34px 0; }
.pf-section h2 { font-size: 26px; margin: 0 0 16px; }
.pf-section p { color: var(--muted); line-height: 1.6; }
.pf-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 16px; }
.pf-card { background: #fff; border: 1px solid #e6def7; border-radius: 16px; padding: 20px; }
.pf-card h3 { margin: 8px 0 6px; font-size: 17px; }
.pf-card p { margin: 0; }
.pf-tag { color: var(--accent); font-size: 12px; font-weight: 800; letter-spacing: .05em; text-transform: uppercase; }
.pf-skills { display: flex; flex-wrap: wrap; gap: 8px; list-style: none; margin: 14px 0 0; padding: 0; }
.pf-skills li { border: 1px solid #e6def7; background: #fff; border-radius: 999px; padding: 5px 12px; font-size: 13px; font-weight: 600; }
.pf-contact form { display: grid; gap: 10px; max-width: 520px; margin-top: 14px; }
.pf-contact input, .pf-contact textarea { border: 1px solid #ddd3f5; border-radius: 10px; padding: 11px 13px; font-size: 15px; background: #fff; width: 100%; }
.pf-sent { background: #eafaf0; border: 1px solid #b8e6c9; color: #17663a; border-radius: 10px; padding: 12px 14px; max-width: 520px; }
.pf-sample-note { color: var(--muted); font-size: 12.5px; margin: 10px 0 0; }
.pf-foot { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; border-top: 1px solid #e9e2f8; padding: 18px 0 4px; color: var(--muted); font-size: 13px; }
@media (max-width: 640px) { .pf-nav { flex-wrap: wrap; } .pf-nav nav { flex-wrap: wrap; gap: 12px; } }
`;

const TODO_CSS = KIND_BASE_CSS + `
.todo-shell { min-height: 100vh; background: linear-gradient(180deg, #eef3ff 0%, #f6f7fb 320px); padding: 28px 16px 48px; }
.todo-wrap { max-width: 640px; margin: 0 auto; }
.todo-head { display: flex; align-items: center; gap: 12px; margin-bottom: 20px; }
.todo-mark { width: 40px; height: 40px; border-radius: 12px; background: #2563eb; color: #fff; display: grid; place-items: center; font-weight: 800; font-size: 18px; }
.todo-head h1 { font-size: 24px; margin: 0; }
.todo-head p { margin: 2px 0 0; color: #5b6b82; font-size: 14px; }
.todo-card { background: #fff; border: 1px solid #e1e7f2; border-radius: 16px; padding: 18px; box-shadow: 0 10px 30px rgba(23,43,77,.06); }
.todo-add { display: flex; gap: 10px; }
.todo-add input { flex: 1; border: 1px solid #cfd8e6; border-radius: 10px; padding: 11px 13px; font-size: 15px; min-width: 0; }
.todo-add button { background: #2563eb; color: #fff; border: 0; border-radius: 10px; padding: 0 18px; font-weight: 700; cursor: pointer; }
.todo-filters { display: flex; gap: 8px; margin: 16px 0 6px; }
.todo-filters button { border: 1px solid #d7dfec; background: #fff; border-radius: 999px; padding: 6px 14px; font-size: 13px; font-weight: 650; cursor: pointer; color: #42536b; }
.todo-filters button.active { background: #2563eb; border-color: #2563eb; color: #fff; }
.todo-list { list-style: none; margin: 8px 0 0; padding: 0; }
.todo-item { display: flex; align-items: center; gap: 11px; padding: 11px 4px; border-bottom: 1px solid #edf1f7; }
.todo-item:last-child { border-bottom: 0; }
.todo-item input[type="checkbox"] { width: 19px; height: 19px; accent-color: #2563eb; cursor: pointer; flex: none; }
.todo-title { flex: 1; font-size: 15px; overflow-wrap: anywhere; }
.todo-title.done { text-decoration: line-through; color: #8a97ab; }
.todo-delete { border: 0; background: none; color: #b3261e; font-size: 13px; font-weight: 700; cursor: pointer; padding: 4px 6px; flex: none; }
.todo-empty { color: #71839a; text-align: center; padding: 22px 0 10px; font-size: 14px; }
.todo-foot { display: flex; justify-content: space-between; align-items: center; margin-top: 14px; color: #5b6b82; font-size: 13px; }
.todo-clear { border: 0; background: none; color: #2563eb; font-weight: 700; cursor: pointer; font-size: 13px; }
`;

const CRUD_CSS = KIND_BASE_CSS + `:root { --bg: #f4f6fa; --surface: #ffffff; --text: #171821; --muted: #5b6b82; --border: #e1e7f2; --primary: #0f766e; --secondary: #14b8a6; }
body { background: var(--bg); color: var(--text); }
.crud-shell { min-height: 100vh; background: var(--bg); padding: 26px 16px 44px; }
.crud-wrap { max-width: 1060px; margin: 0 auto; }
.crud-head { display: flex; align-items: center; gap: 12px; margin-bottom: 18px; flex-wrap: wrap; }
.crud-mark { width: 40px; height: 40px; border-radius: 12px; background: var(--primary); color: #fff; display: grid; place-items: center; font-weight: 800; font-size: 18px; }
.crud-head h1 { font-size: 23px; margin: 0; }
.crud-head p { margin: 2px 0 0; color: var(--muted); font-size: 14px; }
.crud-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 16px; }
.crud-stat { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 14px 16px; }
.crud-stat span { display: block; color: var(--muted); font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; }
.crud-stat strong { font-size: 24px; }
.crud-card { background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 18px; box-shadow: 0 10px 30px rgba(23,43,77,.05); }
.crud-toolbar { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 14px; }
.crud-toolbar input, .crud-toolbar select { border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; font-size: 14px; background: var(--surface); color: var(--text); }
.crud-toolbar input { flex: 1; min-width: 180px; }
.crud-table-wrap { overflow-x: auto; }
.crud-table { width: 100%; border-collapse: collapse; font-size: 14px; min-width: 640px; }
.crud-table th { text-align: left; color: var(--muted); font-size: 12px; text-transform: uppercase; letter-spacing: .05em; padding: 8px 10px; border-bottom: 1px solid var(--border); }
.crud-table td { padding: 11px 10px; border-bottom: 1px solid var(--border); vertical-align: top; }
.crud-status { border-radius: 999px; padding: 3px 10px; font-size: 12px; font-weight: 700; background: #e7f6ee; color: #17663a; }
.crud-status.completed { background: #e8edf5; color: #55607a; }
.crud-actions button { border: 1px solid var(--border); background: var(--surface); border-radius: 8px; padding: 5px 10px; font-size: 12px; font-weight: 650; cursor: pointer; margin-right: 6px; }
.crud-actions .danger { color: #b3261e; border-color: #f0c9c6; }
.crud-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; margin-top: 18px; border-top: 1px solid var(--border); padding-top: 16px; }
.crud-form label { display: grid; gap: 5px; font-size: 13px; font-weight: 650; color: var(--muted); }
.crud-form input, .crud-form select, .crud-form textarea { border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; font-size: 14px; width: 100%; background: var(--surface); color: var(--text); }
.crud-form .wide { grid-column: 1 / -1; }
.crud-form-buttons { display: flex; gap: 10px; align-items: end; }
.crud-btn { background: var(--primary); color: #fff; border: 0; border-radius: 10px; padding: 11px 18px; font-weight: 700; cursor: pointer; }
.crud-btn-ghost { background: var(--surface); color: var(--muted); border: 1px solid #d7dfec; }
.crud-empty { color: var(--muted); text-align: center; padding: 20px 0 6px; }
.crud-sample-note { color: var(--muted); font-size: 13px; margin: 0 0 12px; }
`;

const FORM_CSS = KIND_BASE_CSS + `
.form-shell { min-height: 100vh; background: linear-gradient(180deg, #fdf3ec 0%, #f6f7fb 340px); padding: 28px 16px 48px; }
.form-wrap { max-width: 680px; margin: 0 auto; }
.form-head { display: flex; align-items: center; gap: 12px; margin-bottom: 20px; }
.form-mark { width: 40px; height: 40px; border-radius: 12px; background: #c2410c; color: #fff; display: grid; place-items: center; font-weight: 800; font-size: 18px; }
.form-head h1 { font-size: 24px; margin: 0; }
.form-head p { margin: 2px 0 0; color: #6b5b52; font-size: 14px; }
.form-card { background: #fff; border: 1px solid #f0e2d8; border-radius: 16px; padding: 20px; box-shadow: 0 10px 30px rgba(90,50,20,.06); }
.form-grid { display: grid; gap: 14px; }
.form-field label { display: block; font-size: 13px; font-weight: 700; color: #5b4a3f; margin-bottom: 6px; }
.form-field input, .form-field select, .form-field textarea { width: 100%; border: 1px solid #e3d3c6; border-radius: 10px; padding: 11px 13px; font-size: 15px; background: #fff; }
.form-error { color: #b3261e; font-size: 13px; margin-top: 5px; }
.form-submit { background: #c2410c; color: #fff; border: 0; border-radius: 10px; padding: 12px 20px; font-weight: 700; font-size: 15px; cursor: pointer; }
.form-success { background: #eafaf0; border: 1px solid #b8e6c9; color: #17663a; border-radius: 10px; padding: 12px 14px; margin-bottom: 16px; font-size: 14px; }
.form-list { margin-top: 22px; }
.form-list h2 { font-size: 17px; margin: 0 0 10px; }
.form-submission { display: flex; gap: 10px; align-items: flex-start; background: #fff; border: 1px solid #f0e2d8; border-radius: 12px; padding: 12px 14px; margin-bottom: 8px; }
.form-submission-main { flex: 1; min-width: 0; }
.form-submission strong { display: block; }
.form-submission p { margin: 3px 0 0; color: #6b5b52; font-size: 13px; overflow-wrap: anywhere; }
.form-submission button { border: 0; background: none; color: #b3261e; font-weight: 700; font-size: 12px; cursor: pointer; flex: none; }
.form-empty { color: #8a7a6e; font-size: 14px; }
`;

const NX_PRICING_CSS = `
.nx-pricing { padding: 36px 0; }
.nx-pricing h2 { font-size: 26px; margin: 0 0 16px; }
.nx-pricing-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; }
.nx-pricing-card { background: #fff; border: 1px solid #e2e7f0; border-radius: 14px; padding: 18px; }
.nx-pricing-card.featured { border-color: #2563eb; box-shadow: 0 10px 26px rgba(37,99,235,.12); }
.nx-pricing-card h3 { margin: 0 0 6px; }
.nx-pricing-card p { color: #55607a; margin: 4px 0; }
.nx-price { font-size: 30px; font-weight: 800; color: #101828; }
.nx-price span { font-size: 13px; color: #55607a; font-weight: 600; }
.nx-sample-note { color: #71839a; font-size: 12.5px; margin-top: 10px; }
`;

const PRICING_SECTION_JSX = `<section id="pricing" className="nx-pricing"><h2>Pricing</h2><div className="nx-pricing-grid"><article className="nx-pricing-card"><h3>Starter</h3><p className="nx-price">$0<span>/mo</span></p><p>For trying things out</p></article><article className="nx-pricing-card featured"><h3>Pro</h3><p className="nx-price">$12<span>/mo</span></p><p>For growing teams</p></article><article className="nx-pricing-card"><h3>Team</h3><p className="nx-price">$29<span>/mo</span></p><p>For companies</p></article></div><p className="nx-sample-note">Sample pricing — replace with your plans.</p></section>
    `;

const PRICING_SECTION_HTML = `<section id="pricing" class="nx-pricing"><h2>Pricing</h2><div class="nx-pricing-grid"><article class="nx-pricing-card"><h3>Starter</h3><p class="nx-price">$0<span>/mo</span></p><p>For trying things out</p></article><article class="nx-pricing-card featured"><h3>Pro</h3><p class="nx-price">$12<span>/mo</span></p><p>For growing teams</p></article><article class="nx-pricing-card"><h3>Team</h3><p class="nx-price">$29<span>/mo</span></p><p>For companies</p></article></div><p class="nx-sample-note">Sample pricing — replace with your plans.</p></section>
`;

function calculatorComponent(): string {
  return `import React, { useEffect, useRef, useState } from "react";
import { config } from "./data";

type HistoryEntry = { expression: string; result: string };

const KEYS = ["C", "(", ")", "÷", "7", "8", "9", "×", "4", "5", "6", "−", "1", "2", "3", "+", "⌫", "0", ".", "="];

function evaluateExpression(expression: string): string {
  // Safe recursive-descent parser. The preview CSP has no 'unsafe-eval', so
  // dynamic code execution would throw in a real browser — never use it here.
  const normalized = expression.replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-").replace(/,/g, "").replace(/\\s+/g, "");
  if (!normalized || !/^[0-9+\\-*/.()]+$/.test(normalized)) return "Error";
  let pos = 0;
  const peek = () => normalized[pos] || "";
  const parseNumber = (): number => {
    const start = pos;
    let dots = 0;
    while (pos < normalized.length && /[0-9.]/.test(normalized[pos])) {
      if (normalized[pos] === ".") dots += 1;
      pos += 1;
    }
    if (pos === start || dots > 1) throw new Error("bad number");
    const value = Number(normalized.slice(start, pos));
    if (!Number.isFinite(value)) throw new Error("bad number");
    return value;
  };
  const parseFactor = (): number => {
    if (peek() === "(") {
      pos += 1;
      const value = parseExpression();
      if (peek() !== ")") throw new Error("missing closing paren");
      pos += 1;
      return value;
    }
    if (peek() === "-") { pos += 1; return -parseFactor(); }
    if (peek() === "+") { pos += 1; return parseFactor(); }
    return parseNumber();
  };
  const parseTerm = (): number => {
    let value = parseFactor();
    while (peek() === "*" || peek() === "/") {
      const op = normalized[pos];
      pos += 1;
      const rhs = parseFactor();
      if (op === "*") value *= rhs;
      else {
        if (rhs === 0) throw new Error("divide by zero");
        value /= rhs;
      }
    }
    return value;
  };
  const parseExpression = (): number => {
    let value = parseTerm();
    while (peek() === "+" || peek() === "-") {
      const op = normalized[pos];
      pos += 1;
      const rhs = parseTerm();
      value = op === "+" ? value + rhs : value - rhs;
    }
    return value;
  };
  try {
    const value = parseExpression();
    if (pos !== normalized.length || !Number.isFinite(value)) return "Error";
    return String(Math.round(value * 10000000000) / 10000000000);
  } catch {
    return "Error";
  }
}

export default function App() {
  const [display, setDisplay] = useState("0");
  const [expression, setExpression] = useState("");
  const justEvaluatedRef = useRef(false);
  const displayRef = useRef("0");
  const [history, setHistory] = useState<HistoryEntry[]>(() => {
    try {
      const saved = localStorage.getItem(config.storageKey);
      return saved ? (JSON.parse(saved) as HistoryEntry[]) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try { localStorage.setItem(config.storageKey, JSON.stringify(history)); } catch { /* storage unavailable */ }
  }, [history, config.storageKey]);

  const press = (key: string) => {
    // Compute the next display synchronously from the ref mirror so rapid
    // key presses (including several clicks in the same tick) chain correctly.
    const current = displayRef.current;
    let next = current;
    let nextEvaluated = false;
    if (key === "C") {
      next = "0";
      setExpression("");
    } else if (key === "⌫") {
      next = current.length <= 1 || current === "Error" ? "0" : current.slice(0, -1);
    } else if (key === "=") {
      const result = evaluateExpression(current);
      if (result !== "Error") {
        setExpression(current);
        setHistory((h) => [{ expression: current, result }, ...h].slice(0, 8));
      }
      next = result;
      nextEvaluated = true;
    } else {
      const isDigit = /[0-9.]/.test(key);
      if (current === "Error") next = isDigit ? key : "0";
      else if (justEvaluatedRef.current) next = isDigit ? key : current + key;
      else if (current === "0") next = key === "." ? "0." : isDigit ? key : key === "(" ? "(" : current + key;
      else next = current + key;
    }
    displayRef.current = next;
    justEvaluatedRef.current = nextEvaluated;
    setDisplay(next);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const k = event.key;
      if (/^[0-9.]$/.test(k)) press(k);
      else if (k === "+") press("+");
      else if (k === "-") press("−");
      else if (k === "*") press("×");
      else if (k === "/") { event.preventDefault(); press("÷"); }
      else if (k === "(" || k === ")") press(k);
      else if (k === "Enter" || k === "=") { event.preventDefault(); press("="); }
      else if (k === "Backspace") press("⌫");
      else if (k === "Escape") press("C");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <main className="calc-shell">
      <section className="calc-card" aria-label="Calculator">
        <header className="calc-head">
          <div className="calc-brand">
            <span className="calc-mark">{config.name.charAt(0).toUpperCase() || "C"}</span>
            <div><strong>{config.name}</strong><small>Calculator</small></div>
          </div>
          <span className="calc-badge">Live</span>
        </header>
        <div className="calc-expression">{expression || " "}</div>
        <output className="calc-display" aria-live="polite">{display}</output>
        <div className="calc-keys">
          {KEYS.map((key) => (
            <button key={key} type="button" className={"calc-key" + (key === "=" ? " calc-eq" : key === "C" ? " calc-clear" : "÷×−+".includes(key) ? " calc-op" : "")} onClick={() => press(key)} aria-label={key === "⌫" ? "Backspace" : key === "÷" ? "Divide" : key === "×" ? "Multiply" : key === "−" ? "Subtract" : key === "=" ? "Equals" : key}>{key}</button>
          ))}
        </div>
        <p className="calc-hint">Keyboard works too — numbers, + - * /, Enter for equals, Esc to clear.</p>
        {history.length > 0 && (
          <section className="calc-history">
            <h2>Recent calculations</h2>
            <ul>{history.map((entry, index) => <li key={entry.expression + "-" + index}><span>{entry.expression} =</span><strong>{entry.result}</strong></li>)}</ul>
            <button type="button" className="calc-clear-history" onClick={() => setHistory([])}>Clear history</button>
          </section>
        )}
      </section>
    </main>
  );
}
`;
}

function landingComponent(): string {
  return `import React from "react";
import { config } from "./data";

const PLANS: Array<{ name: string; price: string; note: string; features: string[]; featured?: boolean }> = [
  { name: "Starter", price: "$0", note: "For trying things out", features: ["Core features", "Community support", "1 project"] },
  { name: "Pro", price: "$12", note: "For growing teams", features: ["Everything in Starter", "Priority support", "Unlimited projects"], featured: true },
  { name: "Team", price: "$29", note: "For companies", features: ["Everything in Pro", "SSO and audit logs", "Dedicated manager"] },
];

function firstSentence(text: string): string {
  const sentence = text.split(".")[0].trim();
  return sentence || text;
}

function featureBlurb(feature: string): string {
  const lower = feature.charAt(0).toLowerCase() + feature.slice(1);
  return "Everything you need for " + lower + ", built in from day one.";
}

export default function App() {
  const year = new Date().getFullYear();
  const contactHref = "mailto:hello@" + config.name.toLowerCase().replace(/[^a-z0-9]+/g, "") + ".example";
  return (
    <div className="land-shell">
      <header className="land-nav">
        <a className="land-brand" href="#top"><span className="land-mark">{config.name.charAt(0).toUpperCase() || "N"}</span>{config.name}</a>
        <nav><a href="#features">Features</a><a href="#pricing">Pricing</a><a href="#contact">Contact</a></nav>
        <a className="land-btn" href="#pricing">Get started</a>
      </header>
      <main id="top">
        <section className="land-hero">
          <p className="land-eyebrow">● Welcome to {config.name}</p>
          <h1>{config.name} — {firstSentence(config.description)}</h1>
          <p className="land-sub">{config.description}</p>
          <div className="land-ctas">
            <a className="land-btn land-btn-primary" href="#pricing">See pricing</a>
            <a className="land-btn" href="#features">Explore features</a>
          </div>
        </section>
        <section id="features" className="land-section">
          <h2>Features</h2>
          <div className="land-grid">
            {config.features.map((feature, index) => (
              <article key={feature} className="land-card">
                <span className="land-num">0{index + 1}</span>
                <h3>{feature}</h3>
                <p>{featureBlurb(feature)}</p>
              </article>
            ))}
          </div>
        </section>
        <section id="pricing" className="land-section">
          <h2>Pricing</h2>
          <p className="land-section-sub">Simple plans that grow with you. Cancel anytime.</p>
          <div className="land-grid">
            {PLANS.map((plan) => (
              <article key={plan.name} className={"land-card" + (plan.featured ? " land-featured" : "")}>
                {plan.featured && <span className="land-pop">Most popular</span>}
                <h3>{plan.name}</h3>
                <p className="land-price">{plan.price}<span>/mo</span></p>
                <p>{plan.note}</p>
                <ul>{plan.features.map((f) => <li key={f}>{f}</li>)}</ul>
              </article>
            ))}
          </div>
          <p className="land-sample-note">Sample plans — replace prices and features with your own.</p>
        </section>
        <section id="contact" className="land-section land-contact">
          <h2>Talk to us</h2>
          <p>{config.description}</p>
          <a className="land-btn land-btn-primary" href={contactHref}>Say hello</a>
        </section>
      </main>
      <footer className="land-foot"><span>© {year} {config.name}</span><span>Built with NEXLY</span></footer>
    </div>
  );
}
`;
}

function portfolioComponent(): string {
  return `import React, { useState } from "react";
import { config, projects } from "./data";

export default function App() {
  const [sent, setSent] = useState(false);
  const year = new Date().getFullYear();
  return (
    <div className="pf-shell">
      <header className="pf-nav">
        <a className="pf-brand" href="#top"><span className="pf-mark">{config.name.charAt(0).toUpperCase() || "P"}</span>{config.name}</a>
        <nav><a href="#work">Work</a><a href="#about">About</a><a href="#contact">Contact</a></nav>
        <a className="pf-btn" href="#contact">Hire me</a>
      </header>
      <main id="top">
        <section className="pf-hero">
          <p className="pf-eyebrow">Portfolio</p>
          <h1>{config.name}</h1>
          <p className="pf-lead">{config.description}</p>
          <div className="pf-chips">{config.features.slice(0, 4).map((f) => <span key={f} className="pf-chip">{f}</span>)}</div>
          <a className="pf-btn pf-btn-primary" href="#work">View my work</a>
        </section>
        <section id="work" className="pf-section">
          <h2>Selected work</h2>
          <p className="pf-sample-note">Sample projects — replace them with your work in src/data.ts.</p>
          <div className="pf-grid">
            {projects.map((project) => (
              <article key={project.title} className="pf-card">
                <span className="pf-tag">{project.tag}</span>
                <h3>{project.title}</h3>
                <p>{project.description}</p>
              </article>
            ))}
          </div>
        </section>
        <section id="about" className="pf-section">
          <h2>About</h2>
          <p>{config.description}</p>
          <ul className="pf-skills">{config.features.map((f) => <li key={f}>{f}</li>)}</ul>
        </section>
        <section id="contact" className="pf-section pf-contact">
          <h2>Contact</h2>
          <p>Have a project in mind? Send a message and I will get back to you.</p>
          {sent ? (
            <p className="pf-sent">Thanks — your message was noted. (Demo form: nothing was sent anywhere.)</p>
          ) : (
            <form onSubmit={(event) => { event.preventDefault(); setSent(true); }}>
              <input required type="text" placeholder="Your name" aria-label="Your name" />
              <input required type="email" placeholder="Email" aria-label="Email" />
              <textarea required placeholder="Project details" aria-label="Project details" rows={4} />
              <button className="pf-btn pf-btn-primary" type="submit">Send message</button>
            </form>
          )}
        </section>
      </main>
      <footer className="pf-foot"><span>© {year} {config.name}</span><span>Portfolio built with NEXLY</span></footer>
    </div>
  );
}
`;
}

function kindReadme(input: { name: string; description: string; stack: SupportedStack }, kind: Exclude<AppKind, "dashboard">, spec: SpecObject): string {
  const stackLine = input.stack === "html" ? "Open index.html in a browser" : input.stack === "next" ? "npm install && npm run dev" : "npm install && npm run dev";
  return "# " + input.name + "\n\n" + input.description + "\n\nA " + APP_KIND_LABELS[kind] + " app generated by the NEXLY built-in generator (" + input.stack.toUpperCase() + " stack).\n\n## Features\n\n" + KIND_CAPABILITIES[kind].map((f) => "- " + f).join("\n") + "\n\n## Development\n\n" + stackLine + "\n\n## Database\n\nA Supabase/PostgreSQL migration with Row Level Security is included at supabase/schema.sql.\n";
}

const KIND_PORTFOLIO_PROJECTS = [
  { title: "Flagship project", description: "The headline build — end to end, from first sketch to shipped product.", tag: "Featured" },
  { title: "Client dashboard", description: "A data-rich interface that turns raw numbers into daily decisions.", tag: "Product" },
  { title: "Brand & web experience", description: "Identity, site, and launch pages designed as one coherent story.", tag: "Design" },
  { title: "Mobile-first product", description: "Built for small screens first, then scaled up gracefully.", tag: "Mobile" },
];

const KIND_TODO_SEEDS = [
  { id: "seed-1", title: "Add your first task above", done: false },
  { id: "seed-2", title: "Try completing a task — tick its checkbox", done: false },
  { id: "seed-3", title: "This one is already done (example)", done: true },
];

function kindDataContent(kind: Exclude<AppKind, "dashboard">, input: { name: string; description: string }, slug: string, spec: SpecObject): string {
  const base: Record<string, unknown> = {
    name: input.name,
    description: input.description,
    kind,
    storageKey: "nexly:" + slug + ":" + kind,
    features: KIND_CAPABILITIES[kind],
  };
  if (kind === "calculator" || kind === "landing-page") {
    return "export const config = " + JSON.stringify(base, null, 2) + ";\n";
  }
  if (kind === "portfolio") {
    const projects = KIND_PORTFOLIO_PROJECTS;
    return "export const config = " + JSON.stringify(base, null, 2) + ";\n\nexport const projects = " + JSON.stringify(projects, null, 2) + ";\n";
  }
  if (kind === "todo") {
    const initialTasks = KIND_TODO_SEEDS;
    return "export type TodoTask = { id: string; title: string; done: boolean };\n\nexport const config = " + JSON.stringify(base, null, 2) + ";\n\nexport const initialTasks: TodoTask[] = " + JSON.stringify(initialTasks, null, 2) + ";\n";
  }
  if (kind === "crud") {
    return "export type CrudRecord = {\n  id: string;\n  title: string;\n  category: string;\n  status: string;\n  value: number;\n  description: string;\n  createdAt: string;\n};\n\nexport const config = " + JSON.stringify(base, null, 2) + ";\n\nexport const initialRecords: CrudRecord[] = " + JSON.stringify(generateSeedItems(spec), null, 2) + ";\n";
  }
  if (kind === "website") {
    return "export const config = " + JSON.stringify(base, null, 2) + ";\n\nexport const site = " + JSON.stringify(websiteModel(input), null, 2) + ";\n";
  }
  base.topics = ["General question", "Support", "Sales", "Feedback"];
  return "export const config = " + JSON.stringify(base, null, 2) + ";\n";
}

type WebsiteService = { title: string; blurb: string; price: string };
type WebsiteTestimonial = { quote: string; name: string; role: string };
type WebsiteModel = {
  name: string;
  typeLabel: string;
  tagline: string;
  about: string;
  services: WebsiteService[];
  itemsTitle: string;
  items: WebsiteService[];
  testimonials: WebsiteTestimonial[];
  showItems: boolean;
  primary: string;
  secondary: string;
};
type WebsiteProfile = {
  typeLabel: string;
  tagline: string;
  about: string;
  services: WebsiteService[];
  itemsTitle: string;
  items: WebsiteService[];
  itemsByDefault: boolean;
  palette: [string, string];
  testimonials: WebsiteTestimonial[];
};

const WEBSITE_PROFILES: Record<string, WebsiteProfile> = {
  bakery: {
    typeLabel: "Bakery & Café",
    tagline: "Freshly baked custom cakes and bakes, made to order at {name}.",
    about: "{name} is a neighbourhood baking studio crafting custom cakes, fresh breads and celebration bakes. Everything is mixed, baked and finished in-house — tell us the occasion and we will bake something memorable.",
    services: [
      { title: "Custom Celebration Cakes", blurb: "Birthdays, weddings and events — tell us your theme, flavours and date.", price: "from $45" },
      { title: "Fresh Breads & Bakes", blurb: "Sourdough, croissants and seasonal specials, out of the oven daily.", price: "from $4" },
      { title: "Café & Coffee", blurb: "A cosy corner for coffee, cake slices and a slow morning.", price: "" },
      { title: "Orders & Catering", blurb: "Pre-order for pickup, or ask about catering for your event.", price: "" },
    ],
    itemsTitle: "Menu favourites",
    items: [
      { title: "Signature Chocolate Cake", blurb: "Rich layers with seasonal fruit — piped message included.", price: "$38" },
      { title: "Sourdough Loaf", blurb: "Slow-fermented, baked fresh every morning.", price: "$6" },
      { title: "Butter Croissant", blurb: "Flaky, golden and best warm.", price: "$4" },
      { title: "Celebration Cupcakes (6)", blurb: "Assorted flavours in a gift box.", price: "$24" },
      { title: "Blueberry Muffin", blurb: "Baked with real blueberries.", price: "$4" },
      { title: "Fresh Fruit Tart", blurb: "Crisp shell, vanilla cream, seasonal fruit.", price: "$7" },
    ],
    itemsByDefault: true,
    palette: ["#b45309", "#f59e0b"],
    testimonials: [
      { quote: "The birthday cake was stunning and tasted even better — guests kept asking where it was from.", name: "Priya S.", role: "Regular customer" },
      { quote: "Best croissants in the neighbourhood, and custom orders are always ready on time.", name: "Daniel M.", role: "Café regular" },
      { quote: "We ordered a wedding cake tasting box and were sold immediately.", name: "Ana & Tom", role: "Newlyweds" },
    ],
  },
  food: {
    typeLabel: "Restaurant & Kitchen",
    tagline: "Fresh, generous plates made daily at {name}.",
    about: "{name} serves fresh, flavourful food made from scratch every day. Whether it is a family dinner, a quick lunch or a celebration, expect generous portions and honest prices.",
    services: [
      { title: "Dine-In", blurb: "A relaxed room, a full menu and food made to order.", price: "" },
      { title: "Takeaway & Delivery", blurb: "Order ahead and your food will be hot and ready.", price: "" },
      { title: "Private Events", blurb: "Book the space for birthdays and small celebrations.", price: "from $150" },
      { title: "Weekly Specials", blurb: "Ask about this week's chef specials and seasonal dishes.", price: "" },
    ],
    itemsTitle: "Menu favourites",
    items: [
      { title: "Chef's Special Thali", blurb: "A little of everything, the house way.", price: "$14" },
      { title: "Grilled Sharing Platter", blurb: "Made for the table, served sizzling.", price: "$18" },
      { title: "Fresh Handmade Pasta", blurb: "Rolled daily, tossed in seasonal sauce.", price: "$13" },
      { title: "Seasonal Soup of the Day", blurb: "Ask your server what is simmering.", price: "$6" },
      { title: "House Dessert", blurb: "Ask for today's sweet finish.", price: "$7" },
      { title: "Signature Mocktail", blurb: "Fresh, fizzy and made in-house.", price: "$5" },
    ],
    itemsByDefault: true,
    palette: ["#b91c1c", "#f59e0b"],
    testimonials: [
      { quote: "Consistently excellent — the specials alone are worth the trip.", name: "Marcus L.", role: "Weekend regular" },
      { quote: "Booked for a family dinner of twelve and everything was seamless.", name: "Sofia R.", role: "Event guest" },
      { quote: "Fresh, fast and genuinely friendly. Our new local favourite.", name: "James K.", role: "Lunch regular" },
    ],
  },
  beauty: {
    typeLabel: "Salon & Beauty Studio",
    tagline: "Hair, skin and styling that leaves you feeling your best — at {name}.",
    about: "{name} is a beauty studio for effortless everyday styling and full occasion glam. Our stylists listen first, then create a look that suits you.",
    services: [
      { title: "Haircut & Styling", blurb: "Cut, finish and styling tailored to your hair.", price: "from $35" },
      { title: "Colour & Balayage", blurb: "Natural dimension or bold new colour, with care.", price: "from $85" },
      { title: "Manicure & Pedicure", blurb: "Tidy, polish and a proper pamper.", price: "from $45" },
      { title: "Bridal & Event Styling", blurb: "Trials, on-the-day hair and makeup for your party.", price: "from $120" },
    ],
    itemsTitle: "Popular packages",
    items: [
      { title: "Signature Cut & Finish", blurb: "Consultation, cut, wash and style.", price: "$35" },
      { title: "Spa Day Ritual", blurb: "Facial, mani-pedi and head massage.", price: "$95" },
      { title: "Bridal Trial Session", blurb: "Hair and makeup trial before the day.", price: "$60" },
      { title: "Keratin Treatment", blurb: "Smooth, frizz-free finish that lasts.", price: "$110" },
    ],
    itemsByDefault: false,
    palette: ["#be185d", "#f472b6"],
    testimonials: [
      { quote: "Finally a salon that listens. My hair has never looked better.", name: "Elena V.", role: "Client since 2022" },
      { quote: "Booked the bridal package and felt calm and gorgeous all day.", name: "Meera P.", role: "Bride" },
      { quote: "Clean, kind and incredibly talented team.", name: "Joanna B.", role: "Regular client" },
    ],
  },
  fitness: {
    typeLabel: "Gym & Fitness Studio",
    tagline: "Stronger every week — training, classes and coaching at {name}.",
    about: "{name} helps you build strength, fitness and habits that stick. No judgement, no showing off — just good coaching and a welcoming floor.",
    services: [
      { title: "Personal Training", blurb: "1-on-1 coaching built around your goals.", price: "$50/session" },
      { title: "Group Classes", blurb: "HIIT, strength and mobility — every level welcome.", price: "$15/class" },
      { title: "Yoga & Mobility", blurb: "Move better, recover faster, breathe easier.", price: "$12/class" },
      { title: "Nutrition Coaching", blurb: "Simple plans that fit real life.", price: "$40" },
    ],
    itemsTitle: "Memberships",
    items: [
      { title: "Monthly Membership", blurb: "Full gym access, all classes included.", price: "$45" },
      { title: "Quarterly Membership", blurb: "Three months, better value.", price: "$110" },
      { title: "Annual Membership", blurb: "Our best per-month price.", price: "$399" },
      { title: "Student Plan", blurb: "Monthly access with student ID.", price: "$32" },
    ],
    itemsByDefault: true,
    palette: ["#15803d", "#22c55e"],
    testimonials: [
      { quote: "Down 8kg and stronger than ever. The coaches actually care.", name: "Rohan D.", role: "Member" },
      { quote: "Welcoming from day one — I never feel out of place here.", name: "Sarah W.", role: "Member" },
      { quote: "The 6am class changed my routine for good.", name: "Tom H.", role: "Member" },
    ],
  },
  clinic: {
    typeLabel: "Clinic & Wellness",
    tagline: "Caring, professional treatment at {name}.",
    about: "{name} provides calm, professional care with clear explanations and honest pricing. Book a consultation and we will talk through your options.",
    services: [
      { title: "General Consultation", blurb: "A thorough first look at your concern.", price: "$40" },
      { title: "Dental Care & Cleaning", blurb: "Check-ups, cleaning and gentle treatment.", price: "from $80" },
      { title: "Physiotherapy", blurb: "Rehab and pain care with a personal plan.", price: "$55/day" },
      { title: "Preventive Health Check", blurb: "Basics covered, results explained clearly.", price: "$70" },
    ],
    itemsTitle: "Treatments & pricing",
    items: [
      { title: "General Consultation", blurb: "First visit assessment and plan.", price: "$40" },
      { title: "Dental Cleaning", blurb: "Scale, polish and check-up.", price: "$80" },
      { title: "Physio Session", blurb: "45 minutes with your therapist.", price: "$55" },
      { title: "Full Health Check", blurb: "Core checks plus a doctor review.", price: "$70" },
    ],
    itemsByDefault: false,
    palette: ["#0f766e", "#2dd4bf"],
    testimonials: [
      { quote: "Explained everything clearly and never rushed the appointment.", name: "Mrs. Alvarez", role: "Patient" },
      { quote: "My back pain improved within three sessions. Highly recommended.", name: "Kiran S.", role: "Physio patient" },
      { quote: "Kind, professional and spotless.", name: "David O.", role: "Patient" },
    ],
  },
  coaching: {
    typeLabel: "Coaching & Classes",
    tagline: "Learn faster with expert guidance at {name}.",
    about: "{name} helps students and professionals learn properly — small groups, personal feedback and a plan you can actually follow.",
    services: [
      { title: "1-on-1 Coaching", blurb: "Fully personalised sessions at your pace.", price: "$60/hr" },
      { title: "Group Workshops", blurb: "Small groups, hands-on practice.", price: "$25" },
      { title: "Exam Preparation", blurb: "Structured prep with mock tests.", price: "$45/hr" },
      { title: "Personal Study Plans", blurb: "A week-by-week plan that fits your life.", price: "$30" },
    ],
    itemsTitle: "Programmes",
    items: [
      { title: "Crash Course", blurb: "Intensive, short-format learning.", price: "$199" },
      { title: "Weekend Workshop", blurb: "Two focused days, real outcomes.", price: "$49" },
      { title: "Monthly Mentoring", blurb: "Ongoing guidance and check-ins.", price: "$149" },
    ],
    itemsByDefault: false,
    palette: ["#4f46e5", "#818cf8"],
    testimonials: [
      { quote: "My grades jumped a whole level in one term. Brilliant teacher.", name: "Aisha K.", role: "Student" },
      { quote: "Clear, patient and very well organised.", name: "Mr. Bennett", role: "Parent" },
      { quote: "The study plan finally made revision feel doable.", name: "Lucas F.", role: "Student" },
    ],
  },
  realestate: {
    typeLabel: "Real Estate",
    tagline: "Find the home that fits your life with {name}.",
    about: "{name} helps buyers, sellers and renters move with confidence — honest valuations, local knowledge and support from viewing to keys.",
    services: [
      { title: "Buy a Home", blurb: "Shortlists, viewings and negotiation handled.", price: "" },
      { title: "Sell Your Property", blurb: "Pricing, photos and marketing that performs.", price: "" },
      { title: "Free Valuation", blurb: "What is your home worth today?", price: "Free" },
      { title: "Home Loan Assistance", blurb: "We connect you with trusted lenders.", price: "" },
    ],
    itemsTitle: "Featured listings",
    items: [
      { title: "Sunny 3-Bed Family Home", blurb: "Garden, garage and a bright kitchen.", price: "$245,000" },
      { title: "City Apartment with Balcony", blurb: "Central, modern and low-maintenance.", price: "$168,000" },
      { title: "Studio near Campus", blurb: "Perfect first property or rental.", price: "$92,000" },
      { title: "Heritage Cottage", blurb: "Character home in a quiet street.", price: "$310,000" },
    ],
    itemsByDefault: true,
    palette: ["#1e40af", "#3b82f6"],
    testimonials: [
      { quote: "Sold our home above asking within a week. Superb service.", name: "The Patels", role: "Sellers" },
      { quote: "Found us our first home without the stress.", name: "Grace N.", role: "First-time buyer" },
      { quote: "Honest advice at every step. We would not go elsewhere.", name: "Oliver T.", role: "Buyer" },
    ],
  },
  retail: {
    typeLabel: "Shop & Boutique",
    tagline: "Thoughtfully chosen pieces at {name} — new arrivals every week.",
    about: "{name} is an independent shop stocking pieces we love and use ourselves — quality materials, fair prices and staff who actually help.",
    services: [
      { title: "New Arrivals Weekly", blurb: "Fresh stock every week — follow us in-store.", price: "" },
      { title: "Personal Styling Help", blurb: "Free in-store help picking the right pieces.", price: "Free" },
      { title: "Custom Orders", blurb: "Can't find it? We will try to source it.", price: "" },
      { title: "Easy Exchanges", blurb: "Changed your mind? Easy, no-quibble exchanges.", price: "" },
    ],
    itemsTitle: "Shop favourites",
    items: [
      { title: "Everyday Canvas Tote", blurb: "Sturdy,roomy and goes with everything.", price: "$29" },
      { title: "Handcrafted Scarf", blurb: "Soft weave in seasonal colours.", price: "$24" },
      { title: "Ceramic Mug Set", blurb: "Set of two, made by local potters.", price: "$32" },
      { title: "Weekend Backpack", blurb: "Padded straps, laptop sleeve.", price: "$64" },
      { title: "Scented Soy Candle", blurb: "Hand-poured, 40-hour burn.", price: "$16" },
    ],
    itemsByDefault: true,
    palette: ["#7c3aed", "#c084fc"],
    testimonials: [
      { quote: "My favourite shop in town — quality pieces and lovely staff.", name: "Hannah G.", role: "Regular customer" },
      { quote: "Ordered a tote and it arrived beautifully packed.", name: "Yusuf A.", role: "Online customer" },
      { quote: "The styling help was genuinely useful, not pushy at all.", name: "Claire D.", role: "Customer" },
    ],
  },
  agency: {
    typeLabel: "Design & Creative Studio",
    tagline: "{name} designs brands and websites people remember.",
    about: "{name} is a small creative studio working with ambitious businesses — strategy, design and build under one roof, no account-manager telephone games.",
    services: [
      { title: "Brand Identity", blurb: "Logo, type and a look that fits your market.", price: "from $499" },
      { title: "Web Design & Build", blurb: "Fast, modern sites that convert.", price: "from $899" },
      { title: "Social & Content", blurb: "Campaigns and content people share.", price: "from $299/mo" },
      { title: "Logo & Print", blurb: "Print-ready design, handled end to end.", price: "from $199" },
    ],
    itemsTitle: "Recent work",
    items: [
      { title: "Brand Refresh", blurb: "New identity for a regional café chain.", price: "" },
      { title: "E-commerce Website", blurb: "Online store for a fashion boutique.", price: "" },
      { title: "Startup Landing Page", blurb: "Waitlist page that converted at 18%.", price: "" },
    ],
    itemsByDefault: false,
    palette: ["#111827", "#f59e0b"],
    testimonials: [
      { quote: "They understood our business immediately. Sales followed.", name: "Nadia R.", role: "Founder" },
      { quote: "Beautiful work, delivered on time, zero drama.", name: "Chris P.", role: "Marketing lead" },
      { quote: "Our new site finally matches the quality of our product.", name: "The Lopez family", role: "Retail owners" },
    ],
  },
  business: {
    typeLabel: "Local Business",
    tagline: "Quality work and friendly service at {name}.",
    about: "{name} is a local business built on quality work, honest pricing and word-of-mouth recommendations. Tell us what you need — chances are we can help.",
    services: [
      { title: "Free Consultation", blurb: "Tell us what you need; advice with no obligation.", price: "Free" },
      { title: "Custom Projects", blurb: "One-off jobs done properly, quoted up front.", price: "" },
      { title: "Support & Maintenance", blurb: "Ongoing help so things keep running smoothly.", price: "" },
      { title: "Workshops & Training", blurb: "Practical sessions for teams and individuals.", price: "" },
    ],
    itemsTitle: "What we offer",
    items: [
      { title: "Consultation", blurb: "A free first conversation about your needs.", price: "Free" },
      { title: "Custom Project", blurb: "Scoped, quoted and delivered properly.", price: "" },
      { title: "Ongoing Support", blurb: "Monthly help when you need it.", price: "" },
    ],
    itemsByDefault: false,
    palette: ["#4f46e5", "#06b6d4"],
    testimonials: [
      { quote: "Reliable, fairly priced and a pleasure to deal with.", name: "Morgan J.", role: "Customer" },
      { quote: "Did exactly what was promised, on time.", name: "Fatima Z.", role: "Customer" },
      { quote: "We now send all our work their way.", name: "The Greenwoods", role: "Repeat client" },
    ],
  },
};

function websiteProfileKey(text: string): string {
  if (/bakery|baking|patisserie|cake/.test(text)) return "bakery";
  if (/restaurant|cafe|café|coffee|kitchen|diner|bistro|pizza|burger|tandoor|food truck|eatery/.test(text)) return "food";
  if (/salon|barber|beauty|spa|makeup|hair studio|nail/.test(text)) return "beauty";
  if (/gym|fitness|yoga|workout|crossfit/.test(text)) return "fitness";
  if (/clinic|dental|dentist|doctor|physio|therapy|medical|wellness/.test(text)) return "clinic";
  if (/coach|tutor|tuition|academy|institute|courses|classes|lessons/.test(text)) return "coaching";
  if (/real estate|property|realtor|estate agent/.test(text)) return "realestate";
  if (/boutique|fashion|clothing|jewellery|jewelry|handmade|retail/.test(text)) return "retail";
  if (/agency|design studio|marketing|branding|creative studio|digital studio|consulting/.test(text)) return "agency";
  return "business";
}

function websiteModel(input: { name: string; description: string }): WebsiteModel {
  const text = (input.name + " " + input.description).toLowerCase();
  const profile = WEBSITE_PROFILES[websiteProfileKey(text)] || WEBSITE_PROFILES.business;
  const fill = (value: string) => value.split("{name}").join(input.name);
  let primary = profile.palette[0];
  let secondary = profile.palette[1];
  const colorMap: Array<[RegExp, string, string]> = [
    [/blue|ocean|cobalt|sky blue/i, "#2563eb", "#38bdf8"],
    [/green|emerald|mint/i, "#059669", "#34d399"],
    [/purple|violet|indigo/i, "#6d28d9", "#a78bfa"],
    [/pink|rose/i, "#db2777", "#f472b6"],
    [/orange|amber|gold|brown/i, "#c2410c", "#f59e0b"],
    [/red|maroon|crimson/i, "#b91c1c", "#f87171"],
    [/teal|turquoise/i, "#0f766e", "#2dd4bf"],
    [/black|charcoal/i, "#171717", "#525252"],
  ];
  for (const [pattern, p, sec] of colorMap) {
    if (pattern.test(text)) { primary = p; secondary = sec; break; }
  }
  const showItems = profile.itemsByDefault || /menu|products|shop|pricing|prices|packages|listings|collection|programmes|programs|dishes|membership/.test(text);
  return {
    name: input.name,
    typeLabel: profile.typeLabel,
    tagline: fill(profile.tagline),
    about: fill(profile.about),
    services: profile.services,
    itemsTitle: profile.itemsTitle,
    items: profile.items,
    testimonials: profile.testimonials,
    showItems,
    primary,
    secondary,
  };
}

function websiteCss(primary: string, secondary: string): string {
  return KIND_BASE_CSS + `:root { --bg: #faf9f7; --surface: #ffffff; --ink: #1c1917; --muted: #57534e; --border: #e7e2dc; --primary: ${primary}; --secondary: ${secondary}; }
.web-shell { min-height: 100vh; background: var(--bg); color: var(--ink); }
.web-nav { display: flex; align-items: center; gap: 20px; flex-wrap: wrap; padding: 16px 24px; border-bottom: 1px solid var(--border); background: var(--surface); position: sticky; top: 0; z-index: 5; }
.web-brand { display: inline-flex; align-items: center; gap: 10px; font-weight: 800; font-size: 17px; text-decoration: none; margin-right: auto; }
.web-mark { width: 36px; height: 36px; border-radius: 10px; background: linear-gradient(135deg, var(--primary), var(--secondary)); color: #fff; display: grid; place-items: center; font-weight: 800; flex: none; }
.web-links { display: flex; gap: 18px; flex-wrap: wrap; }
.web-links a { text-decoration: none; color: var(--muted); font-size: 14px; font-weight: 600; }
.web-links a:hover { color: var(--primary); }
.web-btn { display: inline-block; border: 1px solid var(--border); background: var(--surface); color: var(--ink); border-radius: 10px; padding: 10px 18px; font-size: 14px; font-weight: 700; text-decoration: none; cursor: pointer; }
.web-btn-primary { background: linear-gradient(135deg, var(--primary), var(--secondary)); border: 0; color: #fff; }
.web-hero { padding: 72px 24px 64px; text-align: center; background: linear-gradient(135deg, var(--primary), var(--secondary)); color: #fff; }
.web-eyebrow { display: inline-block; background: rgba(255,255,255,.18); border-radius: 999px; padding: 5px 14px; font-size: 12px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; margin: 0 0 18px; }
.web-hero h1 { font-size: clamp(32px, 6vw, 54px); margin: 0 0 14px; letter-spacing: -.02em; }
.web-tagline { font-size: clamp(16px, 2.4vw, 20px); max-width: 640px; margin: 0 auto 26px; opacity: .92; line-height: 1.5; }
.web-ctas { display: flex; gap: 12px; justify-content: center; flex-wrap: wrap; }
.web-hero .web-btn:not(.web-btn-primary) { background: rgba(255,255,255,.16); border-color: rgba(255,255,255,.35); color: #fff; }
.web-section { max-width: 1080px; margin: 0 auto; padding: 56px 24px 8px; }
.web-section h2 { font-size: 28px; margin: 0 0 18px; letter-spacing: -.01em; }
.web-about { font-size: 17px; line-height: 1.65; color: #44403c; max-width: 760px; }
.web-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 16px; }
.web-card { background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 20px; margin: 0; }
.web-card h3 { margin: 0 0 8px; font-size: 17px; }
.web-card p { margin: 0; color: var(--muted); line-height: 1.55; font-size: 14.5px; }
.web-price { margin-top: 12px !important; font-weight: 800; color: var(--primary) !important; font-size: 15px !important; }
.web-quote blockquote { margin: 10px 0 14px; font-size: 15.5px; line-height: 1.6; color: var(--ink); }
.web-quote figcaption { display: flex; flex-direction: column; gap: 2px; }
.web-quote figcaption span { color: var(--muted); font-size: 13px; }
.web-stars { color: var(--secondary); letter-spacing: 2px; font-size: 14px; }
.web-sample-note { color: var(--muted); font-size: 12.5px; margin: 14px 2px 0; }
.web-contact { padding-bottom: 48px; }
.web-form { display: grid; gap: 12px; max-width: 560px; margin-top: 16px; }
.web-form input, .web-form textarea { border: 1px solid var(--border); border-radius: 10px; padding: 12px; font-size: 15px; background: var(--surface); color: var(--ink); width: 100%; }
.web-sent-list { margin-top: 20px; background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 16px 20px; max-width: 560px; }
.web-sent { background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; border-radius: 12px; padding: 12px 16px; max-width: 560px; }
.web-foot { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 28px 24px; border-top: 1px solid var(--border); color: var(--muted); font-size: 13px; margin-top: 48px; }
@media (max-width: 640px) {
  .web-nav { padding: 12px 16px; gap: 12px; }
  .web-links { gap: 12px; }
  .web-hero { padding: 48px 18px 44px; }
  .web-section { padding: 40px 18px 4px; }
}
`;
}

const WEBSITE_CSS = websiteCss("#4f46e5", "#06b6d4");

function websiteComponent(): string {
  return `import React, { useState } from "react";
import { config, site } from "./data";

export default function App() {
  const year = new Date().getFullYear();
  const [sent, setSent] = useState<Array<{ name: string; message: string }>>([]);
  const [form, setForm] = useState({ name: "", email: "", message: "" });
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.name.trim() || !form.message.trim()) return;
    setSent((prev) => [{ name: form.name.trim(), message: form.message.trim() }, ...prev]);
    setForm({ name: "", email: "", message: "" });
  };
  return (
    <div className="web-shell">
      <header className="web-nav">
        <a className="web-brand" href="#top"><span className="web-mark">{site.name.charAt(0).toUpperCase() || "W"}</span>{site.name}</a>
        <nav className="web-links">
          <a href="#about">About</a>
          <a href="#services">Services</a>
          {site.showItems ? <a href="#items">{site.itemsTitle}</a> : null}
          <a href="#reviews">Reviews</a>
          <a href="#contact">Contact</a>
        </nav>
        <a className="web-btn web-btn-primary" href="#contact">Get in touch</a>
      </header>
      <main id="top">
        <section className="web-hero">
          <p className="web-eyebrow">{site.typeLabel}</p>
          <h1>{site.name}</h1>
          <p className="web-tagline">{site.tagline}</p>
          <div className="web-ctas">
            <a className="web-btn web-btn-primary" href="#contact">Contact us</a>
            <a className="web-btn" href="#services">See services</a>
          </div>
        </section>
        <section id="about" className="web-section">
          <h2>About {site.name}</h2>
          <p className="web-about">{site.about}</p>
          <p className="web-sample-note">Sample content — replace this text, prices and reviews with your real business details.</p>
        </section>
        <section id="services" className="web-section">
          <h2>What we do</h2>
          <div className="web-grid">
            {site.services.map((svc) => (
              <article key={svc.title} className="web-card">
                <h3>{svc.title}</h3>
                <p>{svc.blurb}</p>
                {svc.price ? <p className="web-price">{svc.price}</p> : null}
              </article>
            ))}
          </div>
        </section>
        {site.showItems ? (
          <section id="items" className="web-section">
            <h2>{site.itemsTitle}</h2>
            <div className="web-grid">
              {site.items.map((item) => (
                <article key={item.title} className="web-card">
                  <h3>{item.title}</h3>
                  <p>{item.blurb}</p>
                  {item.price ? <p className="web-price">{item.price}</p> : null}
                </article>
              ))}
            </div>
            <p className="web-sample-note">Sample prices shown for illustration.</p>
          </section>
        ) : null}
        <section id="reviews" className="web-section">
          <h2>Kind words</h2>
          <div className="web-grid">
            {site.testimonials.map((t) => (
              <figure key={t.name} className="web-card web-quote">
                <div className="web-stars">★★★★★</div>
                <blockquote>{t.quote}</blockquote>
                <figcaption><strong>{t.name}</strong><span>{t.role}</span></figcaption>
              </figure>
            ))}
          </div>
          <p className="web-sample-note">Sample reviews — replace with real customer feedback.</p>
        </section>
        <section id="contact" className="web-section web-contact">
          <h2>Contact {site.name}</h2>
          <p>Questions, bookings or custom orders? Send a message below.</p>
          <form className="web-form" onSubmit={submit}>
            <input required placeholder="Your name" aria-label="Your name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <input type="email" placeholder="Email (optional)" aria-label="Email (optional)" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            <textarea required rows={4} placeholder="Your message" aria-label="Your message" value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} />
            <button className="web-btn web-btn-primary" type="submit">Send message</button>
          </form>
          <p className="web-sample-note">Demo form: messages stay in this browser session only — nothing is sent to a server.</p>
          {sent.length ? (
            <div className="web-sent-list">
              <h3>Messages received this session</h3>
              {sent.map((m, i) => <p key={i}><strong>{m.name}:</strong> {m.message}</p>)}
            </div>
          ) : null}
        </section>
      </main>
      <footer className="web-foot"><span>© {year} {site.name}</span><span>Sample content · Built with NEXLY</span></footer>
    </div>
  );
}
`;
}

const KIND_COMPONENT_BUILDERS: Record<Exclude<AppKind, "dashboard">, () => string> = {
  calculator: calculatorComponent,
  "landing-page": landingComponent,
  website: websiteComponent,
  portfolio: portfolioComponent,
  todo: todoComponent,
  crud: crudComponent,
  form: formComponent,
};

const KIND_CSS: Record<Exclude<AppKind, "dashboard">, string> = {
  calculator: CALCULATOR_CSS,
  "landing-page": LANDING_CSS,
  website: WEBSITE_CSS,
  portfolio: PORTFOLIO_CSS,
  todo: TODO_CSS,
  crud: CRUD_CSS,
  form: FORM_CSS,
};

function todoComponent(): string {
  return `import React, { useEffect, useMemo, useState } from "react";
import { config, initialTasks, type TodoTask } from "./data";

type Filter = "all" | "active" | "done";

export default function App() {
  const [tasks, setTasks] = useState<TodoTask[]>(() => {
    try {
      const saved = localStorage.getItem(config.storageKey);
      return saved ? (JSON.parse(saved) as TodoTask[]) : initialTasks;
    } catch {
      return initialTasks;
    }
  });
  const [draft, setDraft] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  useEffect(() => {
    try { localStorage.setItem(config.storageKey, JSON.stringify(tasks)); } catch { /* storage unavailable */ }
  }, [tasks, config.storageKey]);

  const visible = useMemo(() => tasks.filter((t) => (filter === "all" ? true : filter === "active" ? !t.done : t.done)), [tasks, filter]);
  const remaining = tasks.filter((t) => !t.done).length;
  const doneCount = tasks.length - remaining;

  const addTask = (event: React.FormEvent) => {
    event.preventDefault();
    const title = draft.trim();
    if (!title) return;
    setTasks((current) => [{ id: "todo-" + Date.now(), title, done: false }, ...current]);
    setDraft("");
  };
  const toggle = (id: string) => setTasks((current) => current.map((t) => (t.id === id ? { ...t, done: !t.done } : t)));
  const remove = (id: string) => setTasks((current) => current.filter((t) => t.id !== id));

  return (
    <main className="todo-shell">
      <div className="todo-wrap">
        <header className="todo-head">
          <span className="todo-mark">{config.name.charAt(0).toUpperCase() || "T"}</span>
          <div><h1>{config.name}</h1><p>{remaining} {remaining === 1 ? "task" : "tasks"} left</p></div>
        </header>
        <section className="todo-card">
          <form className="todo-add" onSubmit={addTask}>
            <input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="What needs doing?" aria-label="New task" />
            <button type="submit">Add task</button>
          </form>
          <div className="todo-filters">
            {(["all", "active", "done"] as Filter[]).map((f) => (
              <button key={f} type="button" className={filter === f ? "active" : ""} onClick={() => setFilter(f)}>{f === "all" ? "All" : f === "active" ? "Active" : "Completed"}</button>
            ))}
          </div>
          {visible.length === 0 ? (
            <p className="todo-empty">{filter === "done" ? "Nothing completed yet." : "No tasks here. Add one above."}</p>
          ) : (
            <ul className="todo-list">
              {visible.map((task) => (
                <li key={task.id} className="todo-item">
                  <input type="checkbox" checked={task.done} onChange={() => toggle(task.id)} aria-label={"Mark task: " + task.title} />
                  <span className={"todo-title" + (task.done ? " done" : "")}>{task.title}</span>
                  <button type="button" className="todo-delete" onClick={() => remove(task.id)} aria-label={"Delete task: " + task.title}>Delete</button>
                </li>
              ))}
            </ul>
          )}
          <div className="todo-foot">
            <span>{remaining} remaining · {doneCount} completed</span>
            {doneCount > 0 && <button type="button" className="todo-clear" onClick={() => setTasks((c) => c.filter((t) => !t.done))}>Clear completed</button>}
          </div>
        </section>
      </div>
    </main>
  );
}
`;
}

function crudComponent(): string {
  return `import React, { useEffect, useMemo, useState } from "react";
import { config, initialRecords, type CrudRecord } from "./data";

const STATUSES = ["Active", "Completed", "On Hold"];

export default function App() {
  const [records, setRecords] = useState<CrudRecord[]>(() => {
    try {
      const saved = localStorage.getItem(config.storageKey);
      return saved ? (JSON.parse(saved) as CrudRecord[]) : initialRecords;
    } catch {
      return initialRecords;
    }
  });
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [form, setForm] = useState({ title: "", category: "General", status: "Active", value: "", description: "" });
  const [editingId, setEditingId] = useState<string | null>(null);

  useEffect(() => {
    try { localStorage.setItem(config.storageKey, JSON.stringify(records)); } catch { /* storage unavailable */ }
  }, [records, config.storageKey]);

  const visible = useMemo(() => records.filter((r) => (statusFilter === "All" || r.status === statusFilter) && (r.title + " " + r.description + " " + r.category).toLowerCase().includes(query.toLowerCase())), [records, query, statusFilter]);
  const totalValue = records.reduce((sum, r) => sum + Number(r.value || 0), 0);
  const activeCount = records.filter((r) => r.status === "Active").length;

  const resetForm = () => { setForm({ title: "", category: "General", status: "Active", value: "", description: "" }); setEditingId(null); };
  const save = (event: React.FormEvent) => {
    event.preventDefault();
    const title = form.title.trim();
    if (!title) return;
    const value = Number(form.value) || 0;
    if (editingId) {
      setRecords((c) => c.map((r) => (r.id === editingId ? { ...r, title, category: form.category, status: form.status, value, description: form.description.trim() } : r)));
    } else {
      setRecords((c) => [{ id: "rec-" + Date.now(), title, category: form.category, status: form.status, value, description: form.description.trim(), createdAt: new Date().toISOString().slice(0, 10) }, ...c]);
    }
    resetForm();
  };
  const startEdit = (record: CrudRecord) => { setEditingId(record.id); setForm({ title: record.title, category: record.category, status: record.status, value: String(record.value), description: record.description }); };
  const toggleStatus = (id: string) => setRecords((c) => c.map((r) => (r.id === id ? { ...r, status: r.status === "Active" ? "Completed" : "Active" } : r)));

  return (
    <main className="crud-shell">
      <div className="crud-wrap">
        <header className="crud-head">
          <span className="crud-mark">{config.name.charAt(0).toUpperCase() || "R"}</span>
          <div><h1>{config.name}</h1><p>{config.description}</p></div>
        </header>
        <section className="crud-stats">
          <div className="crud-stat"><span>Total records</span><strong>{records.length}</strong></div>
          <div className="crud-stat"><span>Active</span><strong>{activeCount}</strong></div>
          <div className="crud-stat"><span>Total value</span><strong>{"$" + totalValue.toLocaleString()}</strong></div>
        </section>
        <section className="crud-card">
          <p className="crud-sample-note">Sample records below — placeholders showing the layout. Edit or delete them.</p>
          <div className="crud-toolbar">
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search records..." aria-label="Search records" />
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label="Filter by status">
              <option>All</option>
              {STATUSES.map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>
          {visible.length === 0 ? (
            <p className="crud-empty">No records match. Add one below.</p>
          ) : (
            <div className="crud-table-wrap">
              <table className="crud-table">
                <thead><tr><th>Title</th><th>Category</th><th>Status</th><th>Value</th><th>Created</th><th>Actions</th></tr></thead>
                <tbody>
                  {visible.map((r) => (
                    <tr key={r.id}>
                      <td><strong>{r.title}</strong>{r.description && <div style={{ color: "#71839a", fontSize: 12 }}>{r.description}</div>}</td>
                      <td>{r.category}</td>
                      <td><span className={"crud-status" + (r.status === "Completed" ? " completed" : "")}>{r.status}</span></td>
                      <td>{"$" + Number(r.value || 0).toLocaleString()}</td>
                      <td>{r.createdAt}</td>
                      <td className="crud-actions">
                        <button type="button" onClick={() => startEdit(r)}>Edit</button>
                        <button type="button" onClick={() => toggleStatus(r.id)}>{r.status === "Active" ? "Complete" : "Reopen"}</button>
                        <button type="button" className="danger" onClick={() => setRecords((c) => c.filter((x) => x.id !== r.id))}>Delete</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <form className="crud-form" onSubmit={save}>
            <h2 style={{ margin: 0, fontSize: 17 }} className="wide">{editingId ? "Edit record" : "Add a record"}</h2>
            <label>Title<input required value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="Record title" /></label>
            <label>Category<input value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} /></label>
            <label>Status<select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select></label>
            <label>Value ($)<input type="number" min="0" step="any" value={form.value} onChange={(event) => setForm({ ...form, value: event.target.value })} /></label>
            <label className="wide">Description<textarea rows={2} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
            <div className="crud-form-buttons wide">
              <button type="submit" className="crud-btn">{editingId ? "Save changes" : "Add record"}</button>
              {editingId && <button type="button" className="crud-btn crud-btn-ghost" onClick={resetForm}>Cancel</button>}
            </div>
          </form>
        </section>
      </div>
    </main>
  );
}
`;
}

function formComponent(): string {
  return `import React, { useEffect, useState } from "react";
import { config } from "./data";

type Submission = { id: string; name: string; email: string; topic: string; message: string; createdAt: string };

export default function App() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [topic, setTopic] = useState(config.topics[0] || "General question");
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState<{ name?: string; email?: string; message?: string }>({});
  const [sent, setSent] = useState(false);
  const [submissions, setSubmissions] = useState<Submission[]>(() => {
    try {
      const saved = localStorage.getItem(config.storageKey);
      return saved ? (JSON.parse(saved) as Submission[]) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try { localStorage.setItem(config.storageKey, JSON.stringify(submissions)); } catch { /* storage unavailable */ }
  }, [submissions, config.storageKey]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const next: { name?: string; email?: string; message?: string } = {};
    if (name.trim().length < 2) next.name = "Please enter your name.";
    if (!/^\\S+@\\S+\\.\\S+$/.test(email.trim())) next.email = "Please enter a valid email address.";
    if (message.trim().length < 10) next.message = "Please add a few more details (at least 10 characters).";
    setErrors(next);
    if (Object.keys(next).length > 0) { setSent(false); return; }
    setSubmissions((current) => [{ id: "sub-" + Date.now(), name: name.trim(), email: email.trim(), topic, message: message.trim(), createdAt: new Date().toISOString().slice(0, 10) }, ...current]);
    setName(""); setEmail(""); setMessage(""); setSent(true);
  };

  return (
    <main className="form-shell">
      <div className="form-wrap">
        <header className="form-head">
          <span className="form-mark">{config.name.charAt(0).toUpperCase() || "F"}</span>
          <div><h1>{config.name}</h1><p>{config.description}</p></div>
        </header>
        <section className="form-card">
          {sent && <p className="form-success">Thanks — noted. (Demo form: messages are saved only in this browser.)</p>}
          <form className="form-grid" onSubmit={submit} noValidate>
            <div className="form-field">
              <label htmlFor="f-name">Your name</label>
              <input id="f-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Jane Cooper" />
              {errors.name && <p className="form-error">{errors.name}</p>}
            </div>
            <div className="form-field">
              <label htmlFor="f-email">Email</label>
              <input id="f-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="jane@example.com" />
              {errors.email && <p className="form-error">{errors.email}</p>}
            </div>
            <div className="form-field">
              <label htmlFor="f-topic">Topic</label>
              <select id="f-topic" value={topic} onChange={(event) => setTopic(event.target.value)}>
                {config.topics.map((t) => <option key={t}>{t}</option>)}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="f-message">Message</label>
              <textarea id="f-message" rows={4} value={message} onChange={(event) => setMessage(event.target.value)} placeholder="How can we help?" />
              {errors.message && <p className="form-error">{errors.message}</p>}
            </div>
            <div><button type="submit" className="form-submit">Send message</button></div>
          </form>
          <section className="form-list">
            <h2>Received messages ({submissions.length})</h2>
            {submissions.length === 0 ? (
              <p className="form-empty">No messages yet — send the first one above.</p>
            ) : (
              submissions.map((s) => (
                <article key={s.id} className="form-submission">
                  <div className="form-submission-main">
                    <strong>{s.name}</strong>
                    <p>{s.email} · {s.topic} · {s.createdAt}</p>
                    <p>{s.message}</p>
                  </div>
                  <button type="button" onClick={() => setSubmissions((c) => c.filter((x) => x.id !== s.id))}>Delete</button>
                </article>
              ))
            )}
          </section>
        </section>
      </div>
    </main>
  );
}
`;
}

const HTML_CALC_EVALUATOR = `function evaluateExpression(expr) {
  const normalized = expr.replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-").replace(/,/g, "").replace(/\\s+/g, "");
  if (!normalized || !/^[0-9+\\-*/.()]+$/.test(normalized)) return "Error";
  let pos = 0;
  const peek = () => normalized[pos] || "";
  const parseNumber = () => {
    const start = pos;
    let dots = 0;
    while (pos < normalized.length && /[0-9.]/.test(normalized[pos])) {
      if (normalized[pos] === ".") dots += 1;
      pos += 1;
    }
    if (pos === start || dots > 1) throw new Error("bad number");
    const value = Number(normalized.slice(start, pos));
    if (!Number.isFinite(value)) throw new Error("bad number");
    return value;
  };
  const parseFactor = () => {
    if (peek() === "(") {
      pos += 1;
      const value = parseExpression();
      if (peek() !== ")") throw new Error("missing closing paren");
      pos += 1;
      return value;
    }
    if (peek() === "-") { pos += 1; return -parseFactor(); }
    if (peek() === "+") { pos += 1; return parseFactor(); }
    return parseNumber();
  };
  const parseTerm = () => {
    let value = parseFactor();
    while (peek() === "*" || peek() === "/") {
      const op = normalized[pos];
      pos += 1;
      const rhs = parseFactor();
      if (op === "*") value *= rhs;
      else {
        if (rhs === 0) throw new Error("divide by zero");
        value /= rhs;
      }
    }
    return value;
  };
  const parseExpression = () => {
    let value = parseTerm();
    while (peek() === "+" || peek() === "-") {
      const op = normalized[pos];
      pos += 1;
      const rhs = parseTerm();
      value = op === "+" ? value + rhs : value - rhs;
    }
    return value;
  };
  try {
    const value = parseExpression();
    if (pos !== normalized.length || !Number.isFinite(value)) return "Error";
    return String(Math.round(value * 10000000000) / 10000000000);
  } catch {
    return "Error";
  }
}
`;

const HTML_ESC_JS = "const esc = (text) => String(text).replace(/[&<>\"']/g, (ch) => ({ \"&\": \"&amp;\", \"<\": \"&lt;\", \">\": \"&gt;\", '\"': \"&quot;\", \"'\": \"&#39;\" }[ch]));\n";

function htmlKindContent(kind: Exclude<AppKind, "dashboard">, input: { name: string; description: string }, slug: string, spec: SpecObject): { html: string; js: string } {
  const name = escapeHtml(input.name);
  const desc = escapeHtml(input.description);
  const head = (title: string) => "<!doctype html><html lang=\"en\"><head><meta charset=\"UTF-8\"/><meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\"/><title>" + escapeHtml(title) + "</title><link rel=\"stylesheet\" href=\"styles.css\"/></head><body>";
  const foot = "<script src=\"app.js\"></script></body></html>";
  const storageKey = JSON.stringify("nexly:" + slug + ":" + kind);

  if (kind === "calculator") {
    const html = head(input.name) +
      "<main class=\"calc-shell\"><section class=\"calc-card\" aria-label=\"Calculator\">" +
      "<header class=\"calc-head\"><div class=\"calc-brand\"><span class=\"calc-mark\" id=\"calc-mark\">C</span><div><strong id=\"calc-name\"></strong><small>Calculator</small></div></div><span class=\"calc-badge\">Live</span></header>" +
      "<div class=\"calc-expression\" id=\"calc-expression\">&nbsp;</div>" +
      "<output class=\"calc-display\" id=\"calc-display\" aria-live=\"polite\">0</output>" +
      "<div class=\"calc-keys\" id=\"calc-keys\"></div>" +
      "<p class=\"calc-hint\">Keyboard works too — numbers, + - * /, Enter for equals, Esc to clear.</p>" +
      "<section class=\"calc-history\" id=\"calc-history-wrap\" style=\"display:none\"><h2>Recent calculations</h2><ul id=\"calc-history\"></ul><button type=\"button\" class=\"calc-clear-history\" id=\"calc-clear-history\">Clear history</button></section>" +
      "</section></main>" + foot;
    const js = "const STORAGE_KEY = " + storageKey + ";\n" +
      "const APP_NAME = " + JSON.stringify(input.name) + ";\n" +
      "const KEYS = [\"C\", \"(\", \")\", \"÷\", \"7\", \"8\", \"9\", \"×\", \"4\", \"5\", \"6\", \"−\", \"1\", \"2\", \"3\", \"+\", \"⌫\", \"0\", \".\", \"=\"];\n" +
      "let display = \"0\";\nlet expression = \"\";\nlet justEvaluated = false;\n" +
      "let history = [];\ntry { history = JSON.parse(localStorage.getItem(STORAGE_KEY) || \"[]\"); } catch { history = []; }\n" +
      "const displayEl = document.getElementById(\"calc-display\");\nconst expressionEl = document.getElementById(\"calc-expression\");\n" +
      "document.getElementById(\"calc-name\").textContent = APP_NAME;\n" +
      "document.getElementById(\"calc-mark\").textContent = (APP_NAME.charAt(0) || \"C\").toUpperCase();\n" +
      HTML_CALC_EVALUATOR +
      "function renderHistory() {\n" +
      "  const wrap = document.getElementById(\"calc-history-wrap\");\n  const list = document.getElementById(\"calc-history\");\n" +
      "  wrap.style.display = history.length ? \"block\" : \"none\";\n" +
      "  list.innerHTML = history.map((h) => \"<li><span>\" + esc(h.expression) + \" =</span><strong>\" + esc(h.result) + \"</strong></li>\").join(\"\");\n" +
      "}\n" +
      "function persistHistory() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(history)); } catch {} }\n" +
      "function render() { displayEl.textContent = display; expressionEl.textContent = expression || \" \"; }\n" +
      "function press(key) {\n" +
      "  if (key === \"C\") { display = \"0\"; expression = \"\"; justEvaluated = false; render(); return; }\n" +
      "  if (key === \"⌫\") { display = display.length <= 1 || display === \"Error\" ? \"0\" : display.slice(0, -1); justEvaluated = false; render(); return; }\n" +
      "  if (key === \"=\") { const result = evaluateExpression(display); if (result !== \"Error\") { expression = display; history = [{ expression: display, result }].concat(history).slice(0, 8); persistHistory(); renderHistory(); } display = result; justEvaluated = true; render(); return; }\n" +
      "  const isDigit = /[0-9.]/.test(key);\n" +
      "  if (display === \"Error\") display = isDigit ? key : \"0\";\n" +
      "  else if (justEvaluated) display = isDigit ? key : display + key;\n" +
      "  else if (display === \"0\") display = key === \".\" ? \"0.\" : isDigit ? key : key === \"(\" ? \"(\" : display + key;\n" +
      "  else display = display + key;\n" +
      "  justEvaluated = false; render();\n" +
      "}\n" +
      "const keysEl = document.getElementById(\"calc-keys\");\n" +
      "KEYS.forEach((key) => { const btn = document.createElement(\"button\"); btn.type = \"button\"; btn.textContent = key; btn.className = \"calc-key\" + (key === \"=\" ? \" calc-eq\" : key === \"C\" ? \" calc-clear\" : \"÷×−+\".includes(key) ? \" calc-op\" : \"\"); btn.onclick = () => press(key); keysEl.appendChild(btn); });\n" +
      "document.getElementById(\"calc-clear-history\").onclick = () => { history = []; persistHistory(); renderHistory(); };\n" +
      "window.addEventListener(\"keydown\", (event) => { const k = event.key; if (/^[0-9.]$/.test(k)) press(k); else if (k === \"+\") press(\"+\"); else if (k === \"-\") press(\"−\"); else if (k === \"*\") press(\"×\"); else if (k === \"/\") { event.preventDefault(); press(\"÷\"); } else if (k === \"(\" || k === \")\") press(k); else if (k === \"Enter\" || k === \"=\") { event.preventDefault(); press(\"=\"); } else if (k === \"Backspace\") press(\"⌫\"); else if (k === \"Escape\") press(\"C\"); });\n" +
      "renderHistory(); render();\n" + HTML_ESC_JS;
    return { html, js };
  }

  if (kind === "todo") {
    const html = head(input.name) +
      "<main class=\"todo-shell\"><div class=\"todo-wrap\">" +
      "<header class=\"todo-head\"><span class=\"todo-mark\" id=\"todo-mark\">T</span><div><h1>" + name + "</h1><p id=\"todo-count-line\"></p></div></header>" +
      "<section class=\"todo-card\">" +
      "<form class=\"todo-add\" id=\"todo-form\"><input id=\"todo-input\" placeholder=\"What needs doing?\" aria-label=\"New task\"/><button type=\"submit\">Add task</button></form>" +
      "<div class=\"todo-filters\"><button type=\"button\" data-filter=\"all\" class=\"active\">All</button><button type=\"button\" data-filter=\"active\">Active</button><button type=\"button\" data-filter=\"done\">Completed</button></div>" +
      "<ul class=\"todo-list\" id=\"todo-list\"></ul><p class=\"todo-empty\" id=\"todo-empty\" style=\"display:none\"></p>" +
      "<div class=\"todo-foot\"><span id=\"todo-foot-count\"></span><button type=\"button\" class=\"todo-clear\" id=\"todo-clear\" style=\"display:none\">Clear completed</button></div>" +
      "</section></div></main>" + foot;
    const initialTasks = KIND_TODO_SEEDS;
    const js = "const STORAGE_KEY = " + storageKey + ";\n" +
      "const APP_NAME = " + JSON.stringify(input.name) + ";\n" +
      "const INITIAL_TASKS = " + JSON.stringify(initialTasks) + ";\n" +
      "let tasks = INITIAL_TASKS;\ntry { const saved = localStorage.getItem(STORAGE_KEY); if (saved) tasks = JSON.parse(saved); } catch {}\n" +
      "let filter = \"all\";\n" +
      HTML_ESC_JS +
      "document.getElementById(\"todo-mark\").textContent = (APP_NAME.charAt(0) || \"T\").toUpperCase();\n" +
      "function persist() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks)); } catch {} }\n" +
      "function render() {\n" +
      "  const visible = tasks.filter((t) => filter === \"all\" ? true : filter === \"active\" ? !t.done : t.done);\n" +
      "  const remaining = tasks.filter((t) => !t.done).length;\n" +
      "  const doneCount = tasks.length - remaining;\n" +
      "  document.getElementById(\"todo-count-line\").textContent = remaining + (remaining === 1 ? \" task\" : \" tasks\") + \" left\";\n" +
      "  document.getElementById(\"todo-foot-count\").textContent = remaining + \" remaining · \" + doneCount + \" completed\";\n" +
      "  document.getElementById(\"todo-clear\").style.display = doneCount > 0 ? \"inline\" : \"none\";\n" +
      "  const list = document.getElementById(\"todo-list\");\n" +
      "  const empty = document.getElementById(\"todo-empty\");\n" +
      "  empty.style.display = visible.length ? \"none\" : \"block\";\n" +
      "  empty.textContent = filter === \"done\" ? \"Nothing completed yet.\" : \"No tasks here. Add one above.\";\n" +
      "  list.innerHTML = visible.map((t) => \"<li class=\\\"todo-item\\\"><input type=\\\"checkbox\\\" data-toggle=\\\"\" + esc(t.id) + \"\\\"\" + (t.done ? \" checked\" : \"\") + \" aria-label=\\\"Mark task\\\"/><span class=\\\"todo-title\" + (t.done ? \" done\" : \"\") + \"\\\">\" + esc(t.title) + \"</span><button type=\\\"button\\\" class=\\\"todo-delete\\\" data-delete=\\\"\" + esc(t.id) + \"\\\">Delete</button></li>\").join(\"\");\n" +
      "  list.querySelectorAll(\"[data-toggle]\").forEach((box) => { box.onchange = () => { const id = box.getAttribute(\"data-toggle\"); tasks = tasks.map((t) => t.id === id ? { ...t, done: !t.done } : t); persist(); render(); }; });\n" +
      "  list.querySelectorAll(\"[data-delete]\").forEach((btn) => { btn.onclick = () => { const id = btn.getAttribute(\"data-delete\"); tasks = tasks.filter((t) => t.id !== id); persist(); render(); }; });\n" +
      "}\n" +
      "document.getElementById(\"todo-form\").onsubmit = (event) => { event.preventDefault(); const input = document.getElementById(\"todo-input\"); const title = input.value.trim(); if (!title) return; tasks.unshift({ id: \"todo-\" + Date.now(), title, done: false }); input.value = \"\"; persist(); render(); };\n" +
      "document.querySelectorAll(\"[data-filter]\").forEach((btn) => { btn.onclick = () => { filter = btn.getAttribute(\"data-filter\"); document.querySelectorAll(\"[data-filter]\").forEach((b) => b.classList.toggle(\"active\", b === btn)); render(); }; });\n" +
      "document.getElementById(\"todo-clear\").onclick = () => { tasks = tasks.filter((t) => !t.done); persist(); render(); };\n" +
      "render();\n";
    return { html, js };
  }

  if (kind === "crud") {
    const html = head(input.name) +
      "<main class=\"crud-shell\"><div class=\"crud-wrap\">" +
      "<header class=\"crud-head\"><span class=\"crud-mark\" id=\"crud-mark\">R</span><div><h1>" + name + "</h1><p>" + desc + "</p></div></header>" +
      "<section class=\"crud-stats\"><div class=\"crud-stat\"><span>Total records</span><strong id=\"crud-stat-total\">0</strong></div><div class=\"crud-stat\"><span>Active</span><strong id=\"crud-stat-active\">0</strong></div><div class=\"crud-stat\"><span>Total value</span><strong id=\"crud-stat-value\">$0</strong></div></section>" +
      "<section class=\"crud-card\">" +
      "<p class=\"crud-sample-note\">Sample records below — placeholders showing the layout. Edit or delete them.</p>" +
      "<div class=\"crud-toolbar\"><input id=\"crud-search\" placeholder=\"Search records...\" aria-label=\"Search records\"/><select id=\"crud-filter\" aria-label=\"Filter by status\"><option>All</option><option>Active</option><option>Completed</option><option>On Hold</option></select></div>" +
      "<div class=\"crud-table-wrap\"><table class=\"crud-table\"><thead><tr><th>Title</th><th>Category</th><th>Status</th><th>Value</th><th>Created</th><th>Actions</th></tr></thead><tbody id=\"crud-rows\"></tbody></table></div>" +
      "<p class=\"crud-empty\" id=\"crud-empty\" style=\"display:none\">No records match. Add one below.</p>" +
      "<form class=\"crud-form\" id=\"crud-form\"><h2 style=\"margin:0;font-size:17px\" class=\"wide\" id=\"crud-form-title\">Add a record</h2>" +
      "<label>Title<input required name=\"title\" placeholder=\"Record title\"/></label>" +
      "<label>Category<input name=\"category\" value=\"General\"/></label>" +
      "<label>Status<select name=\"status\"><option>Active</option><option>Completed</option><option>On Hold</option></select></label>" +
      "<label>Value ($)<input name=\"value\" type=\"number\" min=\"0\" step=\"any\"/></label>" +
      "<label class=\"wide\">Description<textarea name=\"description\" rows=\"2\"></textarea></label>" +
      "<input type=\"hidden\" name=\"id\"/>" +
      "<div class=\"crud-form-buttons wide\"><button type=\"submit\" class=\"crud-btn\" id=\"crud-submit\">Add record</button><button type=\"button\" class=\"crud-btn crud-btn-ghost\" id=\"crud-cancel\" style=\"display:none\">Cancel</button></div>" +
      "</form></section></div></main>" + foot;
    const js = "const STORAGE_KEY = " + storageKey + ";\n" +
      "const APP_NAME = " + JSON.stringify(input.name) + ";\n" +
      "const INITIAL_RECORDS = " + JSON.stringify(generateSeedItems(spec)) + ";\n" +
      "let records = INITIAL_RECORDS;\ntry { const saved = localStorage.getItem(STORAGE_KEY); if (saved) records = JSON.parse(saved); } catch {}\n" +
      HTML_ESC_JS +
      "document.getElementById(\"crud-mark\").textContent = (APP_NAME.charAt(0) || \"R\").toUpperCase();\n" +
      "function persist() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(records)); } catch {} }\n" +
      "function render() {\n" +
      "  const query = document.getElementById(\"crud-search\").value.toLowerCase();\n" +
      "  const statusFilter = document.getElementById(\"crud-filter\").value;\n" +
      "  const visible = records.filter((r) => (statusFilter === \"All\" || r.status === statusFilter) && (r.title + \" \" + r.description + \" \" + r.category).toLowerCase().includes(query));\n" +
      "  document.getElementById(\"crud-stat-total\").textContent = records.length;\n" +
      "  document.getElementById(\"crud-stat-active\").textContent = records.filter((r) => r.status === \"Active\").length;\n" +
      "  document.getElementById(\"crud-stat-value\").textContent = \"$\" + records.reduce((sum, r) => sum + Number(r.value || 0), 0).toLocaleString();\n" +
      "  document.getElementById(\"crud-empty\").style.display = visible.length ? \"none\" : \"block\";\n" +
      "  document.getElementById(\"crud-rows\").innerHTML = visible.map((r) => \"<tr><td><strong>\" + esc(r.title) + \"</strong>\" + (r.description ? \"<div style=\\\"color:#71839a;font-size:12px\\\">\" + esc(r.description) + \"</div>\" : \"\") + \"</td><td>\" + esc(r.category) + \"</td><td><span class=\\\"crud-status\" + (r.status === \"Completed\" ? \" completed\" : \"\") + \"\\\">\" + esc(r.status) + \"</span></td><td>$\" + Number(r.value || 0).toLocaleString() + \"</td><td>\" + esc(r.createdAt) + \"</td><td class=\\\"crud-actions\\\"><button type=\\\"button\\\" data-edit=\\\"\" + esc(r.id) + \"\\\">Edit</button><button type=\\\"button\\\" data-toggle=\\\"\" + esc(r.id) + \"\\\">\" + (r.status === \"Active\" ? \"Complete\" : \"Reopen\") + \"</button><button type=\\\"button\\\" class=\\\"danger\\\" data-delete=\\\"\" + esc(r.id) + \"\\\">Delete</button></td></tr>\").join(\"\");\n" +
      "  document.querySelectorAll(\"[data-edit]\").forEach((btn) => { btn.onclick = () => startEdit(btn.getAttribute(\"data-edit\")); });\n" +
      "  document.querySelectorAll(\"[data-toggle]\").forEach((btn) => { btn.onclick = () => { const id = btn.getAttribute(\"data-toggle\"); records = records.map((r) => r.id === id ? { ...r, status: r.status === \"Active\" ? \"Completed\" : \"Active\" } : r); persist(); render(); }; });\n" +
      "  document.querySelectorAll(\"[data-delete]\").forEach((btn) => { btn.onclick = () => { const id = btn.getAttribute(\"data-delete\"); records = records.filter((r) => r.id !== id); persist(); render(); }; });\n" +
      "}\n" +
      "function resetForm() { const f = document.getElementById(\"crud-form\"); f.reset(); f.elements.id.value = \"\"; document.getElementById(\"crud-form-title\").textContent = \"Add a record\"; document.getElementById(\"crud-submit\").textContent = \"Add record\"; document.getElementById(\"crud-cancel\").style.display = \"none\"; }\n" +
      "function startEdit(id) { const r = records.find((x) => x.id === id); if (!r) return; const f = document.getElementById(\"crud-form\"); f.elements.title.value = r.title; f.elements.category.value = r.category; f.elements.status.value = r.status; f.elements.value.value = r.value; f.elements.description.value = r.description; f.elements.id.value = r.id; document.getElementById(\"crud-form-title\").textContent = \"Edit record\"; document.getElementById(\"crud-submit\").textContent = \"Save changes\"; document.getElementById(\"crud-cancel\").style.display = \"inline-block\"; }\n" +
      "document.getElementById(\"crud-search\").oninput = render;\n" +
      "document.getElementById(\"crud-filter\").onchange = render;\n" +
      "document.getElementById(\"crud-cancel\").onclick = resetForm;\n" +
      "document.getElementById(\"crud-form\").onsubmit = (event) => { event.preventDefault(); const f = event.target; const title = f.elements.title.value.trim(); if (!title) return; const payload = { title, category: f.elements.category.value || \"General\", status: f.elements.status.value, value: Number(f.elements.value.value) || 0, description: f.elements.description.value.trim() }; const id = f.elements.id.value; if (id) { records = records.map((r) => r.id === id ? { ...r, ...payload } : r); } else { records.unshift({ id: \"rec-\" + Date.now(), ...payload, createdAt: new Date().toISOString().slice(0, 10) }); } persist(); resetForm(); render(); };\n" +
      "render();\n";
    return { html, js };
  }

  if (kind === "form") {
    const topics = ["General question", "Support", "Sales", "Feedback"];
    const html = head(input.name) +
      "<main class=\"form-shell\"><div class=\"form-wrap\">" +
      "<header class=\"form-head\"><span class=\"form-mark\" id=\"form-mark\">F</span><div><h1>" + name + "</h1><p>" + desc + "</p></div></header>" +
      "<section class=\"form-card\">" +
      "<p class=\"form-success\" id=\"form-success\" style=\"display:none\">Thanks — noted. (Demo form: messages are saved only in this browser.)</p>" +
      "<form class=\"form-grid\" id=\"contact-form\" novalidate>" +
      "<div class=\"form-field\"><label for=\"f-name\">Your name</label><input id=\"f-name\" placeholder=\"Jane Cooper\"/><p class=\"form-error\" id=\"err-name\" style=\"display:none\"></p></div>" +
      "<div class=\"form-field\"><label for=\"f-email\">Email</label><input id=\"f-email\" type=\"email\" placeholder=\"jane@example.com\"/><p class=\"form-error\" id=\"err-email\" style=\"display:none\"></p></div>" +
      "<div class=\"form-field\"><label for=\"f-topic\">Topic</label><select id=\"f-topic\">" + topics.map((t) => "<option>" + escapeHtml(t) + "</option>").join("") + "</select></div>" +
      "<div class=\"form-field\"><label for=\"f-message\">Message</label><textarea id=\"f-message\" rows=\"4\" placeholder=\"How can we help?\"></textarea><p class=\"form-error\" id=\"err-message\" style=\"display:none\"></p></div>" +
      "<div><button type=\"submit\" class=\"form-submit\">Send message</button></div>" +
      "</form>" +
      "<section class=\"form-list\"><h2 id=\"form-list-title\">Received messages (0)</h2><div id=\"form-list\"></div></section>" +
      "</section></div></main>" + foot;
    const js = "const STORAGE_KEY = " + storageKey + ";\n" +
      "const APP_NAME = " + JSON.stringify(input.name) + ";\n" +
      "let submissions = [];\ntry { submissions = JSON.parse(localStorage.getItem(STORAGE_KEY) || \"[]\"); } catch { submissions = []; }\n" +
      HTML_ESC_JS +
      "document.getElementById(\"form-mark\").textContent = (APP_NAME.charAt(0) || \"F\").toUpperCase();\n" +
      "function persist() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(submissions)); } catch {} }\n" +
      "function setError(id, text) { const el = document.getElementById(id); el.textContent = text; el.style.display = text ? \"block\" : \"none\"; }\n" +
      "function render() {\n" +
      "  document.getElementById(\"form-list-title\").textContent = \"Received messages (\" + submissions.length + \")\";\n" +
      "  const list = document.getElementById(\"form-list\");\n" +
      "  list.innerHTML = submissions.length ? submissions.map((s) => \"<article class=\\\"form-submission\\\"><div class=\\\"form-submission-main\\\"><strong>\" + esc(s.name) + \"</strong><p>\" + esc(s.email) + \" · \" + esc(s.topic) + \" · \" + esc(s.createdAt) + \"</p><p>\" + esc(s.message) + \"</p></div><button type=\\\"button\\\" data-delete=\\\"\" + esc(s.id) + \"\\\">Delete</button></article>\").join(\"\") : \"<p class=\\\"form-empty\\\">No messages yet — send the first one above.</p>\";\n" +
      "  list.querySelectorAll(\"[data-delete]\").forEach((btn) => { btn.onclick = () => { submissions = submissions.filter((x) => x.id !== btn.getAttribute(\"data-delete\")); persist(); render(); }; });\n" +
      "}\n" +
      "document.getElementById(\"contact-form\").onsubmit = (event) => {\n" +
      "  event.preventDefault();\n" +
      "  const nameVal = document.getElementById(\"f-name\").value.trim();\n" +
      "  const emailVal = document.getElementById(\"f-email\").value.trim();\n" +
      "  const topicVal = document.getElementById(\"f-topic\").value;\n" +
      "  const messageVal = document.getElementById(\"f-message\").value.trim();\n" +
      "  let valid = true;\n" +
      "  if (nameVal.length < 2) { setError(\"err-name\", \"Please enter your name.\"); valid = false; } else setError(\"err-name\", \"\");\n" +
      "  if (!/^\\S+@\\S+\\.\\S+$/.test(emailVal)) { setError(\"err-email\", \"Please enter a valid email address.\"); valid = false; } else setError(\"err-email\", \"\");\n" +
      "  if (messageVal.length < 10) { setError(\"err-message\", \"Please add a few more details (at least 10 characters).\"); valid = false; } else setError(\"err-message\", \"\");\n" +
      "  document.getElementById(\"form-success\").style.display = \"none\";\n" +
      "  if (!valid) return;\n" +
      "  submissions.unshift({ id: \"sub-\" + Date.now(), name: nameVal, email: emailVal, topic: topicVal, message: messageVal, createdAt: new Date().toISOString().slice(0, 10) });\n" +
      "  persist(); render();\n" +
      "  document.getElementById(\"f-name\").value = \"\"; document.getElementById(\"f-email\").value = \"\"; document.getElementById(\"f-message\").value = \"\";\n" +
      "  document.getElementById(\"form-success\").style.display = \"block\";\n" +
      "};\n" +
      "render();\n";
    return { html, js };
  }

  if (kind === "landing-page") {
    const firstSentence = escapeHtml((input.description.split(".")[0] || input.description).trim());
    const featureCards = spec.coreFeatures.map((f, i) => "<article class=\"land-card\"><span class=\"land-num\">0" + (i + 1) + "</span><h3>" + escapeHtml(f) + "</h3><p>Everything you need, built in from day one.</p></article>").join("");
    const html = head(input.name) +
      "<div class=\"land-shell\">" +
      "<header class=\"land-nav\"><a class=\"land-brand\" href=\"#top\"><span class=\"land-mark\">" + escapeHtml(input.name.charAt(0).toUpperCase() || "N") + "</span>" + name + "</a><nav><a href=\"#features\">Features</a><a href=\"#pricing\">Pricing</a><a href=\"#contact\">Contact</a></nav><a class=\"land-btn\" href=\"#pricing\">Get started</a></header>" +
      "<main id=\"top\">" +
      "<section class=\"land-hero\"><p class=\"land-eyebrow\">● Welcome to " + name + "</p><h1>" + name + " — " + firstSentence + "</h1><p class=\"land-sub\">" + desc + "</p><div class=\"land-ctas\"><a class=\"land-btn land-btn-primary\" href=\"#pricing\">See pricing</a><a class=\"land-btn\" href=\"#features\">Explore features</a></div></section>" +
      "<section id=\"features\" class=\"land-section\"><h2>Features</h2><div class=\"land-grid\">" + featureCards + "</div></section>" +
      "<section id=\"pricing\" class=\"land-section\"><h2>Pricing</h2><p class=\"land-section-sub\">Simple plans that grow with you. Cancel anytime.</p><div class=\"land-grid\">" +
      "<article class=\"land-card\"><h3>Starter</h3><p class=\"land-price\">$0<span>/mo</span></p><p>For trying things out</p><ul><li>Core features</li><li>Community support</li><li>1 project</li></ul></article>" +
      "<article class=\"land-card land-featured\"><span class=\"land-pop\">Most popular</span><h3>Pro</h3><p class=\"land-price\">$12<span>/mo</span></p><p>For growing teams</p><ul><li>Everything in Starter</li><li>Priority support</li><li>Unlimited projects</li></ul></article>" +
      "<article class=\"land-card\"><h3>Team</h3><p class=\"land-price\">$29<span>/mo</span></p><p>For companies</p><ul><li>Everything in Pro</li><li>SSO and audit logs</li><li>Dedicated manager</li></ul></article>" +
      "</div><p class=\"land-sample-note\">Sample plans — replace prices and features with your own.</p></section>" +
      "<section id=\"contact\" class=\"land-section land-contact\"><h2>Talk to us</h2><p>" + desc + "</p><a class=\"land-btn land-btn-primary\" href=\"mailto:hello@" + slug + ".example\">Say hello</a></section>" +
      "</main>" +
      "<footer class=\"land-foot\"><span>© <span data-year></span> " + name + "</span><span>Built with NEXLY</span></footer>" +
      "</div>" + foot;
    const js = "document.querySelectorAll(\"[data-year]\").forEach((el) => { el.textContent = new Date().getFullYear(); });\n";
    return { html, js };
  }

  if (kind === "website") {
    const m = websiteModel(input);
    const card = (entry: WebsiteService) => "<article class=\"web-card\"><h3>" + escapeHtml(entry.title) + "</h3><p>" + escapeHtml(entry.blurb) + "</p>" + (entry.price ? "<p class=\"web-price\">" + escapeHtml(entry.price) + "</p>" : "") + "</article>";
    const serviceCards = m.services.map(card).join("");
    const itemCards = m.items.map(card).join("");
    const reviewCards = m.testimonials.map((t) => "<figure class=\"web-card web-quote\"><div class=\"web-stars\">★★★★★</div><blockquote>" + escapeHtml(t.quote) + "</blockquote><figcaption><strong>" + escapeHtml(t.name) + "</strong><span>" + escapeHtml(t.role) + "</span></figcaption></figure>").join("");
    const itemsSection = m.showItems ? "<section id=\"items\" class=\"web-section\"><h2>" + escapeHtml(m.itemsTitle) + "</h2><div class=\"web-grid\">" + itemCards + "</div><p class=\"web-sample-note\">Sample prices shown for illustration.</p></section>" : "";
    const itemsLink = m.showItems ? "<a href=\"#items\">" + escapeHtml(m.itemsTitle) + "</a>" : "";
    const html = head(input.name) +
      "<div class=\"web-shell\">" +
      "<header class=\"web-nav\"><a class=\"web-brand\" href=\"#top\"><span class=\"web-mark\">" + escapeHtml(m.name.charAt(0).toUpperCase() || "W") + "</span>" + escapeHtml(m.name) + "</a>" +
      "<nav class=\"web-links\"><a href=\"#about\">About</a><a href=\"#services\">Services</a>" + itemsLink + "<a href=\"#reviews\">Reviews</a><a href=\"#contact\">Contact</a></nav>" +
      "<a class=\"web-btn web-btn-primary\" href=\"#contact\">Get in touch</a></header>" +
      "<main id=\"top\">" +
      "<section class=\"web-hero\"><p class=\"web-eyebrow\">" + escapeHtml(m.typeLabel) + "</p><h1>" + escapeHtml(m.name) + "</h1><p class=\"web-tagline\">" + escapeHtml(m.tagline) + "</p><div class=\"web-ctas\"><a class=\"web-btn web-btn-primary\" href=\"#contact\">Contact us</a><a class=\"web-btn\" href=\"#services\">See services</a></div></section>" +
      "<section id=\"about\" class=\"web-section\"><h2>About " + escapeHtml(m.name) + "</h2><p class=\"web-about\">" + escapeHtml(m.about) + "</p><p class=\"web-sample-note\">Sample content — replace this text, prices and reviews with your real business details.</p></section>" +
      "<section id=\"services\" class=\"web-section\"><h2>What we do</h2><div class=\"web-grid\">" + serviceCards + "</div></section>" +
      itemsSection +
      "<section id=\"reviews\" class=\"web-section\"><h2>Kind words</h2><div class=\"web-grid\">" + reviewCards + "</div><p class=\"web-sample-note\">Sample reviews — replace with real customer feedback.</p></section>" +
      "<section id=\"contact\" class=\"web-section web-contact\"><h2>Contact " + escapeHtml(m.name) + "</h2><p>Questions, bookings or custom orders? Send a message below.</p>" +
      "<form id=\"web-form\" class=\"web-form\"><input required type=\"text\" name=\"name\" placeholder=\"Your name\" aria-label=\"Your name\"/><input type=\"email\" name=\"email\" placeholder=\"Email (optional)\" aria-label=\"Email (optional)\"/><textarea required name=\"message\" rows=\"4\" placeholder=\"Your message\" aria-label=\"Your message\"></textarea><button class=\"web-btn web-btn-primary\" type=\"submit\">Send message</button></form>" +
      "<p class=\"web-sample-note\">Demo form: messages stay in this browser session only — nothing is sent to a server.</p>" +
      "<p class=\"web-sent\" id=\"web-sent\" style=\"display:none\">Thanks — noted. (Demo only: nothing was sent anywhere.)</p></section>" +
      "</main>" +
      "<footer class=\"web-foot\"><span>© <span data-year></span> " + escapeHtml(m.name) + "</span><span>Sample content · Built with NEXLY</span></footer>" +
      "</div>" + foot;
    const js = "document.querySelectorAll(\"[data-year]\").forEach((el) => { el.textContent = new Date().getFullYear(); });\n" +
      "const webForm = document.getElementById(\"web-form\");\n" +
      "if (webForm) webForm.onsubmit = (event) => { event.preventDefault(); const sent = document.getElementById(\"web-sent\"); if (sent) sent.style.display = \"block\"; webForm.reset(); };\n";
    return { html, js };
  }
  // portfolio
  const portfolioProjects = KIND_PORTFOLIO_PROJECTS;
  const projectCards = portfolioProjects.map((p) => "<article class=\"pf-card\"><span class=\"pf-tag\">" + escapeHtml(p.tag) + "</span><h3>" + escapeHtml(p.title) + "</h3><p>" + escapeHtml(p.description) + "</p></article>").join("");
  const chips = spec.coreFeatures.slice(0, 4).map((f) => "<span class=\"pf-chip\">" + escapeHtml(f) + "</span>").join("");
  const skills = spec.coreFeatures.map((f) => "<li>" + escapeHtml(f) + "</li>").join("");
  const html = head(input.name) +
    "<div class=\"pf-shell\">" +
    "<header class=\"pf-nav\"><a class=\"pf-brand\" href=\"#top\"><span class=\"pf-mark\">" + escapeHtml(input.name.charAt(0).toUpperCase() || "P") + "</span>" + name + "</a><nav><a href=\"#work\">Work</a><a href=\"#about\">About</a><a href=\"#contact\">Contact</a></nav><a class=\"pf-btn\" href=\"#contact\">Hire me</a></header>" +
    "<main id=\"top\">" +
    "<section class=\"pf-hero\"><p class=\"pf-eyebrow\">Portfolio</p><h1>" + name + "</h1><p class=\"pf-lead\">" + desc + "</p><div class=\"pf-chips\">" + chips + "</div><a class=\"pf-btn pf-btn-primary\" href=\"#work\">View my work</a></section>" +
    "<section id=\"work\" class=\"pf-section\"><h2>Selected work</h2><p class=\"pf-sample-note\">Sample projects — replace them with your work.</p><div class=\"pf-grid\">" + projectCards + "</div></section>" +
    "<section id=\"about\" class=\"pf-section\"><h2>About</h2><p>" + desc + "</p><ul class=\"pf-skills\">" + skills + "</ul></section>" +
    "<section id=\"contact\" class=\"pf-section pf-contact\"><h2>Contact</h2><p>Have a project in mind? Send a message and I will get back to you.</p>" +
    "<form id=\"pf-form\"><input required type=\"text\" placeholder=\"Your name\" aria-label=\"Your name\"/><input required type=\"email\" placeholder=\"Email\" aria-label=\"Email\"/><textarea required placeholder=\"Project details\" aria-label=\"Project details\" rows=\"4\"></textarea><button class=\"pf-btn pf-btn-primary\" type=\"submit\">Send message</button></form>" +
    "<p class=\"pf-sent\" id=\"pf-sent\" style=\"display:none\">Thanks — your message was noted. (Demo form: nothing was sent anywhere.)</p></section>" +
    "</main>" +
    "<footer class=\"pf-foot\"><span>© <span data-year></span> " + name + "</span><span>Portfolio built with NEXLY</span></footer>" +
    "</div>" + foot;
  const js = "document.querySelectorAll(\"[data-year]\").forEach((el) => { el.textContent = new Date().getFullYear(); });\n" +
    "const pfForm = document.getElementById(\"pf-form\");\n" +
    "if (pfForm) pfForm.onsubmit = (event) => { event.preventDefault(); pfForm.style.display = \"none\"; document.getElementById(\"pf-sent\").style.display = \"block\"; };\n";
  return { html, js };
}

function reactKindShell(input: { name: string; description: string }, slug: string, spec: SpecObject, kind: Exclude<AppKind, "dashboard">, component: string, css: string, data: string): Record<string, string> {
  return {
    "package.json": JSON.stringify({ name: slug, private: true, version: "1.0.0", type: "module", scripts: { dev: "vite --host 0.0.0.0", build: "vite build", preview: "vite preview" }, dependencies: { react: "^19.0.0", "react-dom": "^19.0.0" }, devDependencies: { vite: "^7.0.0", typescript: "^5.8.0", "@vitejs/plugin-react": "^5.0.0" } }, null, 2),
    "index.html": "<!doctype html><html lang=\"en\"><head><meta charset=\"UTF-8\"/><meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\"/><title>" + escapeHtml(input.name) + "</title></head><body><div id=\"root\"></div><script type=\"module\" src=\"/src/main.tsx\"></script></body></html>",
    "vite.config.ts": "import { defineConfig } from \"vite\";\nimport react from \"@vitejs/plugin-react\";\nexport default defineConfig({ plugins: [react()] });\n",
    "tsconfig.json": JSON.stringify({ compilerOptions: { target: "ES2022", lib: ["ES2022", "DOM", "DOM.Iterable"], module: "ESNext", moduleResolution: "Bundler", jsx: "react-jsx", strict: true, skipLibCheck: true, noEmit: true }, include: ["src"] }, null, 2),
    "src/main.tsx": "import React from \"react\";\nimport { createRoot } from \"react-dom/client\";\nimport App from \"./App\";\nimport \"./styles.css\";\ncreateRoot(document.getElementById(\"root\")!).render(<React.StrictMode><App /></React.StrictMode>);\n",
    "src/App.tsx": component,
    "src/data.ts": data,
    "src/styles.css": css,
    "supabase/schema.sql": generateSqlSchema(spec),
    "README.md": kindReadme({ ...input, stack: "react" }, kind, spec),
  };
}

function nextKindShell(input: { name: string; description: string }, slug: string, spec: SpecObject, kind: Exclude<AppKind, "dashboard">, component: string, css: string, data: string): Record<string, string> {
  const clientComponent = component.replace('from "./data"', 'from "../lib/data"');
  return {
    "package.json": JSON.stringify({ name: slug, private: true, version: "1.0.0", scripts: { dev: "next dev", build: "next build", start: "next start" }, dependencies: { next: "^16.0.0", react: "^19.0.0", "react-dom": "^19.0.0" }, devDependencies: { typescript: "^5.8.0", "@types/react": "^19.0.0", "@types/node": "^22.0.0" } }, null, 2),
    "tsconfig.json": JSON.stringify({ compilerOptions: { target: "ES2022", lib: ["dom", "esnext"], jsx: "preserve", module: "esnext", moduleResolution: "bundler", strict: true, esModuleInterop: true, allowJs: true, skipLibCheck: true }, include: ["app/**/*", "lib/**/*"] }, null, 2),
    "app/page.tsx": "\"use client\";\n" + clientComponent,
    "app/layout.tsx": "import type { Metadata } from \"next\";\nimport \"./globals.css\";\nexport const metadata: Metadata = { title: " + JSON.stringify(input.name) + ", description: " + JSON.stringify(input.description) + " };\nexport default function RootLayout({ children }: { children: React.ReactNode }) { return <html lang=\"en\"><body>{children}</body></html>; }\n",
    "app/globals.css": css,
    "lib/data.ts": data,
    "supabase/schema.sql": generateSqlSchema(spec),
    "README.md": kindReadme({ ...input, stack: "next" }, kind, spec),
  };
}

export function generateKindFiles(kind: Exclude<AppKind, "dashboard">, input: { name: string; description: string; stack: SupportedStack; instructions?: string[] }, spec: SpecObject): Record<string, string> | null {
  if (input.stack === "node") return null;
  const slug = humanizeSlug(input.name);
  const data = kindDataContent(kind, input, slug, spec);
  const website = kind === "website" ? websiteModel(input) : null;
  const css = website ? websiteCss(website.primary, website.secondary) : KIND_CSS[kind];
  if (input.stack === "html") {
    const { html, js } = htmlKindContent(kind, input, slug, spec);
    return {
      "index.html": html,
      "styles.css": css,
      "app.js": js,
      "package.json": JSON.stringify({ name: slug, private: true, version: "1.0.0", scripts: { dev: "npx serve ." } }, null, 2),
      "supabase/schema.sql": generateSqlSchema(spec),
      "README.md": kindReadme(input, kind, spec),
    };
  }
  const component = KIND_COMPONENT_BUILDERS[kind]();
  if (input.stack === "next") return nextKindShell(input, slug, spec, kind, component, css, data);
  return reactKindShell(input, slug, spec, kind, component, css, data);
}

export function generateProjectFiles(input: {
  name: string;
  description: string;
  stack: SupportedStack;
  attachments?: Array<{ name: string; content: string }>;
  instructions?: string[];
}): Record<string, string> {
  const spec = createSpecification(input);
  const kind = detectAppKind(`${input.description} ${(input.instructions || []).join(" ")}`);
  if (kind && kind !== "dashboard") {
    const kindFiles = generateKindFiles(kind, input, spec);
    if (kindFiles) return kindFiles;
  }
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
    const html = `<!doctype html><html lang="en"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${title}</title><link rel="stylesheet" href="styles.css"/></head><body><div class="app-shell"><aside class="sidebar"><div class="brand"><span class="brand-mark">${escapeHtml(input.name.charAt(0).toUpperCase())}</span><span>${title}</span></div><div><div class="nav-label">Navigation</div><nav class="nav"><button class="active" data-tab="overview">◈ Overview</button><button data-tab="items">▦ ${escapeHtml(category === "ecommerce" ? "Products" : "Items")}</button><button data-tab="about">✦ About</button></nav></div><div class="sidebar-foot"><strong>${title}</strong>${desc}</div></aside><main class="main"><header class="topbar"><div class="breadcrumb">${title} / <span id="section-label">overview</span></div><button class="btn primary" id="open-modal">+ Add Item</button></header><section class="hero"><div><span class="eyebrow">● LIVE APPLICATION</span><h1>${title}</h1><p>${desc}</p></div><div class="hero-art"></div></section><p class="sample-note">Sample data — records added here reset on reload (preview session only).</p><section class="stats" id="stats"></section><div class="section-head"><h2>${escapeHtml(category === "ecommerce" ? "Featured Collection" : "Workspace Items")}</h2><input class="search" id="search" placeholder="Search..." /></div><section class="grid" id="items"></section><section class="card" id="about" style="display:none;margin-top:18px"><h2>Project capabilities</h2><div class="feature-strip">${spec.coreFeatures.map((feature) => `<div class="feature-pill">${escapeHtml(feature)}</div>`).join("")}</div></section></main></div><div class="modal-backdrop" id="modal" style="display:none"><div class="modal"><h3>Create item</h3><form id="item-form"><label class="field">Title<input name="title" required/></label><label class="field">Category<input name="category" value="General"/></label><label class="field">Description<textarea name="description" rows="3"></textarea></label><div class="modal-actions"><button type="button" class="btn" id="close-modal">Cancel</button><button class="btn primary">Save</button></div></form></div></div><script src="app.js"></script></body></html>`;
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
    ["Total Items", items.length, "Sample data"],
    ["Active", items.filter((i) => i.status === "Active").length, "Sample data"],
    ["Total Value", "$" + items.reduce((sum, i) => sum + Number(i.value || 0), 0).toLocaleString(), "Sample data"],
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

  // App creation intent: replace the current app with a dedicated generated
  // app when the user asks to create a known application type. The engine
  // saves a checkpoint before persisting these changes.
  const creationKind = detectCreationRequest(prompt);
  if (creationKind && !diagnostics.length) {
    const currentStack: SupportedStack = files["server/index.mjs"] ? "node" : files["app/page.tsx"] ? "next" : files["app.js"] ? "html" : "react";
    if (currentStack === "node") {
      changes.push("A " + APP_KIND_LABELS[creationKind].toLowerCase() + " is a web app, but this project is a Node.js API service, so I did not change any files. Create a new React, Next.js, or HTML project for it, or configure an AI provider in Settings for open-ended edits.");
      return { files, summary: changes.join(" "), changedPaths };
    }
    const creationDataText = files["src/data.ts"] || files["lib/data.ts"] || "";
    const appName = creationDataText.match(/"name":\s*"([^"]{2,100})"/)?.[1] || files["index.html"]?.match(/<title>([^<]{2,100})<\/title>/)?.[1] || "My App";
    const existingDescription = creationDataText.match(/"description":\s*"([^"]{10,300})"/)?.[1] || "";
    const kindDescription = existingDescription ? existingDescription + " — " + prompt : prompt;
    const specForKind = createSpecification({ name: appName, description: kindDescription, stack: currentStack });
    const generated = generateKindFiles(creationKind, { name: appName, description: kindDescription, stack: currentStack }, specForKind);
    if (generated) {
      return {
        files: generated,
        summary: "Created a new " + APP_KIND_LABELS[creationKind] + " app for \"" + appName + "\" (" + Object.keys(generated).length + " files) with the built-in generator, replacing the previous app. A checkpoint of the previous version was saved before replacing it, so you can restore it from History if needed.",
        changedPaths: Object.keys(generated),
      };
    }
  }

  const cssPath = Object.keys(files).find((p) => p.endsWith(".css"));
  if (cssPath) {
    const originalCss = files[cssPath];
    let css = originalCss;
    const appliedClaims: string[] = [];
    const colorMap: Array<[RegExp, string, string]> = [
      [/blue|ocean|cobalt/i, "#2563EB", "#38BDF8"],
      [/green|emerald|mint/i, "#059669", "#34D399"],
      [/orange|coral|red|warm/i, "#E15A4A", "#F59E0B"],
      [/purple|violet|indigo/i, "#6254F5", "#A78BFA"],
      [/ pink /i, "#DB2777", "#F472B6"],
    ];
    for (const [pattern, primary, secondary] of colorMap) {
      if (pattern.test(lower)) {
        if (!/--primary\s*:/.test(css)) {
          changes.push("This app's stylesheet has no theme color variables, so no color change was applied. Edit the CSS in Code view or connect an AI provider for custom theming.");
        } else {
          css = css.replace(/--primary:\s*[^;]+;/, `--primary: ${primary};`).replace(/--secondary:\s*[^;]+;/, `--secondary: ${secondary};`);
          appliedClaims.push(`Updated accent palette in ${cssPath}`);
        }
        break;
      }
    }
    if (/dark\s*(mode|theme)/.test(lower) && !/light\s*(mode|theme)/.test(lower)) {
      if (!/--bg\s*:/.test(css)) {
        changes.push("This app's stylesheet does not define theme variables, so a dark theme could not be applied. Edit the CSS in Code view or connect an AI provider for custom theming.");
      } else {
        css = css.replace(/--bg:\s*[^;]+;/, "--bg: #0E1017;").replace(/--surface:\s*[^;]+;/, "--surface: #171A24;").replace(/--text:\s*[^;]+;/, "--text: #F4F5F9;").replace(/--muted:\s*[^;]+;/, "--muted: #A1A5B5;").replace(/--border:\s*[^;]+;/, "--border: #2A2E3D;");
        appliedClaims.push(`Applied dark theme tokens in ${cssPath}`);
      }
    } else if (/light\s*(mode|theme)/.test(lower)) {
      if (!/--bg\s*:/.test(css)) {
        changes.push("This app's stylesheet does not define theme variables, so a light theme could not be applied. Edit the CSS in Code view or connect an AI provider for custom theming.");
      } else {
        css = css.replace(/--bg:\s*[^;]+;/, "--bg: #F9FAFC;").replace(/--surface:\s*[^;]+;/, "--surface: #FFFFFF;").replace(/--text:\s*[^;]+;/, "--text: #171821;").replace(/--muted:\s*[^;]+;/, "--muted: #697084;").replace(/--border:\s*[^;]+;/, "--border: #E6E8F0;");
        appliedClaims.push(`Applied light theme tokens in ${cssPath}`);
      }
    }
    if (css !== originalCss) {
      files[cssPath] = css;
      changedPaths.push(cssPath);
      changes.push(...appliedClaims);
    } else if (appliedClaims.length) {
      changes.push("The requested theme values are already in effect in this stylesheet, so nothing changed.");
    }
  }

  const dataPath = ["src/data.ts", "lib/data.ts"].find((p) => files[p]);
  const appPath = ["src/App.tsx", "app/workspace.tsx", "index.html"].find((p) => files[p]);

  // Title / heading updates (only reported when the bytes actually change)
  const titleMatch = prompt.match(/(?:rename|change|set)\s+(?:the\s+)?(?:title\s+|heading\s+|name\s+)?(?:to\s+)?["']?([^"'\n.!?]{2,48})/i);
  if (titleMatch && appPath) {
    const nextTitle = titleMatch[1].trim();
    const beforeTitle = files[appPath];
    let afterTitle = appPath.endsWith(".html")
      ? beforeTitle.replace(/<h1>[\s\S]*?<\/h1>/, `<h1>${nextTitle.replace(/</g, "&lt;")}</h1>`).replace(/<title>[\s\S]*?<\/title>/, `<title>${nextTitle.replace(/</g, "&lt;")}</title>`)
      : beforeTitle.replace(/const heading = .*?;/, `const heading = ${JSON.stringify(nextTitle)};`);
    if (afterTitle === beforeTitle && !appPath.endsWith(".html")) {
      afterTitle = beforeTitle.replace(/<h1([^>]*)>[^<{]*<\/h1>/, `<h1$1>${nextTitle.replace(/</g, "&lt;")}</h1>`);
    }
    if (afterTitle !== beforeTitle) {
      files[appPath] = afterTitle;
      changedPaths.push(appPath);
      changes.push(`Updated heading in ${appPath}`);
    }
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

  // Section insertion for generated apps: add a pricing section before the footer.
  if (!diagnostics.length && /\bpricing\b/i.test(prompt) && /\b(add|include|insert)\b/i.test(prompt)) {
    const sectionTarget = ["src/App.tsx", "app/workspace.tsx", "app/page.tsx", "index.html"].find((p) => files[p]);
    const sectionCss = Object.keys(files).find((p) => p.endsWith(".css"));
    if (sectionTarget && !/id="pricing"|id='pricing'/.test(files[sectionTarget])) {
      const sectionMarkup = sectionTarget.endsWith(".html") ? PRICING_SECTION_HTML : PRICING_SECTION_JSX;
      if (/<footer[\s>]/.test(files[sectionTarget])) {
        files[sectionTarget] = files[sectionTarget].replace(/<footer/, () => sectionMarkup + "<footer");
        changedPaths.push(sectionTarget);
        changes.push("Added a pricing section to " + sectionTarget);
        if (sectionCss && !files[sectionCss].includes(".nx-pricing")) {
          files[sectionCss] = files[sectionCss] + "\n" + NX_PRICING_CSS;
          changedPaths.push(sectionCss);
        }
      }
    } else if (sectionTarget) {
      changes.push("The app already includes a pricing section in " + sectionTarget + "; no change was needed.");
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
    changes.push("I inspected your existing files but found no built-in generator or targeted patch for this request, so I changed nothing. The built-in generator can create these apps in Build mode: calculator, landing page, portfolio, to-do list, dashboard, CRUD records app, and forms. For open-ended code beyond those, add an AI provider key in Settings (with a monthly budget) and select that model — paid models are only ever called with your configured key and budget.");
  }
  return { files, summary: changes.join(" "), changedPaths };
}
