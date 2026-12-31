"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, FileText, Loader2, Paperclip, ShieldCheck, Sparkles, Wand2 } from "lucide-react";
import { Brand } from "./Brand";
import { ThemeToggle } from "./ThemeToggle";

const STACKS = [
  { id: "react", name: "React + Vite", detail: "Apps and dashboards", recommended: true },
  { id: "html", name: "HTML / CSS / JS", detail: "Simple sites and portfolios" },
  { id: "next", name: "Next.js", detail: "Apps that also run code on the server" },
  { id: "node", name: "Node.js + Web", detail: "A server plus a screen to manage your data" },
] as const;

const IDEAS = [
  "A dashboard to track sales, customers, and team goals",
  "A boutique e-commerce storefront with product collections, filters, shopping cart, and checkout summary",
  "A booking platform for a wellness studio with services, time slots, and appointment management",
  "A creative agency portfolio with editorial hero, case studies, client testimonials, and contact form",
];

function NewProjectFormInner({ userName }: { userName: string }) {
  const params = useSearchParams();
  const router = useRouter();
  const [name, setName] = useState(params.get("name") || "");
  const [description, setDescription] = useState(params.get("prompt") || "");
  const [stack, setStack] = useState<"react" | "html" | "next" | "node">((params.get("stack") as "react" | "html" | "next" | "node") || "react");
  const [planningMode, setPlanningMode] = useState<"instant" | "plan-first">("instant");
  const [instructions, setInstructions] = useState("");
  const [attachments, setAttachments] = useState<Array<{ name: string; content: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleFiles(files: FileList | null) {
    if (!files) return;
    const next: Array<{ name: string; content: string }> = [];
    for (const file of Array.from(files).slice(0, 4)) {
      if (file.size > 250_000) { setError(`${file.name} is too big (max 250 KB).`); continue; }
      const text = await file.text();
      next.push({ name: file.name, content: text.slice(0, 18_000) });
    }
    setAttachments((current) => [...current, ...next].slice(0, 5));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    const generatedName = name.trim() || description.trim().split(/\s+/).slice(0, 4).join(" ");
    if (generatedName.length < 2) { setError("Give your project a short name."); return; }
    if (description.trim().length < 10) { setError("Please describe your idea in a bit more detail."); return; }
    setBusy(true);
    try {
      const res = await fetch("/api/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: generatedName, description: description.trim(), stack, planningMode, instructions, attachments }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not create project");
      router.push(`/projects/${data.project.id}`);
      router.refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "Could not create project"); setBusy(false); }
  }

  return <div className="min-h-screen" style={{ background: "var(--bg)" }}>
    <header className="border-b" style={{ borderColor: "var(--border)", background: "var(--surface)" }}><div className="nx-container flex h-[66px] items-center justify-between"><div className="flex items-center gap-4"><Brand href="/dashboard" /><span style={{ color: "var(--border)" }}>|</span><span className="text-[13px] font-semibold nx-muted">New project</span></div><div className="flex items-center gap-2"><ThemeToggle /><Link href="/dashboard" className="nx-button sm"><ArrowLeft size={14} /> Dashboard</Link></div></div></header>
    <main className="nx-container grid gap-7 py-8 lg:grid-cols-[1fr_320px]">
      <form onSubmit={submit} className="space-y-6">
        <div><h1 className="mt-3 text-[30px] font-extrabold tracking-tight">What would you like to build?</h1><p className="nx-muted mt-1.5 text-[14px]">Type it in simple words. NEXLY will plan it, build the files, and show a live preview.</p></div>
        <div className="nx-card p-5 sm:p-6">
          <label className="nx-label" htmlFor="project-description">What do you want to build?</label>
          <textarea id="project-description" className="nx-input nx-textarea" rows={5} required placeholder="e.g. A shop for handmade candles with a cart and checkout…" value={description} onChange={(e) => { setDescription(e.target.value); if (!name) setName(e.target.value.slice(0, 42).replace(/^(build|create|make)\s+(a|an|the)?\s*/i, "")); }} />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2"><span className="text-[11.5px] nx-muted">Tip: say which pages you want and what each one should do.</span><button type="button" className="nx-button sm" onClick={() => { setDescription(IDEAS[Math.floor(Math.random() * IDEAS.length)]); setName(""); }}><Wand2 size={14} style={{ color: "var(--brand)" }} /> Inspire me</button></div>
        </div>
        <div className="nx-card p-5 sm:p-6"><label className="nx-label" htmlFor="project-name">Project name <span className="font-normal nx-muted">(optional)</span></label><input id="project-name" className="nx-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. RoastTrack Operations" maxLength={100} /></div>
        <div className="nx-card p-5 sm:p-6"><div className="mb-3 flex items-center justify-between"><div><div className="nx-label !mb-0">Type of website</div><div className="nx-muted text-[12px]">You can change this later.</div></div></div><div className="grid gap-2.5 sm:grid-cols-2">{STACKS.map((item) => <button type="button" key={item.id} onClick={() => setStack(item.id)} className="rounded-xl border p-3.5 text-left transition" style={{ borderColor: stack === item.id ? "var(--brand)" : "var(--border)", background: stack === item.id ? "var(--brand-soft)" : "var(--surface)" }}><div className="flex items-center justify-between"><strong className="text-[13px]">{item.name}</strong>{"recommended" in item && item.recommended && <span className="nx-pill brand" style={{ fontSize: 9, padding: "2px 7px" }}>Popular</span>}{stack === item.id && <Check size={15} style={{ color: "var(--brand)" }} />}</div><div className="nx-muted mt-1 text-[11.5px]">{item.detail}</div></button>)}</div></div>
        <div className="nx-card p-5 sm:p-6"><div className="nx-label">How should NEXLY work?</div><div className="grid gap-3 sm:grid-cols-2"><button type="button" onClick={() => setPlanningMode("instant")} className="rounded-xl border p-4 text-left" style={{ borderColor: planningMode === "instant" ? "var(--brand)" : "var(--border)", background: planningMode === "instant" ? "var(--brand-soft)" : "var(--surface)" }}><strong className="text-[13.5px]">Build immediately</strong><p className="nx-muted mt-1 text-[11.5px]">Fastest. Builds your app right away. Good for most ideas.</p></button><button type="button" onClick={() => setPlanningMode("plan-first")} className="rounded-xl border p-4 text-left" style={{ borderColor: planningMode === "plan-first" ? "var(--brand)" : "var(--border)", background: planningMode === "plan-first" ? "var(--brand-soft)" : "var(--surface)" }}><strong className="text-[13.5px]">Plan first, then approve</strong><p className="nx-muted mt-1 text-[11.5px]">See the plan first. Nothing is built until you say yes.</p></button></div></div>
        <div className="nx-card p-5 sm:p-6"><label className="nx-label" htmlFor="instructions">Extra rules <span className="font-normal nx-muted">(optional)</span></label><textarea id="instructions" className="nx-input nx-textarea" style={{ minHeight: 75 }} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="e.g. Use blue buttons. Always show the menu. Never remove search." /><div className="mt-3 flex flex-wrap items-center gap-2"><label className="nx-button sm cursor-pointer"><Paperclip size={14} /> Add a file for reference<input type="file" multiple accept=".txt,.md,.json,.csv,.html" onChange={(e) => handleFiles(e.target.files)} className="hidden" /></label>{attachments.map((file, index) => <span key={index} className="nx-pill"><FileText size={12} />{file.name}<button type="button" onClick={() => setAttachments((a) => a.filter((_, i) => i !== index))}>×</button></span>)}</div></div>
        {error && <div className="rounded-xl px-4 py-3 text-[13px] font-semibold" style={{ background: "rgba(220,38,38,.1)", color: "var(--red)" }}>{error}</div>}
        <div className="flex items-center justify-between gap-3"><div className="text-[12px] nx-muted">Signed in as <strong style={{ color: "var(--ink)" }}>{userName}</strong> · Only you can see this</div><button type="submit" disabled={busy} className="nx-button primary" style={{ padding: "12px 20px" }}>{busy ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />}{planningMode === "instant" ? "Build my project" : "Make my plan"} <ArrowRight size={15} /></button></div>
      </form>
      <aside className="space-y-4 lg:sticky lg:top-[88px] lg:self-start">
        <div className="nx-card p-5"><div className="flex items-center gap-2 text-[14px] font-bold"><ShieldCheck size={17} style={{ color: "var(--mint)" }} /> What you get</div><ul className="mt-3 space-y-2.5 text-[12.5px] nx-muted"><li>• Real files you can edit — not just a picture</li><li>• Live preview of your actual app</li><li>• Your plan and rules, saved for next time</li><li>• Connect GitHub and deploy when ready</li></ul></div>
        <div className="nx-card p-5"><div className="text-[13px] font-bold">Ideas to try</div><div className="mt-3 space-y-2">{IDEAS.map((idea) => <button type="button" key={idea} onClick={() => setDescription(idea)} className="w-full rounded-lg border p-2.5 text-left text-[11.5px] leading-relaxed transition hover:border-[var(--brand)]" style={{ borderColor: "var(--border)", background: "var(--surface-2)" }}>{idea.slice(0, 95)}...</button>)}</div></div>
      </aside>
    </main>
  </div>;
}

export function NewProjectForm({ userName }: { userName: string }) {
  return <Suspense fallback={<div className="p-10 text-center">Loading…</div>}><NewProjectFormInner userName={userName} /></Suspense>;
}
