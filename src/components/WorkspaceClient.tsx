"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  Code2,
  Download,
  Eye,
  FileCode2,
  FilePlus2,
  FolderTree,
  GitBranch,
  History,
  Layers,
  ListChecks,
  Loader2,
  MessageSquare,
  Monitor,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  Save,
  Send,
  Settings,
  Smartphone,
  Sparkles,
  Terminal,
  Trash2,
  View,
  Zap,
} from "lucide-react";
import { Brand } from "./Brand";
import { ThemeToggle } from "./ThemeToggle";
import { CheckpointsModal, DeployModal, GitHubModal, type WorkspaceProject } from "./WorkspaceModals";
import type { AgentEvent, OperatingMode } from "@/lib/types";

export type WorkspaceFile = { id: string; path: string; content: string; updatedAt: string };
export type WorkspaceInstruction = { id: string; content: string; category: string; priority: number; isActive: boolean; createdAt: string };
export type WorkspaceMessage = { id: string; role: string; content: string; mode: string | null; providerUsed: string | null; modelUsed: string | null; createdAt: string };
export type WorkspaceBuild = { id: string; status: string; output: string; diagnostics: Array<{ file?: string; line?: number; message: string; severity: string }>; durationMs: number; previewVersion: number; createdAt: string };

type Bundle = {
  project: WorkspaceProject;
  files: WorkspaceFile[];
  instructions: WorkspaceInstruction[];
  messages: WorkspaceMessage[];
  builds: WorkspaceBuild[];
  checkpoints: Array<{ id: string; label: string; buildStatus: string; createdAt: string; fileCount: Array<{ path: string; content: string }> }>;
};

function renderMarkdownLines(text: string) {
  return text.split("\n").map((line, index) => {
    const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    const rendered = parts.map((part, i) => {
      if (part.startsWith("**") && part.endsWith("**")) return <strong key={i}>{part.slice(2, -2)}</strong>;
      if (part.startsWith("`") && part.endsWith("`")) return <code key={i} className="rounded bg-black/10 px-1 py-0.5 text-[11px]">{part.slice(1, -1)}</code>;
      return <span key={i}>{part}</span>;
    });
    return <div key={index} className={line.startsWith("## ") ? "mt-1 font-bold" : line.startsWith("- ") || /^\d+\. /.test(line) ? "pl-1" : line ? "min-h-[0.45em]" : "h-2"}>{rendered}</div>;
  });
}

