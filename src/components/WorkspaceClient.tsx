"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  FileDiff,
  FilePlus2,
  FileText,
  FolderTree,
  GitBranch,
  History,
  Image as ImageIcon,
  Layers,
  ListChecks,
  Loader2,
  LogOut,
  MessageSquare,
  Monitor,
  MoreHorizontal,
  Paperclip,
  Pin,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  Search,
  RotateCcw,
  Save,
  Send,
  Settings,
  Smartphone,
  Sparkles,
  Square,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { Brand } from "./Brand";
import { ThemeToggle } from "./ThemeToggle";
import { CheckpointsModal, DeployModal, GitHubModal, type WorkspaceProject } from "./WorkspaceModals";
import type { AgentEvent, OperatingMode } from "@/lib/types";

export type WorkspaceFile = { id: string; path: string; content: string; updatedAt: string };
export type WorkspaceInstruction = { id: string; content: string; category: string; priority: number; isActive: boolean; createdAt: string };
export type WorkspaceMessage = { id: string; role: string; content: string; mode: string | null; providerUsed: string | null; modelUsed: string | null; conversationId?: string | null; createdAt: string };
export type WorkspaceBuild = { id: string; status: string; output: string; diagnostics: Array<{ file?: string; line?: number; message: string; severity: string }>; durationMs: number; previewVersion: number; createdAt: string };
export type WorkspaceConversation = { id: string; title: string; createdAt: string; updatedAt: string };
export type WorkspaceAsset = { id: string; kind: string; name: string; mime: string; prompt: string | null; sizeBytes: number; createdAt: string };
export type WorkspaceProjectSummary = { id: string; name: string; status: string; lastBuildStatus: string; isPinned: boolean; updatedAt: string };

type Bundle = {
  project: WorkspaceProject & { isPinned?: boolean };
  files: WorkspaceFile[];
  instructions: WorkspaceInstruction[];
  messages: WorkspaceMessage[];
  builds: WorkspaceBuild[];
  checkpoints: Array<{ id: string; label: string; buildStatus: string; createdAt: string; fileCount: Array<{ path: string; content: string }> }>;
  conversations?: WorkspaceConversation[];
  assets?: WorkspaceAsset[];
};

type ComposerAttachment = { name: string; content: string; kind: string };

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

function fileExtension(path: string) {
  const match = path.match(/\.([a-z0-9]+)$/i);
  return match ? match[1].toLowerCase() : "";
}

