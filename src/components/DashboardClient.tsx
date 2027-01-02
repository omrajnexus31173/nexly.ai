"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Activity, ArrowRight, Pin, PinOff, ChevronRight, CirclePlus, Clock3, Database, FolderKanban, GitBranch, LayoutDashboard, LogOut, Rocket, Search, Settings, Sparkles, Trash2, Zap } from "lucide-react";
import { Brand } from "./Brand";
import { ClientDate } from "./DateText";
import { ThemeToggle } from "./ThemeToggle";

export type DashboardProject = {
  id: string;
  name: string;
  description: string;
  stack: string;
  category: string;
  status: string;
  lastBuildStatus: string;
  previewVersion: number;
  deploymentState: string;
  deploymentUrl: string | null;
  repositoryFullName: string | null;
  isPinned: boolean;
  updatedAt: string;
  fileCount: number;
};

export function DashboardClient({ user, initialProjects, usage }: { user: { id: string; name: string; email: string }; initialProjects: DashboardProject[]; usage: { totalCalls: number; totalCostCents: number; errorCount: number }; integrations: { github: boolean; vercel: boolean; supabase: boolean } }) {
  const [projects, setProjects] = useState(initialProjects);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const router = useRouter();
  const filtered = useMemo(() => projects.filter((p) => (filter === "all" || p.status === filter || (filter === "build-failed" && p.lastBuildStatus === "failed")) && `${p.name} ${p.description} ${p.stack}`.toLowerCase().includes(query.toLowerCase())), [projects, query, filter]);
  const readyCount = projects.filter((p) => p.lastBuildStatus === "success").length;

  async function deleteProject(id: string, name: string) {
    if (!window.confirm(`Permanently delete "${name}" and all its files, builds, and checkpoints? This cannot be undone.`)) return;
    setBusyId(id);
    const res = await fetch(`/api/projects/${id}`, { method: "DELETE" });
    if (res.ok) setProjects((current) => current.filter((p) => p.id !== id));
    setBusyId(null);
  }
  async function logout() { await fetch("/api/auth/logout", { method: "POST" }); router.push("/"); router.refresh(); }
  async function togglePin(project: DashboardProject) {
    const next = !project.isPinned;
    const res = await fetch(`/api/projects/${project.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ isPinned: next }) });
    if (res.ok) setProjects((current) => current.map((p) => (p.id === project.id ? { ...p, isPinned: next } : p)).sort((x, y) => Number(y.isPinned) - Number(x.isPinned)));
  }

  return <div className="app-shell-page">
    <aside className="app-sidebar">
      <Brand href="/dashboard" />
      <div>
        <div className="px-3 pb-2 text-[10px] font-extrabold uppercase tracking-[0.14em] nx-muted">Workspace</div>
        <Link href="/dashboard" className="app-sidebar-link active"><LayoutDashboard size={16} /> Overview</Link>
        <Link href="/projects/new" className="app-sidebar-link"><CirclePlus size={16} /> New project</Link>
        <Link href="/settings" className="app-sidebar-link"><Settings size={16} /> Settings & models</Link>
      </div>
      <div className="mt-auto space-y-2">
        <div className="rounded-xl border p-3" style={{ borderColor: "var(--border)", background: "var(--surface-2)" }}><div className="text-[11px] font-bold">Local Architect included</div><div className="mt-1 text-[11px] nx-muted">Connect AI provider keys in Settings for external models.</div><Link href="/settings" className="mt-2 inline-flex items-center gap-1 text-[11px] font-bold" style={{ color: "var(--brand)" }}>Configure providers <ArrowRight size={11} /></Link></div>
        <button onClick={logout} className="app-sidebar-link"><LogOut size={15} /> Sign out</button>
      </div>
    </aside>
    <main className="min-w-0 px-4 py-6 sm:px-8 sm:py-8">
      <div className="mx-auto max-w-6xl">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div><div className="nx-pill brand"><Sparkles size={12} /> NEXLY STUDIO</div><h1 className="mt-3 text-[28px] font-extrabold tracking-tight sm:text-[32px]">Welcome back, {user.name.split(" ")[0]}</h1><p className="nx-muted mt-1 text-[13.5px]">Build, inspect, and deploy your software projects from one place.</p></div>
          <div className="flex items-center gap-2"><ThemeToggle /><Link href="/projects/new" className="nx-button primary"><CirclePlus size={16} /> Create project</Link></div>
        </header>

        <div className="mt-7 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { icon: FolderKanban, label: "Total projects", value: projects.length, sub: `${readyCount} verified builds` },
            { icon: Zap, label: "Model requests", value: usage.totalCalls, sub: usage.errorCount ? `${usage.errorCount} provider fallback/error event(s)` : "No provider errors recorded" },
            { icon: Database, label: "Persistence", value: "Active", sub: "PostgreSQL + RLS policies" },
            { icon: Activity, label: "Estimated AI spend", value: `$${(usage.totalCostCents / 100).toFixed(2)}`, sub: "Only authorized paid calls" },
          ].map((stat) => { const Icon = stat.icon; return <div key={stat.label} className="nx-card p-4"><div className="flex items-center justify-between"><span className="nx-muted text-[12px] font-semibold">{stat.label}</span><Icon size={16} style={{ color: "var(--brand)" }} /></div><div className="mt-2 text-[23px] font-extrabold tracking-tight">{stat.value}</div><div className="nx-muted mt-0.5 text-[11px]">{stat.sub}</div></div>; })}
        </div>

        <div className="mt-8 flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-[18px] font-bold tracking-tight">Your projects</h2><p className="nx-muted text-[12px]">All private to your NEXLY account</p></div><div className="flex flex-wrap items-center gap-2"><div className="relative"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 nx-muted" /><input className="nx-input" style={{ paddingLeft: 34, width: 240 }} placeholder="Search projects..." value={query} onChange={(e) => setQuery(e.target.value)} /></div><select className="nx-input" style={{ width: 150 }} value={filter} onChange={(e) => setFilter(e.target.value)}><option value="all">All statuses</option><option value="ready">Ready</option><option value="planning">Planning</option><option value="build-failed">Needs fix</option></select></div></div>

        {projects.length === 0 ? <div className="nx-card mt-4 p-10 text-center"><Sparkles size={28} className="mx-auto" style={{ color: "var(--brand)" }} /><h3 className="mt-3 text-lg font-bold">Your studio is ready</h3><p className="nx-muted mx-auto mt-1 max-w-sm text-[13px]">Describe an app, dashboard, storefront, website, or backend API to generate your first real project.</p><Link href="/projects/new" className="nx-button primary mt-5">Create your first project <ArrowRight size={15} /></Link></div> : <div className="project-grid mt-4">
          {filtered.map((project) => <div key={project.id} className="nx-card project-card">
            <div className="flex items-start justify-between gap-2"><div className="flex h-10 w-10 items-center justify-center rounded-xl" style={{ background: "var(--brand-soft)", color: "var(--brand)" }}><FolderKanban size={19} /></div><div className="flex items-center gap-1.5"><span className={`nx-pill ${project.lastBuildStatus === "success" ? "success" : project.lastBuildStatus === "failed" ? "error" : "warning"}`}>{project.lastBuildStatus === "success" ? "Built" : project.lastBuildStatus === "failed" ? "Build issue" : "Planning"}</span><button onClick={() => togglePin(project)} disabled={busyId === project.id} className="rounded-lg p-1.5 nx-muted hover:bg-violet-50 hover:text-violet-600" title={project.isPinned ? "Unpin project" : "Pin project"} aria-label={`${project.isPinned ? "Unpin" : "Pin"} ${project.name}`}>{project.isPinned ? <PinOff size={14} /> : <Pin size={14} />}</button><button onClick={() => deleteProject(project.id, project.name)} disabled={busyId === project.id} className="rounded-lg p-1.5 nx-muted hover:bg-red-50 hover:text-red-600" title="Delete project" aria-label={`Delete ${project.name}`}><Trash2 size={14} /></button></div></div>
            <div><Link href={`/projects/${project.id}`} className="text-[16px] font-bold tracking-tight hover:underline">{project.name}</Link><p className="nx-muted mt-1.5 line-clamp-2 text-[12.5px] leading-relaxed">{project.description}</p></div>
            <div className="flex flex-wrap gap-1.5"><span className="nx-pill" style={{ fontSize: 10 }}>{project.stack.toUpperCase()}</span><span className="nx-pill" style={{ fontSize: 10 }}>{project.fileCount} files</span>{project.repositoryFullName && <span className="nx-pill" style={{ fontSize: 10 }}><GitBranch size={10} /> GitHub</span>}{project.deploymentUrl && <span className="nx-pill success" style={{ fontSize: 10 }}><Rocket size={10} /> Live</span>}</div>
            <div className="mt-auto flex items-center justify-between border-t pt-3" style={{ borderColor: "var(--border)" }}><span className="inline-flex items-center gap-1 text-[11px] nx-muted"><Clock3 size={12} /> <ClientDate value={project.updatedAt} /></span><Link href={`/projects/${project.id}`} className="inline-flex items-center gap-1 text-[12px] font-bold" style={{ color: "var(--brand)" }}>Open workspace <ChevronRight size={14} /></Link></div>
          </div>)}
          <Link href="/projects/new" className="nx-card flex min-h-[255px] flex-col items-center justify-center gap-3 border-dashed p-5 text-center transition hover:border-[var(--brand)]" style={{ borderColor: "var(--border)" }}><span className="example-icon"><CirclePlus size={20} /></span><strong className="text-[14px]">Start a new project</strong><span className="nx-muted max-w-[200px] text-[12px]">Turn a fresh idea into a real software prototype</span></Link>
        </div>}
      </div>
    </main>
  </div>;
}