export function WorkspaceClient({ initialBundle, integrations, providerStatus }: {
  initialBundle: Bundle;
  integrations: { github: boolean; vercel: boolean };
  providerStatus: { configuredProviders: number; allowPaidModels: boolean; monthlyBudgetCents: number };
}) {
  const [bundle, setBundle] = useState<Bundle>(initialBundle);
  const [selectedPath, setSelectedPath] = useState(initialBundle.files[0]?.path || "");
  const [draftContent, setDraftContent] = useState(initialBundle.files[0]?.content || "");
  const [dirty, setDirty] = useState(false);
  const [leftTab, setLeftTab] = useState<"files" | "instructions" | "history">("files");
  const [centerView, setCenterView] = useState<"preview" | "code">("preview");
  const [chatTab, setChatTab] = useState<"chat" | "plan">("chat");
  const [mobileTab, setMobileTab] = useState<"preview" | "code" | "chat" | "files">("preview");
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [previewHtml, setPreviewHtml] = useState<string>("");
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewNonce, setPreviewNonce] = useState(0);
  const [mode, setMode] = useState<OperatingMode>(initialBundle.files.length ? "chat" : "build");
  const [preference, setPreference] = useState("auto");
  const [prompt, setPrompt] = useState("");
  const [agentBusy, setAgentBusy] = useState(false);
  const [agentEvents, setAgentEvents] = useState<AgentEvent[]>([]);
  const [terminalOpen, setTerminalOpen] = useState(true);
  const [terminalExpanded, setTerminalExpanded] = useState(false);
  const [building, setBuilding] = useState(false);
  const [newFilePath, setNewFilePath] = useState("");
  const [showNewFile, setShowNewFile] = useState(false);
  const [instructionText, setInstructionText] = useState("");
  const [instructionCategory, setInstructionCategory] = useState("requirement");
  const [modal, setModal] = useState<"github" | "deploy" | "checkpoints" | null>(null);
  const [toast, setToast] = useState<{ message: string; error?: boolean } | null>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const quickPrompts = ["Explain the current architecture", "Switch accent to emerald green", "Add a customer feedback section", "Use a dark theme", "Rename the heading to Nova Studio"];

  const notify = useCallback((message: string, error = false) => {
    setToast({ message, error });
    setTimeout(() => setToast(null), 4200);
  }, []);

  const loadPreview = useCallback(async () => {
    setPreviewLoading(true);
    try {
      const res = await fetch(`/api/preview/${initialBundle.project.id}?v=${Date.now()}&n=${previewNonce}`, { cache: "no-store" });
      const html = await res.text();
      setPreviewHtml(res.ok ? html : `<html><body style="font-family:sans-serif;padding:28px;color:#334155"><h3>Preview unavailable</h3><p>${html.replace(/</g, "&lt;").slice(0, 250)}</p></body></html>`);
    } catch { setPreviewHtml("<html><body style='font-family:sans-serif;padding:28px'>Preview failed to load.</body></html>"); }
    finally { setPreviewLoading(false); }
  }, [initialBundle.project.id, previewNonce]);

  const refreshBundle = useCallback(async (keepDraft = false) => {
    const res = await fetch(`/api/projects/${initialBundle.project.id}`, { cache: "no-store" });
    if (!res.ok) return;
    const next: Bundle = await res.json();
    setBundle(next);
    if (!keepDraft) {
      const nextFile = next.files.find((f) => f.path === selectedPath) || next.files[0];
      if (nextFile) { setSelectedPath(nextFile.path); setDraftContent(nextFile.content); setDirty(false); }
    }
  }, [initialBundle.project.id, selectedPath]);

  useEffect(() => {
    if (!bundle.files.length || bundle.project.previewVersion === 0) return;
    let cancelled = false;
    fetch(`/api/preview/${initialBundle.project.id}?v=${Date.now()}`, { cache: "no-store" })
      .then(async (res) => ({ ok: res.ok, html: await res.text() }))
      .then(({ ok, html }) => {
        if (cancelled) return;
        setPreviewHtml(ok ? html : `<html><body style="font-family:sans-serif;padding:28px;color:#334155"><h3>Preview unavailable</h3><p>${html.replace(/</g, "&lt;").slice(0, 250)}</p></body></html>`);
        setPreviewLoading(false);
      })
      .catch(() => { if (!cancelled) { setPreviewHtml("<html><body style='font-family:sans-serif;padding:28px'>Preview failed to load.</body></html>"); setPreviewLoading(false); } });
    return () => { cancelled = true; };
  }, [bundle.project.previewVersion, bundle.files.length, initialBundle.project.id]);
  useEffect(() => { if (chatScrollRef.current) chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight; }, [bundle.messages.length, agentEvents.length]);

  const latestBuild = bundle.builds[0];
  function selectFile(file: WorkspaceFile) {
    if (dirty && !window.confirm("Discard unsaved changes in the current file?")) return;
    setSelectedPath(file.path);
    setDraftContent(file.content);
    setDirty(false);
    setCenterView("code");
    setMobileTab("code");
  }

  async function saveCurrentFile(autoBuild = false) {
    if (!selectedPath) return;
    const res = await fetch(`/api/projects/${bundle.project.id}/files`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: selectedPath, content: draftContent }) });
    const data = await res.json();
    if (!res.ok) { notify(data.error || "Save failed", true); return; }
    setDirty(false);
    if (autoBuild) { await runBuild(); } else await refreshBundle(true);
    notify(autoBuild ? "File saved and build started" : `Saved ${selectedPath}`);
  }

  async function createFile(event: React.FormEvent) {
    event.preventDefault();
    const path = newFilePath.trim();
    if (!path) return;
    const res = await fetch(`/api/projects/${bundle.project.id}/files`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path, content: path.endsWith(".md") ? `# ${path}\n` : `// ${path}\n` }) });
    const data = await res.json();
    if (!res.ok) { notify(data.error || "Could not create file", true); return; }
    setNewFilePath(""); setShowNewFile(false);
    await refreshBundle();
    const created = (data.files as WorkspaceFile[]).find((f) => f.path === path);
    if (created) { setSelectedPath(created.path); setDraftContent(created.content); setDirty(false); setCenterView("code"); }
    notify(`Created ${path}`);
  }

  async function deleteCurrentFile() {
    if (!selectedPath) return;
    if (!window.confirm(`Delete ${selectedPath}? A recovery checkpoint will be created first.`)) return;
    const res = await fetch(`/api/projects/${bundle.project.id}/files`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: selectedPath, action: "delete", confirmDestructive: true }) });
    if (!res.ok) { const data = await res.json(); notify(data.error || "Delete blocked", true); return; }
    await refreshBundle();
    notify(`Removed ${selectedPath} and saved checkpoint`);
  }

  async function runBuild() {
    if (dirty) await saveCurrentFile(false);
    setBuilding(true);
    setTerminalOpen(true);
    try {
      const res = await fetch(`/api/projects/${bundle.project.id}/build`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ checkpoint: false }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Build failed");
      await refreshBundle();
      if (data.result.status === "success") { setPreviewNonce((n) => n + 1); loadPreview(); notify(`Build verified · preview v${data.result.previewVersion}`); }
      else notify("Build failed — inspect Terminal diagnostics", true);
    } catch (err) { notify(err instanceof Error ? err.message : "Build failed", true); }
    finally { setBuilding(false); }
  }

  async function sendAgent(promptOverride?: string) {
    const text = (promptOverride || prompt).trim();
    if (!text || agentBusy) return;
    setAgentBusy(true);
    setPrompt("");
    setAgentEvents([{ type: "status", message: `Starting ${mode.toUpperCase()} session...` }]);
    setChatTab("chat");
    if (mode !== "plan") setMobileTab("chat");
    const localMessages: WorkspaceMessage[] = [{ id: `local-user-${Date.now()}`, role: "user", content: text, mode, providerUsed: null, modelUsed: null, createdAt: new Date().toISOString() }];
    setBundle((current) => ({ ...current, messages: [...current.messages, ...localMessages] }));
    try {
      const response = await fetch(`/api/projects/${bundle.project.id}/agent`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt: text, mode, preference }) });
      if (!response.ok || !response.body) {
        const err = await response.json().catch(() => ({ error: "Agent request failed" }));
        throw new Error(err.error || "Agent request failed");
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finalMessage = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          try {
            const event = JSON.parse(line.slice(6)) as AgentEvent & { ok?: boolean };
            if (event.type === "status" || event.type === "model" || event.type === "tool" || event.type === "diff" || event.type === "build" || event.type === "fallback" || event.type === "error") {
              setAgentEvents((current) => [...current.slice(-14), event]);
            }
            if (event.type === "final") {
              finalMessage = event.message;
              setBundle((current) => ({ ...current, messages: [...current.messages.filter((m) => !m.id.startsWith("local-assistant-")), { id: `local-assistant-${Date.now()}`, role: "assistant", content: event.message, mode, providerUsed: null, modelUsed: null, createdAt: new Date().toISOString() }] }));
            }
          } catch { /* partial SSE frame */ }
        }
      }
      await refreshBundle();
      if (bundle.files.length > 0) { setPreviewNonce((n) => n + 1); loadPreview(); }
      if (finalMessage) notify("Agent session complete");
    } catch (err) { notify(err instanceof Error ? err.message : "Agent stopped", true); }
    finally { setAgentBusy(false); }
  }

  async function approvePlanAndBuild() {
    const res = await fetch(`/api/projects/${bundle.project.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ approvePlan: true }) });
    if (!res.ok) { notify("Could not approve plan", true); return; }
    await refreshBundle();
    setMode("build");
    await sendAgent("Implement the approved architecture plan now. Generate all required source files and run an isolated build verification.");
  }

  async function addInstruction(event: React.FormEvent) {
    event.preventDefault();
    if (instructionText.trim().length < 4) return;
    const res = await fetch(`/api/projects/${bundle.project.id}/instructions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: instructionText.trim(), category: instructionCategory, priority: 10 }) });
    if (!res.ok) { notify("Could not save instruction", true); return; }
    setInstructionText("");
    await refreshBundle();
    notify("Project instruction saved and added to agent context");
  }

  async function toggleInstruction(instruction: WorkspaceInstruction) {
    await fetch(`/api/projects/${bundle.project.id}/instructions`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ instructionId: instruction.id, isActive: !instruction.isActive }) });
    await refreshBundle();
  }

  async function removeInstruction(id: string) {
    await fetch(`/api/projects/${bundle.project.id}/instructions?instructionId=${id}`, { method: "DELETE" });
    await refreshBundle();
    notify("Instruction removed");
  }

  const planSteps = Array.isArray(bundle.project.plan?.steps) ? bundle.project.plan.steps as Array<{ phase: string; title: string; details: string; files?: string[] }> : [];
  const specFeatures = Array.isArray(bundle.project.specification?.coreFeatures) ? bundle.project.specification.coreFeatures as string[] : [];
  const activeInstructions = bundle.instructions.filter((i) => i.isActive).length;
  const lineNumbers = draftContent.split("\n").map((_, i) => i + 1).join("\n");

  function selectMobileTab(tab: "preview" | "code" | "chat" | "files") {
    setMobileTab(tab);
    if (tab === "preview" || tab === "code") setCenterView(tab);
    if (tab === "chat") setChatTab("chat");
  }

  return <div className="ws-shell">
    <header className="ws-topbar">
      <div className="flex min-w-0 items-center gap-2.5"><Link href="/dashboard" className="nx-button sm ghost" style={{ padding: 6 }} title="Dashboard"><ArrowLeft size={16} /></Link><div className="ws-hide-mobile"><Brand compact href="/dashboard" /></div><span className="hidden text-[12px] sm:inline" style={{ color: "var(--border)" }}>/</span><strong className="truncate text-[13.5px]">{bundle.project.name}</strong><span className={`nx-pill hidden md:inline-flex ${bundle.project.lastBuildStatus === "success" ? "success" : bundle.project.lastBuildStatus === "failed" ? "error" : "warning"}`}>{bundle.project.lastBuildStatus === "success" ? `Built v${bundle.project.previewVersion}` : bundle.project.lastBuildStatus === "failed" ? "Build issue" : "Draft"}</span></div>
      <div className="flex items-center gap-1.5">
        <button className="nx-button sm ws-hide-mobile" onClick={() => setModal("checkpoints")} title="Checkpoints"><History size={14} /> <span className="hidden xl:inline">History</span></button>
        <button className="nx-button sm" onClick={() => setModal("github")} title="GitHub sync"><GitBranch size={14} /> <span className="ws-hide-mobile">{bundle.project.repositoryFullName ? "Synced" : "GitHub"}</span></button>
        <button className="nx-button sm" onClick={() => setModal("deploy")} title="Deploy with Vercel"><Rocket size={14} /> <span className="ws-hide-mobile">{bundle.project.deploymentUrl ? "Live" : "Deploy"}</span></button>
        <button className="nx-button sm" onClick={runBuild} disabled={building}><Play size={13} /> <span className="ws-hide-mobile">{building ? "Building" : "Build"}</span></button>
        <a href={`/api/projects/${bundle.project.id}/download`} className="nx-button sm ws-hide-mobile" title="Download project ZIP"><Download size={14} /></a>
        <Link href="/settings" className="nx-button sm ghost ws-hide-mobile" title="Settings"><Settings size={15} /></Link>
        <ThemeToggle />
      </div>
    </header>

    <div className="ws-toolbar">
      <div className="flex items-center gap-2"><span className="text-[11px] font-bold nx-muted">AGENT MODE</span>{(["plan", "build", "chat"] as OperatingMode[]).map((item) => <button key={item} onClick={() => setMode(item)} className="rounded-lg px-2.5 py-1.5 text-[11.5px] font-bold uppercase tracking-wide transition" style={{ background: mode === item ? "var(--brand)" : "var(--surface)", color: mode === item ? "#fff" : "var(--muted)", border: `1px solid ${mode === item ? "var(--brand)" : "var(--border)"}` }}>{item}</button>)}<span className="ml-2 hidden text-[11px] nx-muted lg:inline">{mode === "plan" ? "Analyze before modifying" : mode === "build" ? "Create, edit & compile" : "Read-only Q&A"}</span></div>
      <div className="flex items-center gap-2"><span className="text-[11px] nx-muted">Model:</span><select className="rounded-lg border px-2 py-1 text-[11.5px] font-semibold" style={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--ink)" }} value={preference} onChange={(e) => setPreference(e.target.value)}><option value="auto">Auto route</option><option value="local">Local Architect (free)</option><option value="openai">OpenAI</option><option value="anthropic">Anthropic</option><option value="gemini">Gemini</option><option value="deepseek">DeepSeek</option></select><span className={`nx-pill hidden md:inline-flex ${providerStatus.allowPaidModels && providerStatus.monthlyBudgetCents > 0 ? "success" : "warning"}`}>{providerStatus.allowPaidModels && providerStatus.monthlyBudgetCents > 0 ? `${providerStatus.configuredProviders} external key(s)` : "Local·no paid calls"}</span></div>
    </div>

    <div className="ws-mobile-tabs">{([["preview", Eye, "Preview"], ["code", Code2, "Code"], ["chat", Bot, "AI Agent"], ["files", FolderTree, "Files & Rules"]] as const).map(([id, Icon, label]) => <button key={id} onClick={() => selectMobileTab(id)} className="flex flex-1 items-center justify-center gap-1.5 py-2.5 text-[11.5px] font-bold" style={{ color: mobileTab === id ? "var(--brand)" : "var(--muted)", borderBottom: mobileTab === id ? "2px solid var(--brand)" : "2px solid transparent" }}><Icon size={14} />{label}</button>)}</div>

    <div className="ws-main" data-mobile-view={mobileTab}>
      <aside className="ws-left">
        <div className="ws-panel-tabs"><button className={`ws-panel-tab ${leftTab === "files" ? "active" : ""}`} onClick={() => setLeftTab("files")}><FolderTree size={13} /> Files</button><button className={`ws-panel-tab ${leftTab === "instructions" ? "active" : ""}`} onClick={() => setLeftTab("instructions")}><ListChecks size={13} /> Rules</button><button className={`ws-panel-tab ${leftTab === "history" ? "active" : ""}`} onClick={() => setLeftTab("history")}><History size={13} /> Plan</button></div>
        {leftTab === "files" && <div className="flex min-h-0 flex-1 flex-col"><div className="flex items-center justify-between border-b px-3 py-2" style={{ borderColor: "var(--border)" }}><span className="text-[11px] font-bold nx-muted">{bundle.files.length} FILES</span><button className="nx-button sm ghost" style={{ padding: 4 }} onClick={() => setShowNewFile((v) => !v)} title="New file"><FilePlus2 size={14} /></button></div>
          {showNewFile && <form onSubmit={createFile} className="space-y-1.5 border-b p-2" style={{ borderColor: "var(--border)" }}><input className="nx-input" style={{ padding: 6, fontSize: 11 }} placeholder="src/components/Header.tsx" value={newFilePath} onChange={(e) => setNewFilePath(e.target.value)} autoFocus /><button className="nx-button primary sm" type="submit" style={{ padding: 5 }}>Create file</button></form>}
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">{bundle.files.map((file) => <button key={file.path} className={`ws-file-row ${selectedPath === file.path ? "active" : ""}`} onClick={() => selectFile(file)} title={file.path}><FileCode2 size={13} className="shrink-0" /><span className="truncate">{file.path}</span></button>)}{bundle.files.length === 0 && <div className="p-3 text-[11.5px] nx-muted">No source files yet. Approve the plan or switch to Build mode.</div>}</div>
          <div className="border-t p-2" style={{ borderColor: "var(--border)" }}><button className="nx-button sm w-full" onClick={() => setModal("checkpoints")}><History size={12} /> {bundle.checkpoints.length} checkpoints</button></div>
        </div>}
        {leftTab === "instructions" && <div className="flex min-h-0 flex-1 flex-col"><div className="border-b p-2.5 text-[11px] nx-muted" style={{ borderColor: "var(--border)" }}>{activeInstructions} active instructions enforced in every AI session.</div><form onSubmit={addInstruction} className="space-y-2 border-b p-2.5" style={{ borderColor: "var(--border)" }}><select className="nx-input" style={{ padding: 6, fontSize: 11 }} value={instructionCategory} onChange={(e) => setInstructionCategory(e.target.value)}><option value="requirement">Requirement</option><option value="design">Design</option><option value="stack">Technology stack</option><option value="preference">Preference</option></select><textarea className="nx-input" style={{ padding: 7, fontSize: 11, minHeight: 58 }} placeholder="Never remove the analytics chart..." value={instructionText} onChange={(e) => setInstructionText(e.target.value)} /><button className="nx-button primary sm" type="submit" disabled={instructionText.trim().length < 4}><Plus size={12} /> Add instruction</button></form><div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2">{bundle.instructions.map((item) => <div key={item.id} className="rounded-lg border p-2 text-[11px]" style={{ borderColor: "var(--border)", background: item.isActive ? "var(--surface-2)" : "transparent", opacity: item.isActive ? 1 : .55 }}><div className="flex items-center justify-between"><span className="font-bold">{item.category}</span><div className="flex gap-1"><button onClick={() => toggleInstruction(item)} className="text-[10px] underline">{item.isActive ? "Mute" : "Enable"}</button><button onClick={() => removeInstruction(item.id)} className="text-red-500"><Trash2 size={11} /></button></div></div><div className="mt-1 leading-relaxed">{item.content}</div></div>)}</div></div>}
        {leftTab === "history" && <div className="min-h-0 flex-1 overflow-y-auto p-3 text-[11.5px]"><div className="font-bold">Project specification</div><p className="nx-muted mt-1 leading-relaxed">{String(bundle.project.specification?.summary || bundle.project.description)}</p><div className="mt-3 font-bold">Approved plan</div>{planSteps.length > 0 ? <div className="mt-1.5 space-y-2">{planSteps.map((step) => <div key={step.phase} className="rounded-lg border p-2" style={{ borderColor: "var(--border)", background: "var(--surface-2)" }}><div className="font-bold">{step.phase}. {step.title}</div><div className="nx-muted mt-0.5 text-[10.5px]">{step.details}</div></div>)}</div> : <p className="nx-muted">No plan steps yet.</p>}</div>}
      </aside>

      <section className="ws-center">
        <div className="flex h-[44px] flex-none items-center justify-between border-b px-3" style={{ borderColor: "var(--border)", background: "var(--surface)" }}><div className="flex items-center gap-1"><button className={`ws-panel-tab ${centerView === "preview" ? "active" : ""}`} onClick={() => { setCenterView("preview"); setMobileTab("preview"); }}><Eye size={13} /> Live Preview</button><button className={`ws-panel-tab ${centerView === "code" ? "active" : ""}`} onClick={() => { setCenterView("code"); setMobileTab("code"); }}><Code2 size={13} /> Code Editor</button></div><div className="flex items-center gap-2 text-[11px] nx-muted">{centerView === "preview" ? <><span className="nx-pill success" style={{ fontSize: 10 }}>LIVE BUILD v{bundle.project.previewVersion}</span><button className="nx-button sm ghost" style={{ padding: 5 }} onClick={() => setViewport("desktop")} title="Desktop preview"><Monitor size={14} /></button><button className="nx-button sm ghost" style={{ padding: 5 }} onClick={() => setViewport("mobile")} title="Mobile preview"><Smartphone size={14} /></button><button className="nx-button sm ghost" style={{ padding: 5 }} onClick={() => { setPreviewNonce((n) => n + 1); loadPreview(); }} title="Refresh preview"><RefreshCw size={13} /></button></> : <><span className="hidden sm:inline">{selectedPath || "No file selected"}</span>{selectedPath && <><button className="nx-button sm" onClick={() => saveCurrentFile(false)} disabled={!dirty}><Save size={12} /> Save</button><button className="nx-button sm" onClick={() => saveCurrentFile(true)} disabled={building}><Zap size={12} /> Save & Build</button><button className="nx-button sm danger" onClick={deleteCurrentFile} title="Delete file"><Trash2 size={12} /></button></>}</>}</div></div>

        {centerView === "preview" ? <div className="ws-preview-wrap">
          {bundle.project.lastBuildStatus === "failed" && <div className="rounded-xl border px-3 py-2 text-[11.5px] font-semibold" style={{ background: "rgba(220,38,38,.1)", color: "var(--red)", borderColor: "rgba(220,38,38,.2)" }}>Last build failed. Inspect diagnostics in Terminal below or ask the Build agent to fix the error.</div>}
          {bundle.files.length === 0 ? <div className="nx-card flex flex-1 flex-col items-center justify-center p-8 text-center"><Sparkles size={28} style={{ color: "var(--brand)" }} /><h3 className="mt-3 text-lg font-bold">Ready to build your project</h3><p className="nx-muted mt-1 max-w-md text-[13px]">Review the architecture plan in the AI panel, then approve and build to generate real source files and a live preview.</p><button className="nx-button primary mt-4" onClick={approvePlanAndBuild}><Sparkles size={14} /> Approve plan & build</button></div> : <div className={`ws-browser mx-auto w-full transition-all ${viewport === "mobile" ? "max-w-[390px]" : "max-w-full"}`}><div className="ws-browser-bar"><div className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-rose-400" /><span className="h-2 w-2 rounded-full bg-amber-400" /><span className="h-2 w-2 rounded-full bg-emerald-400" /><span className="ml-2 rounded-md px-2 py-0.5 font-mono text-[10.5px] nx-muted" style={{ background: "var(--surface-2)" }}>preview://{bundle.project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}</span></div><div className="flex items-center gap-1.5 text-[10.5px] nx-muted">{previewLoading && <Loader2 size={12} className="animate-spin" />}<span>Sandboxed iframe</span></div></div><div className="relative min-h-0 flex-1">{previewHtml ? <iframe title="Generated application preview" sandbox="allow-scripts allow-forms allow-modals" srcDoc={previewHtml} className="ws-iframe" /> : <div className="flex h-full items-center justify-center text-[13px] nx-muted">{previewLoading ? "Compiling live preview..." : "Run a build to display the live application."}</div>}{previewLoading && previewHtml && <div className="pointer-events-none absolute right-3 top-3 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold shadow" style={{ background: "var(--surface)", color: "var(--brand)" }}>Refreshing...</div>}</div></div>}
        </div> : <div className="ws-code-area">{selectedPath ? <><div className="ws-code-top"><div className="flex items-center gap-2"><FileCode2 size={14} style={{ color: "#a5b4fc" }} /><span>{selectedPath}</span>{dirty && <span className="text-amber-400">• unsaved</span>}</div><span className="text-[11px] text-slate-400">{draftContent.split("\n").length} lines · {(Buffer.byteLength(draftContent) / 1024).toFixed(1)} KB</span></div><div className="ws-code-editor"><div className="ws-code-gutter">{lineNumbers}</div><textarea spellCheck={false} className="ws-code-textarea" value={draftContent} onChange={(e) => { setDraftContent(e.target.value); setDirty(true); }} onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "s") { e.preventDefault(); saveCurrentFile(false); } if (e.key === "Tab") { e.preventDefault(); const target = e.currentTarget; const start = target.selectionStart; const end = target.selectionEnd; const next = draftContent.slice(0, start) + "  " + draftContent.slice(end); setDraftContent(next); setDirty(true); requestAnimationFrame(() => { target.selectionStart = target.selectionEnd = start + 2; }); } }} /></div></> : <div className="flex flex-1 items-center justify-center text-[13px] text-slate-400">Select a file in Explorer or create a new one.</div>}</div>}

        <div className={`ws-terminal ${terminalOpen ? "" : "collapsed"}`}><div className="flex h-9 flex-none items-center justify-between border-b border-white/10 px-3 text-[11px] font-bold text-slate-300"><button className="flex items-center gap-2" onClick={() => setTerminalOpen((v) => !v)}><Terminal size={13} /> Terminal & Diagnostics {latestBuild && <span className={latestBuild.status === "success" ? "text-emerald-400" : "text-rose-400"}>({latestBuild.status})</span>}</button><div className="flex items-center gap-2">{terminalOpen && <button className="text-[10.5px] text-slate-400 hover:text-white" onClick={() => setTerminalExpanded((v) => !v)}>{terminalExpanded ? "Compact" : "Expand"}</button>}<button className="text-slate-400 hover:text-white" onClick={() => setTerminalOpen((v) => !v)}>{terminalOpen ? "−" : "+"}</button></div></div>{terminalOpen && <div className={`min-h-0 flex-1 overflow-auto p-3 font-mono text-[11px] leading-relaxed ${terminalExpanded ? "max-h-[420px]" : ""}`}>{latestBuild ? <><pre className="m-0 whitespace-pre-wrap text-slate-300">{latestBuild.output}</pre>{latestBuild.diagnostics.filter((d) => d.severity === "error").map((d, i) => <div key={i} className="mt-1 text-rose-400">{d.file ? `${d.file}${d.line ? `:${d.line}` : ""}: ` : ""}{d.message}</div>)}</> : <div className="text-slate-400">No build output yet. Click Build in the top toolbar to validate and compile source files.</div>}</div>}</div>
      </section>

      <aside className="ws-right">
        <div className="ws-panel-tabs"><button className={`ws-panel-tab ${chatTab === "chat" ? "active" : ""}`} onClick={() => setChatTab("chat")}><MessageSquare size={13} /> AI Agent</button><button className={`ws-panel-tab ${chatTab === "plan" ? "active" : ""}`} onClick={() => setChatTab("plan")}><Layers size={13} /> Plan & Spec</button></div>
        {chatTab === "chat" ? <>
          <div className="flex items-center justify-between border-b px-3 py-2 text-[11px]" style={{ borderColor: "var(--border)", background: "var(--surface-2)" }}><span className="font-semibold">{activeInstructions} active rule{activeInstructions === 1 ? "" : "s"} applied</span><button className="font-bold underline" style={{ color: "var(--brand)" }} onClick={() => { setLeftTab("instructions"); setMobileTab("files"); }}>Manage rules</button></div>
          <div ref={chatScrollRef} className="ws-chat-scroll">{bundle.messages.map((message) => <div key={message.id} className={`ws-chat-bubble ${message.role === "user" ? "user" : ""}`}><div className="mb-1 flex items-center justify-between gap-2 text-[10.5px] font-bold nx-muted"><span>{message.role === "user" ? "YOU" : message.providerUsed ? message.providerUsed.toUpperCase() : "NEXLY"}</span>{message.mode && <span className="uppercase">{message.mode}</span>}</div><div className="break-words">{renderMarkdownLines(message.content)}</div></div>)}
            {agentEvents.filter((e) => e.type !== "final").map((event, index) => <div key={index} className="rounded-lg border px-2.5 py-1.5 font-mono text-[10.5px] leading-relaxed" style={{ borderColor: "var(--border)", background: "var(--surface-2)", color: event.type === "error" || event.type === "fallback" ? "var(--red)" : "var(--muted)" }}>{event.type.toUpperCase()}: {event.message.slice(0, 260)}</div>)}
            {agentBusy && <div className="flex items-center gap-2 px-1 text-[12px] nx-muted"><Loader2 size={14} className="animate-spin" style={{ color: "var(--brand)" }} /> Working through tools & verification...</div>}
          </div>
          <div className="ws-chat-composer"><div className="flex gap-1 overflow-x-auto pb-1">{quickPrompts.map((qp) => <button key={qp} disabled={agentBusy} onClick={() => sendAgent(qp)} className="shrink-0 rounded-full border px-2 py-1 text-[10.5px] font-semibold transition hover:border-[var(--brand)]" style={{ borderColor: "var(--border)", background: "var(--surface-2)" }}>{qp}</button>)}</div><div className="flex gap-2"><textarea className="nx-input nx-textarea" style={{ minHeight: 64, maxHeight: 120, padding: 9, fontSize: 12 }} placeholder={mode === "plan" ? "Ask for a technical architecture plan..." : mode === "build" ? "Describe changes, features, or request a fix..." : "Ask about files, bugs, or architecture (read-only)..."} value={prompt} onChange={(e) => setPrompt(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendAgent(); } }} /><button className="nx-button primary" style={{ padding: "0 12px" }} disabled={agentBusy || !prompt.trim()} onClick={() => sendAgent()} title="Send prompt"><Send size={15} /></button></div><div className="flex items-center justify-between text-[10px] nx-muted"><span>Shift+Enter for new line · {mode === "chat" ? "Read-only inspection" : mode === "plan" ? "No file edits" : "Builds & verifies changes"}</span><span>{bundle.project.stack.toUpperCase()}</span></div></div>
        </> : <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-[12px]"><div><div className="nx-pill brand">PERSISTENT SPECIFICATION</div><p className="mt-2 leading-relaxed">{String(bundle.project.specification?.summary || bundle.project.description)}</p></div><div><div className="font-bold">Core capabilities</div><ul className="mt-1.5 space-y-1 nx-muted">{specFeatures.map((feature, idx) => <li key={idx}>• {feature}</li>)}</ul></div><div><div className="font-bold">Development roadmap</div><div className="mt-2 space-y-2">{planSteps.map((step) => <div key={step.phase} className="rounded-xl border p-2.5" style={{ borderColor: "var(--border)", background: "var(--surface-2)" }}><div className="font-bold">{step.phase}. {step.title}</div><div className="nx-muted mt-1 text-[11px]">{step.details}</div></div>)}</div></div>{!bundle.files.length && <button className="nx-button primary w-full" onClick={approvePlanAndBuild}><CheckCircle2 size={14} /> Approve plan & start build</button>}<div><div className="font-bold">Active project rules</div>{bundle.instructions.filter((i) => i.isActive).map((item) => <div key={item.id} className="mt-1.5 rounded-lg border p-2 text-[11px]" style={{ borderColor: "var(--border)" }}>{item.content}</div>)}{activeInstructions === 0 && <p className="nx-muted">No explicit rules saved yet. Add rules in the Rules tab.</p>}</div></div>}
      </aside>
    </div>

    {modal === "github" && <GitHubModal project={bundle.project} onClose={() => setModal(null)} onRefresh={() => refreshBundle()} notify={notify} />}
    {modal === "deploy" && <DeployModal project={bundle.project} onClose={() => setModal(null)} onRefresh={() => refreshBundle()} notify={notify} />}
    {modal === "checkpoints" && <CheckpointsModal project={bundle.project} checkpoints={bundle.checkpoints} onClose={() => setModal(null)} onRefresh={() => refreshBundle()} notify={notify} />}
    {toast && <div className="nx-toast" style={toast.error ? { background: "#b91c1c", color: "#fff" } : {}}>{toast.message}</div>}
  </div>;
}