export function WorkspaceClient({ initialBundle, allProjects: initialProjects, currentUser, integrations, providerStatus }: {
  initialBundle: Bundle;
  allProjects: WorkspaceProjectSummary[];
  currentUser: { id: string; name: string; email: string };
  integrations: { github: boolean; vercel: boolean };
  providerStatus: { configuredProviders: number; allowPaidModels: boolean; monthlyBudgetCents: number };
}) {
  const router = useRouter();
  const [bundle, setBundle] = useState<Bundle>(initialBundle);
  const [allProjects, setAllProjects] = useState<WorkspaceProjectSummary[]>(initialProjects);
  const [selectedPath, setSelectedPath] = useState(initialBundle.files[0]?.path || "");
  const [draftContent, setDraftContent] = useState(initialBundle.files[0]?.content || "");
  const [dirty, setDirty] = useState(false);
  const [rightTab, setRightTab] = useState<"preview" | "code" | "files">("preview");
  const [mobileTab, setMobileTab] = useState<"preview" | "code" | "chat" | "files">("chat");
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [previewHtml, setPreviewHtml] = useState<string>("");
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewNonce, setPreviewNonce] = useState(0);
  const [mode, setMode] = useState<OperatingMode>(initialBundle.files.length ? "chat" : "build");
  const [panelWidths, setPanelWidths] = useState<{ left: number; right: number }>(() => {
    try {
      const raw = localStorage.getItem("nexly-ws-panels");
      if (raw) { const p = JSON.parse(raw) as { left?: number; right?: number }; return { left: Math.min(560, Math.max(300, p.left ?? 400)), right: Math.min(900, Math.max(320, p.right ?? 512)) }; }
    } catch { /* ignore */ }
    return { left: 400, right: 512 };
  });
  const [resizing, setResizing] = useState(false);
  const [preference, setPreference] = useState("auto");
  const [prompt, setPrompt] = useState("");
  const [agentBusy, setAgentBusy] = useState(false);
  const [agentEvents, setAgentEvents] = useState<AgentEvent[]>([]);
  const [streamingText, setStreamingText] = useState("");
  const [building, setBuilding] = useState(false);
  const [newFilePath, setNewFilePath] = useState("");
  const [showNewFile, setShowNewFile] = useState(false);
  const [instructionText, setInstructionText] = useState("");
  const [instructionCategory, setInstructionCategory] = useState("requirement");
  const [modal, setModal] = useState<"github" | "deploy" | "checkpoints" | null>(null);
  const [toast, setToast] = useState<{ message: string; error?: boolean } | null>(null);
  const [showPlan, setShowPlan] = useState(false);
  const [topMenuOpen, setTopMenuOpen] = useState(false);
  const [projMenuOpen, setProjMenuOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [showEvents, setShowEvents] = useState(false);
  const [diagOpen, setDiagOpen] = useState(false);
  const [diagDismissedId, setDiagDismissedId] = useState<string | null>(null);
  const [chatsOpen, setChatsOpen] = useState(false);
  const [fileQuery, setFileQuery] = useState("");
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [lastFailed, setLastFailed] = useState<{ prompt: string; mode: OperatingMode; attachments: ComposerAttachment[] } | null>(null);
  const [lastChangedPaths, setLastChangedPaths] = useState<string[]>([]);
  const [imagePrompt, setImagePrompt] = useState("");
  const [assetBusy, setAssetBusy] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const quickPrompts = ["Explain the current architecture", "Add a customer feedback section", "Rename the heading to Nova Studio"];

  const sortedConversations = [...(bundle.conversations || [])].sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
  const defaultConversationId = [...(bundle.conversations || [])].sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt))[0]?.id || null;
  const [activeConversationId, setActiveConversationId] = useState<string | null>(sortedConversations[0]?.id || null);
  const activeConversation = sortedConversations.find((c) => c.id === activeConversationId) || null;
  const visibleMessages = bundle.messages.filter((m) => {
    if (activeConversationId && m.conversationId === activeConversationId) return true;
    if (!m.conversationId && activeConversationId === defaultConversationId) return true;
    return false;
  });

  const notify = useCallback((message: string, error = false) => {
    setToast({ message, error });
    setTimeout(() => setToast(null), 4200);
  }, []);

  const loadPreview = useCallback(async () => {
    setPreviewLoading(true);
    try {
      const res = await fetch(`/api/preview/${bundle.project.id}?v=${Date.now()}&n=${previewNonce}`, { cache: "no-store" });
      const html = await res.text();
      setPreviewHtml(res.ok ? html : `<html><body style="font-family:sans-serif;padding:28px;color:#334155"><h3>Preview unavailable</h3><p>${html.replace(/</g, "&lt;").slice(0, 250)}</p></body></html>`);
    } catch { setPreviewHtml("<html><body style='font-family:sans-serif;padding:28px'>Preview failed to load.</body></html>"); }
    finally { setPreviewLoading(false); }
  }, [bundle.project.id, previewNonce]);

  const refreshBundle = useCallback(async (keepDraft = false) => {
    const res = await fetch(`/api/projects/${bundle.project.id}`, { cache: "no-store" });
    if (!res.ok) return;
    const next: Bundle = await res.json();
    setBundle(next);
    if (!keepDraft) {
      const nextFile = next.files.find((f) => f.path === selectedPath) || next.files[0];
      if (nextFile) { setSelectedPath(nextFile.path); setDraftContent(nextFile.content); setDirty(false); }
    }
  }, [bundle.project.id, selectedPath]);

  useEffect(() => {
    if (!bundle.files.length || bundle.project.previewVersion === 0) return;
    let cancelled = false;
    fetch(`/api/preview/${bundle.project.id}?v=${Date.now()}`, { cache: "no-store" })
      .then(async (res) => ({ ok: res.ok, html: await res.text() }))
      .then(({ ok, html }) => {
        if (cancelled) return;
        setPreviewHtml(ok ? html : `<html><body style="font-family:sans-serif;padding:28px;color:#334155"><h3>Preview unavailable</h3><p>${html.replace(/</g, "&lt;").slice(0, 250)}</p></body></html>`);
        setPreviewLoading(false);
      })
      .catch(() => { if (!cancelled) { setPreviewHtml("<html><body style='font-family:sans-serif;padding:28px'>Preview failed to load.</body></html>"); setPreviewLoading(false); } });
    return () => { cancelled = true; };
  }, [bundle.project.previewVersion, bundle.files.length, bundle.project.id]);

  useEffect(() => { if (chatScrollRef.current) chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight; }, [bundle.messages.length, agentEvents.length, streamingText]);

  const latestBuild = bundle.builds[0];
  const latestBuildFailed = latestBuild?.status === "failed";
  const latestBuildId = latestBuild?.id;
  const diagVisible = diagOpen || (latestBuildFailed && diagDismissedId !== latestBuildId);
  function toggleDiag() {
    if (diagVisible) { setDiagOpen(false); if (latestBuildFailed && latestBuildId) setDiagDismissedId(latestBuildId); }
    else { setDiagDismissedId(null); setDiagOpen(true); }
  }

  type ChangeRow = { key: string; path: string; kind: "modified" | "added" | "deleted" | "unchanged"; before: string; after: string; added: number; removed: number };
  const changesData = useMemo(() => {
    const current = new Map(bundle.files.map((f) => [f.path, f.content]));
    const checkpoint = bundle.checkpoints[0];
    const prior = new Map<string, string>();
    if (checkpoint) {
      const snap = (checkpoint as { fileCount?: { path: string; content: string }[] }).fileCount;
      for (const f of snap ?? []) prior.set(f.path, f.content);
    }
    const countLines = (s: string) => (s ? s.split("\n").length : 0);
    const rows: ChangeRow[] = [];
    const all = new Set<string>([...current.keys(), ...prior.keys()]);
    for (const path of [...all].sort((a, b) => a.localeCompare(b))) {
      const after = current.get(path) ?? "";
      const before = prior.get(path) ?? "";
      const inCurrent = current.has(path);
      const inPrior = prior.has(path);
      if (inCurrent && inPrior && before === after) { rows.push({ key: path, path, kind: "unchanged", before, after, added: 0, removed: 0 }); continue; }
      const kind: ChangeRow["kind"] = !inPrior ? "added" : !inCurrent ? "deleted" : "modified";
      rows.push({ key: path, path, kind, before, after, added: after ? countLines(after) : 0, removed: before ? countLines(before) : 0 });
    }
    const changed = rows.filter((r) => r.kind !== "unchanged");
    return { checkpoint, rows, changed, hasCheckpoint: Boolean(checkpoint) };
  }, [bundle.files, bundle.checkpoints]);

  function startPanelResize() {
    return (e: React.PointerEvent) => {
      e.preventDefault();
      setResizing(true);
      const startX = e.clientX;
      const start = panelWidths.left;
      const move = (ev: PointerEvent) => setPanelWidths((p) => ({ ...p, left: Math.min(560, Math.max(300, start + (ev.clientX - startX))) }));
      const up = () => {
        setResizing(false);
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        setPanelWidths((cur) => { try { localStorage.setItem("nexly-ws-panels", JSON.stringify(cur)); } catch { /* ignore */ } return cur; });
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    };
  }
  const assets = bundle.assets || [];
  const planSteps = Array.isArray(bundle.project.plan?.steps) ? bundle.project.plan.steps as Array<{ phase: string; title: string; details: string; files?: string[] }> : [];
  const specFeatures = Array.isArray(bundle.project.specification?.coreFeatures) ? bundle.project.specification.coreFeatures as string[] : [];
  const activeInstructions = bundle.instructions.filter((i) => i.isActive).length;
  const lineNumbers = draftContent.split("\n").map((_, i) => i + 1).join("\n");
  const filteredProjects = allProjects;
  const pinnedProjects = filteredProjects.filter((p) => p.isPinned);
  const filteredConversations = sortedConversations;

  function openRight(tab: "preview" | "code" | "files") {
    setRightTab(tab);
    setMobileTab(tab);
  }

  function selectFile(file: WorkspaceFile) {
    if (dirty && !window.confirm("Discard unsaved changes in the current file?")) return;
    setSelectedPath(file.path);
    setDraftContent(file.content);
    setDirty(false);
    openRight("code");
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
    if (created) { setSelectedPath(created.path); setDraftContent(created.content); setDirty(false); openRight("code"); }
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
    openRight("preview");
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

  async function handleComposerFiles(files: FileList | null) {
    if (!files) return;
    const next: ComposerAttachment[] = [];
    for (const file of Array.from(files).slice(0, 4)) {
      if (file.size > 250_000) { notify(`${file.name} exceeds the 250 KB attachment limit.`, true); continue; }
      if (file.type.startsWith("image/")) {
        next.push({ name: file.name, kind: "image", content: `[Image attached: ${file.name} (${(file.size / 1024).toFixed(1)} KB). Reference it by name in your request; connect an AI provider key in Settings for vision-capable models.]` });
      } else {
        const text = await file.text();
        next.push({ name: file.name, kind: "text", content: text.slice(0, 18_000) });
      }
    }
    if (next.length) setAttachments((current) => [...current, ...next].slice(0, 4));
  }

  async function sendAgent(promptOverride?: string, retryOf?: { prompt: string; mode: OperatingMode; attachments: ComposerAttachment[] }) {
    const source = retryOf || { prompt: (promptOverride ?? prompt).trim(), mode, attachments };
    const text = source.prompt.trim();
    if (!text || agentBusy) return;
    const sendAttachments = retryOf ? source.attachments : attachments;
    const sendMode = retryOf ? source.mode : mode;
    setAgentBusy(true);
    setLastFailed(null);
    if (!retryOf) setPrompt("");
    setAttachments([]);
    setStreamingText("");
    setAgentEvents([{ type: "status", message: `Starting ${sendMode.toUpperCase()} session...` }]);
    if (window.innerWidth <= 880) setMobileTab("chat");
    const localMessages: WorkspaceMessage[] = [{ id: `local-user-${Date.now()}`, role: "user", content: text, mode: sendMode, providerUsed: null, modelUsed: null, conversationId: activeConversationId, createdAt: new Date().toISOString() }];
    setBundle((current) => ({ ...current, messages: [...current.messages, ...localMessages] }));
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const response = await fetch(`/api/projects/${bundle.project.id}/agent`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: text, mode: sendMode, preference, conversationId: activeConversationId || undefined, attachments: sendAttachments }),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        const err = await response.json().catch(() => ({ error: "Agent request failed" }));
        throw new Error(err.error || "Agent request failed");
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finalMessage = "";
      let sawError = false;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          try {
            const event = JSON.parse(line.slice(6)) as AgentEvent & { ok?: boolean; changedPaths?: string[] };
            if (event.type === "delta") {
              setStreamingText((current) => current + event.message);
            } else if ((event.type as string) === "done") {
              if (event.changedPaths?.length) setLastChangedPaths(event.changedPaths);
            } else if (["status", "model", "tool", "diff", "build", "fallback", "error", "plan"].includes(event.type)) {
              if (event.type === "error") sawError = true;
              setAgentEvents((current) => [...current.slice(-14), event]);
            }
            if (event.type === "final") {
              finalMessage = event.message;
              setStreamingText("");
              setBundle((current) => ({ ...current, messages: [...current.messages.filter((m) => !m.id.startsWith("local-assistant-")), { id: `local-assistant-${Date.now()}`, role: "assistant", content: event.message, mode: sendMode, providerUsed: null, modelUsed: null, conversationId: activeConversationId, createdAt: new Date().toISOString() }] }));
            }
          } catch { /* partial SSE frame */ }
        }
      }
      await refreshBundle();
      if (bundle.files.length > 0 || finalMessage) { setPreviewNonce((n) => n + 1); loadPreview(); }
      if (sawError) setLastFailed({ prompt: text, mode: sendMode, attachments: sendAttachments });
      else if (finalMessage) notify("Agent session complete");
    } catch (err) {
      const aborted = err instanceof DOMException && err.name === "AbortError";
      setStreamingText("");
      setLastFailed({ prompt: text, mode: sendMode, attachments: sendAttachments });
      notify(aborted ? "Generation stopped. Partial work already saved remains checkpointed — press Retry to continue." : err instanceof Error ? err.message : "Agent stopped", true);
      await refreshBundle().catch(() => {});
    } finally {
      abortRef.current = null;
      setAgentBusy(false);
    }
  }

  function stopAgent() {
    abortRef.current?.abort();
    notify("Stopping generation…");
  }

  async function approvePlanAndBuild() {
    const res = await fetch(`/api/projects/${bundle.project.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ approvePlan: true }) });
    if (!res.ok) { notify("Could not approve plan", true); return; }
    await refreshBundle();
    setMode("build");
    setShowPlan(false);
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

  async function newChat() {
    const res = await fetch(`/api/projects/${bundle.project.id}/conversations`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "New conversation" }) });
    if (!res.ok) { notify("Could not create a new conversation", true); return; }
    const data = await res.json();
    await refreshBundle();
    setActiveConversationId(data.conversation.id);
    setAgentEvents([]);
    setStreamingText("");
    if (window.innerWidth <= 880) setMobileTab("chat");
    notify("New conversation started — previous chats stay in the sidebar");
  }

  async function deleteConversation(conversation: WorkspaceConversation) {
    if (!window.confirm(`Delete conversation "${conversation.title}" and its messages? Project files are not affected.`)) return;
    const res = await fetch(`/api/projects/${bundle.project.id}/conversations?conversationId=${conversation.id}`, { method: "DELETE" });
    if (!res.ok) { notify("Could not delete conversation", true); return; }
    await refreshBundle();
    if (activeConversationId === conversation.id) setActiveConversationId(null);
    notify("Conversation deleted");
  }

  async function renameConversation(conversation: WorkspaceConversation) {
    const title = window.prompt("Rename conversation", conversation.title)?.trim();
    if (!title || title === conversation.title) return;
    const res = await fetch(`/api/projects/${bundle.project.id}/conversations`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ conversationId: conversation.id, title }) });
    if (!res.ok) { notify("Could not rename conversation", true); return; }
    await refreshBundle();
  }

  async function togglePin(projectId: string, next: boolean) {
    const res = await fetch(`/api/projects/${projectId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ isPinned: next }) });
    if (!res.ok) { notify("Could not update pin", true); return; }
    setAllProjects((current) => current.map((p) => (p.id === projectId ? { ...p, isPinned: next } : p)));
    if (projectId === bundle.project.id) await refreshBundle(true);
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/");
    router.refresh();
  }

  async function generateImage() {
    const text = imagePrompt.trim();
    if (!text || assetBusy) return;
    setAssetBusy("image");
    try {
      const res = await fetch(`/api/projects/${bundle.project.id}/assets`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "image", prompt: text }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Image generation failed");
      setImagePrompt("");
      await refreshBundle();
      notify(`Image generated with ${data.asset.provider || "provider"} and saved to project assets`);
    } catch (err) { notify(err instanceof Error ? err.message : "Image generation failed", true); }
    finally { setAssetBusy(null); }
  }

  async function generatePdf() {
    if (assetBusy) return;
    setAssetBusy("pdf");
    try {
      const res = await fetch(`/api/projects/${bundle.project.id}/assets`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "pdf" }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "PDF export failed");
      await refreshBundle();
      notify("PDF project report generated — download it from Assets below");
    } catch (err) { notify(err instanceof Error ? err.message : "PDF export failed", true); }
    finally { setAssetBusy(null); }
  }

  function selectMobileTab(tab: "preview" | "code" | "chat" | "files") {
    setMobileTab(tab);
    if (tab !== "chat") setRightTab(tab);
  }

  const activityEvents = agentEvents.filter((e) => e.type !== "final" && e.type !== "delta");
  const lastActivity = activityEvents[activityEvents.length - 1];

  const fileGroups = new Map<string, WorkspaceFile[]>();
  for (const file of bundle.files.filter((f) => f.path.toLowerCase().includes(fileQuery.toLowerCase()))) {
    const group = file.path.includes("/") ? file.path.split("/").slice(0, -1).join("/") : "(root)";
    fileGroups.set(group, [...(fileGroups.get(group) || []), file]);
  }

  return <div className={`ws-shell ${resizing ? "resizing" : ""}`} style={{ ["--ws-left" as string]: `${panelWidths.left}px` }}>
    <header className="ws-topbar ws-topbar-dark">
      <div className="flex min-w-0 items-center gap-2.5">
        <Brand compact href="/dashboard" />
        <span className="hidden h-5 w-px sm:block" style={{ background: "rgba(255,255,255,.14)" }} aria-hidden="true" />
        <div className="ws-menu-wrap">
          <button className="nx-button sm" onClick={() => setProjMenuOpen((v) => !v)} aria-expanded={projMenuOpen} aria-haspopup="menu" title="Switch project">
            <span className="max-w-[104px] truncate sm:max-w-[170px]">{bundle.project.name}</span><ChevronDown size={13} />
          </button>
          {projMenuOpen && <>
            <button className="ws-menu-backdrop" onClick={() => setProjMenuOpen(false)} aria-label="Close project menu" />
            <div className="ws-menu" style={{ left: 0, right: "auto", minWidth: 248, maxHeight: 392, overflowY: "auto" }} role="menu">
              <div className="ws-menu-label">Projects</div>
              {pinnedProjects.map((proj) => (
                <div key={proj.id} className="ws-menu-item" style={{ cursor: "default" }}>
                  <Pin size={12} className="shrink-0" style={{ color: "var(--brand)" }} />
                  <Link href={`/projects/${proj.id}`} className="min-w-0 flex-1 truncate" onClick={() => setProjMenuOpen(false)}>{proj.name}</Link>
                  <button onClick={() => togglePin(proj.id, false)} title="Unpin" aria-label={`Unpin ${proj.name}`} className="ws-nav-mini"><X size={12} /></button>
                </div>
              ))}
              {filteredProjects.filter((proj) => !proj.isPinned).map((proj) => (
                <div key={proj.id} className="ws-menu-item" style={{ cursor: "default" }}>
                  <span className={`h-2 w-2 shrink-0 rounded-full ${proj.lastBuildStatus === "success" ? "bg-emerald-500" : proj.lastBuildStatus === "failed" ? "bg-rose-500" : "bg-amber-400"}`} />
                  <Link href={`/projects/${proj.id}`} className="min-w-0 flex-1 truncate" onClick={() => setProjMenuOpen(false)}>{proj.name}</Link>
                  <button onClick={() => togglePin(proj.id, true)} title="Pin project" aria-label={`Pin ${proj.name}`} className="ws-nav-mini"><Pin size={12} /></button>
                </div>
              ))}
              {!filteredProjects.length && <div className="ws-menu-item" style={{ cursor: "default" }}>No projects yet.</div>}
              <Link className="ws-menu-item" href="/projects/new" onClick={() => setProjMenuOpen(false)} style={{ color: "var(--brand)", fontWeight: 700 }}><Plus size={13} /> New project</Link>
            </div>
          </>}
        </div>
        <button className={`nx-pill hidden md:inline-flex ${bundle.project.lastBuildStatus === "success" ? "success" : bundle.project.lastBuildStatus === "failed" ? "error" : "warning"}`} onClick={toggleDiag} title="Build diagnostics">{bundle.project.lastBuildStatus === "success" ? `Built v${bundle.project.previewVersion}` : bundle.project.lastBuildStatus === "failed" ? "Build issue — view" : "Draft"}</button>
      </div>
      <div className="flex items-center gap-1.5">
        <button className="nx-button sm" onClick={() => setModal("checkpoints")} title="Checkpoints & recovery history"><History size={14} /> <span className="hidden xl:inline">History</span></button>
        <button className="nx-button sm" onClick={runBuild} disabled={building}><Play size={13} /> <span className="ws-hide-mobile">{building ? "Building" : "Build"}</span></button>
        <button className="nx-button sm primary" onClick={() => setModal("deploy")} title="Deploy with Vercel"><Rocket size={14} /> <span className="ws-hide-mobile">{bundle.project.deploymentUrl ? "Live" : "Deploy"}</span></button>
        <Link href="/settings" className="nx-button sm ghost" title="Settings"><Settings size={15} /></Link>
        <div className="ws-menu-wrap">
          <button className="nx-button sm ghost" style={{ padding: "7px 8px" }} onClick={() => setTopMenuOpen((v) => !v)} title="More actions" aria-label="More actions" aria-expanded={topMenuOpen}><MoreHorizontal size={16} /></button>
          {topMenuOpen && <>
            <button className="ws-menu-backdrop" onClick={() => setTopMenuOpen(false)} aria-label="Close menu" />
            <div className="ws-menu" role="menu">
              <button className="ws-menu-item" role="menuitem" onClick={() => { setTopMenuOpen(false); setModal("github"); }}><GitBranch size={13} /> {bundle.project.repositoryFullName ? "GitHub · Synced" : "GitHub sync"}</button>
              <a className="ws-menu-item" role="menuitem" href={`/api/projects/${bundle.project.id}/download`} onClick={() => setTopMenuOpen(false)}><Download size={13} /> Download project (.zip)</a>
              <button className="ws-menu-item" role="menuitem" onClick={logout}><LogOut size={13} /> Sign out</button>
              <div className="ws-menu-item" style={{ justifyContent: "space-between" }}><span>Theme</span><ThemeToggle /></div>
            </div>
          </>}
        </div>
      </div>
    </header>

    <div className="ws-mobile-tabs">
      {([["chat", MessageSquare, "Chat"], ["preview", Eye, "Preview"], ["code", Code2, "Code"], ["files", FolderTree, "Files"]] as const).map(([id, Icon, label]) => (
        <button key={id} onClick={() => selectMobileTab(id)} className="flex flex-1 items-center justify-center gap-1.5 py-2.5 text-[11.5px] font-bold" style={{ color: mobileTab === id ? "var(--brand)" : "var(--muted)", borderBottom: mobileTab === id ? "2px solid var(--brand)" : "2px solid transparent" }} aria-label={label}>
          <Icon size={14} /><span className="ws-hide-mobile">{label}</span>
        </button>
      ))}
    </div>

    <div className="ws-main" data-mobile-view={mobileTab}>
      {/* ── CENTER: AI conversation ── */}
      <div className="ws-divider" aria-hidden="true" role="separator" onPointerDown={startPanelResize()} />
      <section className="ws-center ws-chat-panel ws-chat-dark">
        <div className="ws-chat-head">
          <div className="flex min-w-0 items-center gap-1.5">
            <button className="nx-button primary sm" onClick={newChat}><Plus size={13} /> New Chat</button>
            <button className={`nx-button sm chat-ghost ${chatsOpen ? "chat-ghost-active" : ""}`} onClick={() => setChatsOpen((v) => !v)} aria-expanded={chatsOpen}><MessageSquare size={13} /> Chats</button>
            <button className={`nx-button sm chat-ghost ${rulesOpen ? "chat-ghost-active" : ""}`} onClick={() => setRulesOpen((v) => !v)} aria-expanded={rulesOpen}>Rules{activeInstructions ? ` (${activeInstructions})` : ""}</button>
          </div>
          <button className="nx-button sm chat-ghost" onClick={() => setShowPlan((v) => !v)} title="Specification and roadmap"><Layers size={13} /> <span className="hidden xl:inline">Plan & Spec</span></button>
        </div>

        {chatsOpen && (
          <div className="ws-side-section">
            <div className="ws-side-label">Chats · this project</div>
            {filteredConversations.map((c) => (
              <div key={c.id} className={`ws-chat-row ${c.id === activeConversationId ? "active" : ""}`}>
                <button onClick={() => { setActiveConversationId(c.id); setAgentEvents([]); setStreamingText(""); setChatsOpen(false); if (window.innerWidth <= 880) setMobileTab("chat"); }} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                  <MessageSquare size={13} className="shrink-0" />
                  <span className="min-w-0 flex-1 truncate text-[12px] font-semibold">{c.title}</span>
                  <span className="text-[10px] opacity-60">{new Date(c.updatedAt).toLocaleDateString()}</span>
                </button>
                <button onClick={() => renameConversation(c)} title="Rename" aria-label={`Rename ${c.title}`} className="ws-nav-mini"><FileText size={12} /></button>
                <button onClick={() => deleteConversation(c)} title="Delete conversation" aria-label={`Delete ${c.title}`} className="ws-nav-mini"><Trash2 size={12} /></button>
              </div>
            ))}
            {!filteredConversations.length && <div className="px-2 py-1 text-[11.5px] opacity-70">No conversations yet — start a New Chat.</div>}
          </div>
        )}

        {rulesOpen && (
          <div className="ws-side-section">
            <div className="ws-side-label" id="ws-rules">Rules &amp; instructions ({activeInstructions} active)</div>
            <form onSubmit={addInstruction} className="space-y-2 px-1">
              <textarea className="nx-input nx-textarea" style={{ minHeight: 52, fontSize: 12, padding: 8 }} placeholder="e.g. Always keep the search bar visible; use indigo accents…" value={instructionText} onChange={(e) => setInstructionText(e.target.value)} aria-label="New project instruction" />
              <div className="flex items-center gap-2">
                <select className="nx-input" style={{ fontSize: 11.5, padding: "6px 8px", width: 130 }} value={instructionCategory} onChange={(e) => setInstructionCategory(e.target.value)} aria-label="Instruction category">
                  <option value="requirement">Requirement</option><option value="design">Design</option><option value="architecture">Architecture</option><option value="guardrail">Guardrail</option>
                </select>
                <button className="nx-button sm primary flex-1 justify-center" disabled={instructionText.trim().length < 4}>Save rule</button>
              </div>
            </form>
            <div className="mt-2 space-y-1.5 px-1">
              {bundle.instructions.map((item) => (
                <div key={item.id} className={`rounded-lg border p-2 text-[11.5px] leading-snug ${item.isActive ? "" : "opacity-55"}`} style={{ borderColor: "rgba(255,255,255,.12)", background: "rgba(255,255,255,.05)" }}>
                  <div>{item.content}</div>
                  <div className="mt-1.5 flex items-center gap-2 text-[10px] font-bold">
                    <button onClick={() => toggleInstruction(item)} className="underline" style={{ color: "var(--brand)" }}>{item.isActive ? "Active — disable" : "Disabled — enable"}</button>
                    <span className="opacity-70">{item.category}</span>
                    <button onClick={() => removeInstruction(item.id)} className="ml-auto text-red-400 underline">Remove</button>
                  </div>
                </div>
              ))}
              {!bundle.instructions.length && <p className="px-1 text-[11.5px] opacity-70">No rules yet. Rules persist across sessions and model switches.</p>}
            </div>
          </div>
        )}

        {showPlan && (
          <div className="ws-plan-overlay">
            <div className="flex items-center justify-between">
              <span className="nx-pill brand">PERSISTENT SPECIFICATION & PLAN</span>
              <button className="nx-button sm ghost" onClick={() => setShowPlan(false)} aria-label="Close plan"><X size={14} /></button>
            </div>
            <p className="mt-2 text-[12.5px] leading-relaxed">{String(bundle.project.specification?.summary || bundle.project.description)}</p>
            <div className="mt-3 text-[12px] font-bold">Core capabilities</div>
            <ul className="mt-1 space-y-1 text-[12px] nx-muted">{specFeatures.map((f, i) => <li key={i}>• {f}</li>)}</ul>
            <div className="mt-3 text-[12px] font-bold">Development roadmap</div>
            <div className="mt-1.5 space-y-2">{planSteps.map((step) => <div key={step.phase} className="rounded-xl border p-2.5" style={{ borderColor: "rgba(255,255,255,.10)", background: "rgba(255,255,255,.05)" }}><div className="text-[12px] font-bold">{step.phase}. {step.title}</div><div className="nx-muted mt-0.5 text-[11px]">{step.details}</div></div>)}</div>
            {!bundle.files.length && <button className="nx-button primary mt-3 w-full justify-center" onClick={approvePlanAndBuild}><CheckCircle2 size={14} /> Approve plan & start build</button>}
          </div>
        )}

        <div className="truncate px-4 pt-3 text-[12.5px] font-bold" title={activeConversation?.title || bundle.project.name}>{activeConversation?.title || bundle.project.name}</div>
        <div ref={chatScrollRef} className="ws-chat-scroll">
          {!visibleMessages.length && !agentBusy && (
            <div className="mx-auto mt-10 max-w-md text-center">
              <Sparkles size={26} className="mx-auto" style={{ color: "var(--brand)" }} />
              <h3 className="mt-3 text-[15px] font-bold">Describe what to build or change</h3>
              <p className="nx-muted mt-1 text-[12.5px] leading-relaxed">Try: “Build me a complete ecommerce website with authentication, product management, payments and an admin dashboard.” NEXLY plans, writes real files, builds, and shows the live result on the right.</p>
              <div className="mt-4 flex flex-wrap justify-center gap-1.5">
                {quickPrompts.map((qp) => <button key={qp} onClick={() => sendAgent(qp)} className="rounded-full border px-2.5 py-1 text-[11px] font-semibold transition hover:border-[var(--brand)]" style={{ borderColor: "rgba(255,255,255,.14)", background: "rgba(255,255,255,.06)", color: "#d7d7e2" }}>{qp}</button>)}
              </div>
            </div>
          )}
          {visibleMessages.map((message) => (
            <div key={message.id} className={`ws-chat-bubble ${message.role === "user" ? "user" : ""}`}>
              <div className="mb-1 flex items-center justify-between gap-2 text-[10.5px] font-bold nx-muted">
                <span>{message.role === "user" ? "YOU" : message.providerUsed ? message.providerUsed.toUpperCase() : "NEXLY"}</span>
                {message.mode && <span className="uppercase">{message.mode}</span>}
              </div>
              <div className="break-words">{renderMarkdownLines(message.content)}</div>
            </div>
          ))}
          {streamingText && (
            <div className="ws-chat-bubble">
              <div className="mb-1 text-[10.5px] font-bold nx-muted">NEXLY · STREAMING</div>
              <div className="whitespace-pre-wrap break-words">{streamingText}<span className="ml-0.5 inline-block h-3 w-1.5 animate-pulse align-text-bottom" style={{ background: "var(--brand)" }} /></div>
            </div>
          )}
          {(agentBusy || activityEvents.length > 0) && (
            <div className="ws-exec-status">
              <div className="flex items-center gap-2">
                {agentBusy ? <Loader2 size={13} className="animate-spin shrink-0" style={{ color: "var(--brand)" }} /> : <CheckCircle2 size={13} className="shrink-0 text-emerald-500" />}
                <span className="min-w-0 flex-1 truncate text-[11.5px]">{streamingText ? "Generating response…" : lastActivity ? `${lastActivity.type === "error" || lastActivity.type === "fallback" ? "⚠ " : ""}${lastActivity.message.slice(0, 160)}` : "Working through tools & verification…"}</span>
                {activityEvents.length > 0 && <button className="shrink-0 text-[11px] font-bold underline" style={{ color: "var(--brand)" }} onClick={() => setShowEvents((v) => !v)} aria-expanded={showEvents}>{showEvents ? "Hide details" : "Details"}</button>}
              </div>
              {showEvents && (
                <div className="mt-1.5 max-h-52 space-y-1 overflow-y-auto">
                  {activityEvents.map((event, index) => (
                    <div key={index} className="rounded-md px-2 py-1 font-mono text-[10.5px] leading-relaxed" style={{ background: "var(--surface)", color: event.type === "error" || event.type === "fallback" ? "var(--red)" : "var(--muted)" }}>{event.type.toUpperCase()}: {event.message.slice(0, 300)}</div>
                  ))}
                </div>
              )}
            </div>
          )}
          {!agentBusy && lastFailed && (
            <div className="flex items-center gap-2 rounded-xl border px-3 py-2 text-[12px]" style={{ borderColor: "rgba(255,255,255,.12)", background: "rgba(255,255,255,.05)" }}>
              <span className="flex-1">Last session stopped before finishing.</span>
              <button className="nx-button sm primary" onClick={() => sendAgent(undefined, lastFailed)}><RotateCcw size={13} /> Retry last request</button>
            </div>
          )}
        </div>

        <div className="ws-chat-composer">
          <div className="flex items-center gap-1" role="tablist" aria-label="Agent mode">
            {(["plan", "build", "chat"] as OperatingMode[]).map((item) => (
              <button key={item} onClick={() => setMode(item)} aria-pressed={mode === item} className="rounded-lg px-2.5 py-1.5 text-[10.5px] font-bold uppercase tracking-wide transition" style={{ background: mode === item ? "var(--brand)" : "rgba(255,255,255,.06)", color: mode === item ? "#fff" : "#a9a9b8", border: `1px solid ${mode === item ? "var(--brand)" : "rgba(255,255,255,.10)"}` }}>{item}</button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {quickPrompts.map((qp) => <button key={qp} disabled={agentBusy} onClick={() => sendAgent(qp)} className="rounded-full border px-2 py-1 text-[10.5px] font-semibold transition hover:border-[var(--brand)]" style={{ borderColor: "rgba(255,255,255,.14)", background: "rgba(255,255,255,.06)", color: "#d7d7e2" }}>{qp}</button>)}
          </div>
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {attachments.map((a, i) => (
                <span key={i} className="nx-pill"><Paperclip size={11} />{a.name}<button onClick={() => setAttachments((c) => c.filter((_, j) => j !== i))} aria-label={`Remove ${a.name}`}>×</button></span>
              ))}
            </div>
          )}
          <div className="flex items-end gap-2">
            <input ref={fileInputRef} type="file" multiple accept=".txt,.md,.json,.csv,.html,.js,.ts,.tsx,.css,image/*" className="hidden" onChange={(e) => { handleComposerFiles(e.target.files); e.target.value = ""; }} aria-label="Attach files" />
            <button className="nx-button sm" style={{ padding: "9px 10px" }} disabled={agentBusy} onClick={() => fileInputRef.current?.click()} title="Attach text, code or image files" aria-label="Attach files"><Paperclip size={15} /></button>
            <textarea className="nx-input nx-textarea" style={{ minHeight: 56, maxHeight: 130, padding: 10, fontSize: 12.5 }} placeholder={mode === "plan" ? "Ask for a technical architecture plan…" : mode === "build" ? "Describe changes, features, or request a fix…" : "Ask about files, bugs, or architecture (read-only)…"} value={prompt} onChange={(e) => setPrompt(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendAgent(); } }} aria-label="Message NEXLY" />
            {agentBusy
              ? <button className="nx-button danger" style={{ padding: "10px 12px" }} onClick={stopAgent} title="Stop generation" aria-label="Stop generation"><Square size={15} /></button>
              : <button className="nx-button primary" style={{ padding: "10px 13px" }} disabled={!prompt.trim()} onClick={() => sendAgent()} title="Send prompt" aria-label="Send prompt"><Send size={15} /></button>}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[10.5px] nx-muted">
            <label className="flex items-center gap-1.5">Model
              <select className="rounded-lg border px-2 py-1 text-[11.5px] font-semibold" style={{ borderColor: "rgba(255,255,255,.14)" }} value={preference} onChange={(e) => setPreference(e.target.value)} aria-label="Model preference">
                <option value="auto">Auto route</option><option value="local">Local Architect (free)</option><option value="openai">OpenAI</option><option value="anthropic">Anthropic</option><option value="gemini">Gemini</option><option value="deepseek">DeepSeek</option>
              </select>
            </label>
            <span className={`nx-pill ${providerStatus.allowPaidModels && providerStatus.monthlyBudgetCents > 0 ? "success" : "warning"}`}>{providerStatus.allowPaidModels && providerStatus.monthlyBudgetCents > 0 ? `${providerStatus.configuredProviders} external key(s)` : "Local · no paid calls"}</span>
            <span className="ml-auto hidden sm:inline">Shift+Enter for a new line</span>
          </div>
        </div>
      </section>

      {/* ── RIGHT: Preview / Code / Files / Terminal ── */}
      <aside className="ws-right ws-side">
        <div className="ws-right-toolbar">
          <div className="ws-seg" role="tablist" aria-label="Workspace view">
            <button className={rightTab === "preview" ? "active" : ""} onClick={() => openRight("preview")} role="tab" aria-selected={rightTab === "preview"}><Eye size={13} /> Preview</button>
            <button className={rightTab === "code" ? "active" : ""} onClick={() => openRight("code")} role="tab" aria-selected={rightTab === "code"}><Code2 size={13} /> Code</button>
            <button className={rightTab === "files" ? "active" : ""} onClick={() => openRight("files")} role="tab" aria-selected={rightTab === "files"}><FolderTree size={13} /> Files{lastChangedPaths.length ? <span className="nx-pill warning" style={{ padding: "0 6px", fontSize: 9.5 }}>{lastChangedPaths.length}</span> : null}</button>
          </div>
          <div className="flex items-center gap-1.5">
            {rightTab === "preview" && <>
              <button className={`nx-button sm ${viewport === "desktop" ? "primary" : ""}`} onClick={() => setViewport("desktop")} title="Desktop preview" aria-label="Desktop preview"><Monitor size={13} /></button>
              <button className={`nx-button sm ${viewport === "mobile" ? "primary" : ""}`} onClick={() => setViewport("mobile")} title="Mobile preview" aria-label="Mobile preview"><Smartphone size={13} /></button>
              <button className="nx-button sm" onClick={() => { setPreviewNonce((n) => n + 1); loadPreview(); }} title="Refresh preview" disabled={previewLoading} aria-label="Refresh preview">{previewLoading ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}</button>
              <a href={`/api/preview/${bundle.project.id}`} target="_blank" rel="noreferrer" className="nx-button sm" title="Open preview in a new tab" aria-label="Open preview in a new tab"><ExternalLink size={13} /></a>
            </>}
            <button className="nx-button sm" onClick={runBuild} disabled={building} title="Run build"><Play size={13} /> <span className="ws-hide-mobile">{building ? "Building" : "Build"}</span></button>
            {latestBuild && <button className={`nx-pill ws-hide-mobile ${latestBuild.status === "success" ? "success" : "error"}`} onClick={toggleDiag} title="Build diagnostics">{latestBuild.status} · v{latestBuild.previewVersion}</button>}
          </div>
        </div>

        {rightTab === "preview" && (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="ws-preview-wrap">
              {!bundle.files.length ? (
                <div className="flex flex-1 items-center justify-center text-center">
                  <div>
                    <Zap size={26} className="mx-auto" style={{ color: "var(--brand)" }} />
                    <h3 className="mt-3 text-lg font-bold">Ready to build your project</h3>
                    <p className="nx-muted mt-1 max-w-md text-[13px]">Review the plan in Plan & Spec, then approve and build to generate real source files and a live preview here.</p>
                    <button className="nx-button primary mt-4" onClick={approvePlanAndBuild}><Sparkles size={14} /> Approve plan & build</button>
                  </div>
                </div>
              ) : (
                <div className={`ws-browser mx-auto w-full transition-all ${viewport === "mobile" ? "max-w-[390px]" : "max-w-full"}`}>
                  <div className="ws-browser-bar">
                    <div className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-rose-400" /><span className="h-2 w-2 rounded-full bg-amber-400" /><span className="h-2 w-2 rounded-full bg-emerald-400" />
                      <span className="ml-2 rounded-md px-2 py-0.5 font-mono text-[10.5px] nx-muted" style={{ background: "var(--surface-2)" }}>preview://{bundle.project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}</span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[10.5px] nx-muted">{previewLoading && <Loader2 size={12} className="animate-spin" />}<span>Sandboxed iframe</span></div>
                  </div>
                  <div className="relative min-h-0 flex-1">
                    {previewHtml ? <iframe title="Generated application preview" sandbox="allow-scripts allow-forms allow-modals" srcDoc={previewHtml} className="ws-iframe" /> : <div className="flex h-full items-center justify-center text-[13px] nx-muted">{previewLoading ? "Compiling live preview…" : "Run a build to display the live application."}</div>}
                    {previewLoading && previewHtml && <div className="pointer-events-none absolute right-3 top-3 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold shadow" style={{ background: "var(--surface)", color: "var(--brand)" }}>Refreshing…</div>}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {rightTab === "code" && (
          <div className="ws-code-area">
            {selectedPath ? <>
              <div className="ws-code-top">
                <div className="flex items-center gap-2">
                  <FileCode2 size={14} style={{ color: "#a5b4fc" }} /><span>{selectedPath}</span>{dirty && <span className="text-amber-400">• unsaved</span>}
                  <span className="flex gap-1">
                    <button className="rounded-md px-1.5 py-0.5 text-[10.5px] font-bold text-slate-300 hover:bg-white/10" onClick={() => saveCurrentFile(false)} title="Save (Ctrl+S)"><Save size={12} /></button>
                    <button className="rounded-md px-1.5 py-0.5 text-[10.5px] font-bold text-slate-300 hover:bg-white/10" onClick={() => saveCurrentFile(true)} title="Save & build"><Play size={12} /></button>
                    <button className="rounded-md px-1.5 py-0.5 text-[10.5px] font-bold text-rose-300 hover:bg-white/10" onClick={deleteCurrentFile} title="Delete file (checkpoints first)"><Trash2 size={12} /></button>
                  </span>
                </div>
                <span className="text-[11px] text-slate-400">{draftContent.split("\n").length} lines · {(Buffer.byteLength(draftContent) / 1024).toFixed(1)} KB</span>
              </div>
              <div className="ws-code-editor">
                <div className="ws-code-gutter">{lineNumbers}</div>
                <textarea spellCheck={false} className="ws-code-textarea" value={draftContent} onChange={(e) => { setDraftContent(e.target.value); setDirty(true); }} onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "s") { e.preventDefault(); saveCurrentFile(false); } if (e.key === "Tab") { e.preventDefault(); const target = e.currentTarget; const start = target.selectionStart; const end = target.selectionEnd; const next = draftContent.slice(0, start) + "  " + draftContent.slice(end); setDraftContent(next); setDirty(true); requestAnimationFrame(() => { target.selectionStart = target.selectionEnd = start + 2; }); } }} aria-label={`Editing ${selectedPath}`} />
              </div>
            </> : <div className="flex flex-1 items-center justify-center text-[13px] text-slate-400">Select a file in the Files tab or create a new one.</div>}
          </div>
        )}

        {rightTab === "files" && (
          <div className="ws-files-scroll">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 nx-muted" />
                <input className="nx-input" style={{ paddingLeft: 30, fontSize: 12, paddingTop: 7, paddingBottom: 7 }} placeholder="Filter files…" value={fileQuery} onChange={(e) => setFileQuery(e.target.value)} aria-label="Filter files" />
              </div>
              <button className="nx-button sm" onClick={() => setShowNewFile((v) => !v)}><FilePlus2 size={13} /> New file</button>
            </div>
            {showNewFile && (
              <form onSubmit={createFile} className="mt-2 flex gap-2">
                <input className="nx-input" style={{ fontSize: 12, padding: "7px 10px" }} placeholder="src/components/Feature.tsx" value={newFilePath} onChange={(e) => setNewFilePath(e.target.value)} aria-label="New file path" />
                <button className="nx-button sm primary" disabled={!newFilePath.trim()}>Create</button>
              </form>
            )}
            <div className="mt-3">
              {[...fileGroups.entries()].map(([group, files]) => (
                <div key={group} className="mb-2">
                  <div className="px-1 pb-1 text-[10px] font-extrabold uppercase tracking-wider nx-muted">{group}/</div>
                  {files.map((file) => (
                    <button key={file.id} onClick={() => selectFile(file)} className={`ws-file-row ${file.path === selectedPath ? "active" : ""}`}>
                      {["tsx", "ts", "jsx", "js"].includes(fileExtension(file.path)) ? <FileCode2 size={13} className="shrink-0" /> : <FileText size={13} className="shrink-0" />}
                      <span className="min-w-0 flex-1 truncate text-left">{file.path.split("/").pop()}</span>
                      {lastChangedPaths.includes(file.path) && <span className="rounded-full px-1.5 py-px text-[9px] font-extrabold" style={{ background: "var(--brand-soft)", color: "var(--brand)" }}>CHANGED</span>}
                      {file.path === selectedPath && dirty && <span className="text-amber-500">•</span>}
                      <span className="text-[10px] nx-muted">{(Buffer.byteLength(file.content) / 1024).toFixed(1)} KB</span>
                    </button>
                  ))}
                </div>
              ))}
              {!bundle.files.length && <div className="py-8 text-center text-[12.5px] nx-muted">No files yet. Switch to Build mode and describe what to create, or approve the plan.</div>}
              {bundle.files.length > 0 && fileGroups.size === 0 && <div className="py-4 text-center text-[12.5px] nx-muted">No files match “{fileQuery}”.</div>}
            </div>

            <div className="mt-5 border-t pt-4" style={{ borderColor: "var(--border)" }}>
              <div className="text-[12px] font-bold">Create assets</div>
              <p className="nx-muted mt-0.5 text-[11px]">Images use your configured OpenAI/Gemini provider (paid-usage gated — never silent). PDFs are generated locally by NEXLY&apos;s document exporter.</p>
              <div className="mt-2 flex gap-2">
                <input className="nx-input" style={{ fontSize: 12 }} placeholder="Describe an image… e.g. minimal product hero photo, warm light" value={imagePrompt} onChange={(e) => setImagePrompt(e.target.value)} aria-label="Image prompt" />
                <button className="nx-button sm primary shrink-0" disabled={assetBusy !== null || !imagePrompt.trim()} onClick={generateImage}>{assetBusy === "image" ? <Loader2 size={13} className="animate-spin" /> : <ImageIcon size={13} />} Generate</button>
              </div>
              <button className="nx-button sm mt-2 w-full justify-center" disabled={assetBusy !== null} onClick={generatePdf}>{assetBusy === "pdf" ? <Loader2 size={13} className="animate-spin" /> : <FileText size={13} />} Export project PDF report</button>

              <div className="mt-3 text-[12px] font-bold">Saved assets ({assets.length})</div>
              <div className="mt-1.5 space-y-1.5">
                {assets.map((asset) => (
                  <div key={asset.id} className="flex items-center gap-2.5 rounded-xl border p-2" style={{ borderColor: "var(--border)", background: "var(--surface-2)" }}>
                    {asset.kind === "image"
                      ? // eslint-disable-next-line @next/next/no-img-element -- authenticated API stream; next/image cannot forward the session cookie
                        <img src={`/api/projects/${bundle.project.id}/assets/${asset.id}?inline=1`} alt={asset.name} className="h-10 w-10 shrink-0 rounded-lg object-cover" />
                      : <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg" style={{ background: "var(--brand-soft)", color: "var(--brand)" }}><FileText size={17} /></span>}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[11.5px] font-semibold">{asset.name}</div>
                      <div className="truncate text-[10px] nx-muted">{(asset.sizeBytes / 1024).toFixed(1)} KB · {new Date(asset.createdAt).toLocaleDateString()}{asset.prompt ? ` · “${asset.prompt.slice(0, 40)}”` : ""}</div>
                    </div>
                    <a href={`/api/projects/${bundle.project.id}/assets/${asset.id}`} className="nx-button sm" title="Download asset"><Download size={13} /></a>
                  </div>
                ))}
                {!assets.length && <div className="py-2 text-[11.5px] nx-muted">No assets yet. Generated images and PDF reports will appear here.</div>}
              </div>
            </div>
          </div>
        )}

        {diagVisible && (
          <div className="ws-diag" style={latestBuildFailed ? { borderTopColor: "rgba(248,113,113,.5)" } : undefined}>
            <button className="ws-diag-head" onClick={toggleDiag} aria-expanded={diagVisible}>
              <ListChecks size={13} /> <span className="flex-1 text-left">{latestBuildFailed ? "Build failed — diagnostics" : "Diagnostics"}</span>
              {latestBuild && <span className={`nx-pill ${latestBuild.status === "success" ? "success" : "error"}`} style={{ fontSize: 10 }}>{latestBuild.status} · v{latestBuild.previewVersion} · {latestBuild.durationMs}ms</span>}
              {diagVisible ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
            {diagVisible && (
              <div className="ws-diag-body">
                {latestBuild ? <>
                  {latestBuild.diagnostics.filter((d) => d.severity === "error").map((d, i) => <div key={i} className="diag-error">{d.file ? `${d.file}${d.line ? `:${d.line}` : ""}: ` : ""}{d.message}</div>)}
                  <pre>{latestBuild.output}</pre>
                  <div className="diag-sub">Recent builds</div>
                  {bundle.builds.slice(0, 5).map((b) => (
                    <div key={b.id} className="diag-row"><span className={b.status === "success" ? "text-emerald-400" : "text-rose-400"}>●</span><span>{b.status} · v{b.previewVersion} · {b.durationMs}ms</span><span className="ml-auto opacity-60">{new Date(b.createdAt).toLocaleString()}</span></div>
                  ))}
                </> : <div className="opacity-70">No build output yet. Run a build to see diagnostics here.</div>}
                {changesData.changed.length > 0 && <>
                  <div className="diag-sub"><FileDiff size={12} /> Changed vs latest checkpoint ({changesData.changed.length})</div>
                  {changesData.changed.slice(0, 12).map((r) => (
                    <button key={r.key} className="diag-row diag-link" onClick={() => { const f = bundle.files.find((x) => x.path === r.path); if (f) selectFile(f); }}>
                      <span className="min-w-0 flex-1 truncate">{r.path}</span>
                      <span className={r.kind === "added" ? "text-emerald-400" : r.kind === "deleted" ? "text-rose-400" : "text-amber-300"}>{r.kind}</span>
                      <span><span className="text-emerald-400">+{r.added}</span> <span className="text-rose-400">−{r.removed}</span></span>
                    </button>
                  ))}
                </>}
              </div>
            )}
          </div>
        )}
      </aside>
    </div>

    {modal === "github" && <GitHubModal project={bundle.project} onClose={() => setModal(null)} onRefresh={() => refreshBundle()} notify={notify} />}
    {modal === "deploy" && <DeployModal project={bundle.project} onClose={() => setModal(null)} onRefresh={() => refreshBundle()} notify={notify} />}
    {modal === "checkpoints" && <CheckpointsModal project={bundle.project} checkpoints={bundle.checkpoints} onClose={() => setModal(null)} onRefresh={() => refreshBundle()} notify={notify} />}
    {toast && <div className="nx-toast" style={toast.error ? { background: "#b91c1c", color: "#fff" } : {}}>{toast.message}</div>}
  </div>;
}
