"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Clock3, GitBranch, History, MessageSquarePlus, Plus, RefreshCw, Rocket, RotateCcw, Upload, X } from "lucide-react";
import { FEEDBACK_CATEGORIES, FEEDBACK_CATEGORY_LABELS, FEEDBACK_MAX_MESSAGE_CHARS, FEEDBACK_MAX_EXCERPT_CHARS } from "@/lib/feedback";
import { ClientDate } from "./DateText";

export type WorkspaceProject = {
  id: string;
  name: string;
  description: string;
  stack: string;
  category: string;
  status: string;
  specification: Record<string, unknown>;
  plan: Record<string, unknown>;
  knownIssues: string[];
  lastBuildStatus: string;
  generationSource?: string;
  capabilityTier?: string;
  previewVersion: number;
  repositoryId: string | null;
  repositoryFullName: string | null;
  repositoryUrl: string | null;
  repositoryDefaultBranch: string | null;
  vercelProjectId: string | null;
  vercelDeploymentId: string | null;
  deploymentState: string;
  deploymentUrl: string | null;
  lastCommitSha: string | null;
};

type ModalProps = {
  project: WorkspaceProject;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  notify: (message: string, isError?: boolean) => void;
};

export function GitHubModal({ project, onClose, onRefresh, notify }: ModalProps) {
  const [connected, setConnected] = useState(false);
  const [repoName, setRepoName] = useState(project.name.toLowerCase().replace(/[^a-z0-9-]+/g, "-"));
  const [privateRepo, setPrivateRepo] = useState(true);
  const [linkFullName, setLinkFullName] = useState("");
  const [branch, setBranch] = useState(project.repositoryDefaultBranch || "main");
  const [newBranch, setNewBranch] = useState("");
  const [commitMessage, setCommitMessage] = useState("");
  const [authorized, setAuthorized] = useState(false);
  const [history, setHistory] = useState<{ branches: Array<{ name: string; sha: string }>; commits: Array<{ sha: string; message: string; date: string; author: string; url: string }> }>({ branches: [], commits: [] });
  const [busy, setBusy] = useState(false);

  const loadHistory = useCallback(async () => {
    try {
      const res = await fetch(`/api/projects/${project.id}/github`);
      if (res.ok) setHistory(await res.json());
    } catch { /* ignore network issue */ }
  }, [project.id]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/integrations/github").then((r) => r.json()).then((d) => { if (!cancelled) setConnected(Boolean(d.connected)); }).catch(() => {});
    fetch(`/api/projects/${project.id}/github`).then((r) => (r.ok ? r.json() : null)).then((d) => { if (!cancelled && d) setHistory(d); }).catch(() => {});
    return () => { cancelled = true; };
  }, [project.id]);

  async function action(payload: Record<string, unknown>, success: string) {
    if (!authorized) { notify("Explicitly check the authorization box before modifying GitHub.", true); return; }
    setBusy(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/github`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, authorized }) });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || "GitHub request failed");
      notify(success);
      await Promise.all([onRefresh(), loadHistory()]);
      setAuthorized(false);
    } catch (err) { notify(err instanceof Error ? err.message : "GitHub request failed", true); }
    finally { setBusy(false); }
  }

  return <div className="nx-modal-backdrop" onClick={onClose}><div className="nx-modal" onClick={(e) => e.stopPropagation()}>
    <div className="mb-4 flex items-center justify-between"><div className="flex items-center gap-2"><GitBranch size={19} style={{ color: "var(--brand)" }} /><h2 className="text-lg font-bold">GitHub synchronization</h2></div><button onClick={onClose} className="nx-button sm ghost"><X size={16} /></button></div>
    {!connected ? <div className="rounded-xl border p-5 text-center" style={{ borderColor: "var(--border)", background: "var(--surface-2)" }}><strong>GitHub isn’t connected yet</strong><p className="nx-muted mt-1 text-[12.5px]">Connect a GitHub OAuth app or personal access token in Settings. Tokens remain encrypted on the server.</p><Link href="/settings#connections" className="nx-button primary sm mt-3">Connect in Settings</Link></div> : <>
      <div className="rounded-xl border p-3 text-[12px]" style={{ borderColor: "var(--border)", background: "var(--surface-2)" }}><strong>Repository:</strong> {project.repositoryFullName || "Not yet linked"}{project.lastCommitSha && <div className="nx-muted mt-1">Last synced commit: <code>{project.lastCommitSha.slice(0, 12)}</code></div>}{project.repositoryUrl && <a href={project.repositoryUrl} target="_blank" rel="noreferrer" className="mt-1 inline-block font-bold underline" style={{ color: "var(--brand)" }}>Open on GitHub ↗</a>}</div>
      {!project.repositoryFullName ? <div className="mt-4 space-y-4"><div className="rounded-xl border p-4" style={{ borderColor: "var(--border)" }}><strong className="text-[13px]">Create new private repository</strong><div className="mt-2 flex gap-2"><input className="nx-input" value={repoName} onChange={(e) => setRepoName(e.target.value)} placeholder="repository-name" /><label className="flex items-center gap-1.5 whitespace-nowrap text-[12px]"><input type="checkbox" checked={privateRepo} onChange={(e) => setPrivateRepo(e.target.checked)} /> Private</label></div><button className="nx-button primary sm mt-3" disabled={busy || !repoName} onClick={() => action({ action: "create", name: repoName, isPrivate: privateRepo }, "GitHub repository created")}>Create repository</button></div>
        <div className="rounded-xl border p-4" style={{ borderColor: "var(--border)" }}><strong className="text-[13px]">Or link an existing repository (requires explicit authorization)</strong><div className="mt-2 flex gap-2"><input className="nx-input" value={linkFullName} onChange={(e) => setLinkFullName(e.target.value)} placeholder="owner/repository" /><button className="nx-button sm" disabled={busy || !linkFullName} onClick={() => action({ action: "link", fullName: linkFullName }, "Repository linked")}>Link repo</button></div></div></div> : <div className="mt-4 space-y-4">
        <div className="rounded-xl border p-4" style={{ borderColor: "var(--border)" }}><strong className="text-[13px]">Commit & push generated files</strong><div className="mt-2 grid gap-2 sm:grid-cols-2"><input className="nx-input" placeholder="Commit message (optional)" value={commitMessage} onChange={(e) => setCommitMessage(e.target.value)} /><input className="nx-input" value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="Target branch" /></div><button className="nx-button primary sm mt-3" disabled={busy} onClick={() => action({ action: "sync", message: commitMessage, branch }, "Files committed to GitHub")}><Upload size={14} /> Commit & push project files</button></div>
        <div className="grid gap-3 sm:grid-cols-2"><div className="rounded-xl border p-3" style={{ borderColor: "var(--border)" }}><strong className="text-[12.5px]">Create branch</strong><div className="mt-2 flex gap-2"><input className="nx-input" value={newBranch} onChange={(e) => setNewBranch(e.target.value)} placeholder="feature/new" /><button className="nx-button sm" disabled={busy || !newBranch} onClick={() => action({ action: "branch", branch: newBranch }, "Branch created")}>Create</button></div></div><div className="rounded-xl border p-3" style={{ borderColor: "var(--border)" }}><strong className="text-[12.5px]">Pull repository into NEXLY</strong><p className="nx-muted mt-1 text-[11px]">Creates a checkpoint first. Skips secrets and lockfiles.</p><button className="nx-button sm mt-2" disabled={busy} onClick={() => action({ action: "pull", branch }, "Repository files pulled and checkpointed")}>Pull authorized files</button></div></div>
        <div className="grid gap-3 sm:grid-cols-2"><div className="rounded-xl border p-3" style={{ borderColor: "var(--border)" }}><strong className="text-[12px]">Branches ({history.branches.length})</strong><div className="mt-2 max-h-28 overflow-y-auto text-[11.5px]">{history.branches.map((b) => <div key={b.name} className="py-1"><code>{b.name}</code></div>)}</div></div><div className="rounded-xl border p-3" style={{ borderColor: "var(--border)" }}><strong className="text-[12px]">Recent commits ({history.commits.length})</strong><div className="mt-2 max-h-28 overflow-y-auto text-[11.5px]">{history.commits.map((c) => <div key={c.sha} className="border-b py-1 last:border-0" style={{ borderColor: "var(--border)" }}><code>{c.sha.slice(0, 7)}</code> {c.message.slice(0, 42)}</div>)}{!history.commits.length && <div className="nx-muted">No commits yet</div>}</div></div></div>
      </div>}
      <label className="mt-4 flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-[12px]" style={{ borderColor: "var(--border)", background: "var(--surface-2)" }}><input type="checkbox" className="mt-0.5" checked={authorized} onChange={(e) => setAuthorized(e.target.checked)} /><span><strong>Authorization required:</strong> I understand this action modifies my connected GitHub repository and confirm NEXLY may push/pull files to the selected repository and branch.</span></label>
    </>}
  </div></div>;
}

export function DeployModal({ project, onClose, onRefresh, notify }: ModalProps) {
  const [connected, setConnected] = useState(false);
  const [target, setTarget] = useState<"preview" | "production">("preview");
  const [authorized, setAuthorized] = useState(false);
  const [envList, setEnvList] = useState<Array<{ key: string; value: string }>>([]);
  const [logs, setLogs] = useState<Array<{ type: string; text: string }>>([]);
  const [state, setState] = useState(project.deploymentState);
  const [liveUrl, setLiveUrl] = useState<string | null>(project.deploymentUrl);
  const [deploymentId, setDeploymentId] = useState<string | null>(project.vercelDeploymentId);
  const [busy, setBusy] = useState(false);

  const poll = useCallback(async (id?: string | null) => {
    const res = await fetch(`/api/projects/${project.id}/deployments`, id ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "refresh" }) } : {});
    if (!res.ok) return;
    const data = await res.json();
    setState(data.state || "not_deployed");
    setLiveUrl(data.url || null);
    setLogs(data.events || []);
  }, [project.id]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/integrations/vercel").then((r) => r.json()).then((d) => { if (!cancelled) setConnected(Boolean(d.connected)); }).catch(() => {});
    if (project.vercelDeploymentId) {
      fetch(`/api/projects/${project.id}/deployments`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "refresh" }) })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => { if (!cancelled && d) { setState(d.state || "not_deployed"); setLiveUrl(d.url || null); setLogs(d.events || []); } })
        .catch(() => {});
    }
    return () => { cancelled = true; };
  }, [project.id, project.vercelDeploymentId]);

  useEffect(() => {
    if (state !== "building") return;
    const timer = setInterval(() => poll(), 6000);
    return () => clearInterval(timer);
  }, [state, poll]);

  async function startDeployment() {
    if (!authorized) { notify("Authorize deployment explicitly before proceeding.", true); return; }
    setBusy(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/deployments`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ authorized, target, env: envList }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Deployment request failed");
      setDeploymentId(data.deploymentId);
      setTarget(data.target);
      setState("building");
      setLiveUrl(null);
      setEnvList([]);
      notify(`Vercel deployment ${data.deploymentId} initiated`);
      await onRefresh();
    } catch (err) { notify(err instanceof Error ? err.message : "Deployment failed", true); }
    finally { setBusy(false); }
  }

  return <div className="nx-modal-backdrop" onClick={onClose}><div className="nx-modal" onClick={(e) => e.stopPropagation()}>
    <div className="mb-4 flex items-center justify-between"><div className="flex items-center gap-2"><Rocket size={19} style={{ color: "var(--brand)" }} /><h2 className="text-lg font-bold">Deploy with Vercel</h2></div><button onClick={onClose} className="nx-button sm ghost"><X size={16} /></button></div>
    {!connected ? <div className="rounded-xl border p-5 text-center" style={{ borderColor: "var(--border)", background: "var(--surface-2)" }}><strong>Vercel is not connected</strong><p className="nx-muted mt-1 text-[12.5px]">Connect Vercel via OAuth or a server-encrypted access token in Settings. NEXLY only displays live URLs returned by Vercel.</p><Link href="/settings#connections" className="nx-button primary sm mt-3">Connect Vercel</Link></div> : <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2 text-center text-[11.5px]"><div className="rounded-xl border p-2.5" style={{ borderColor: "var(--border)" }}><div className="nx-muted">Verified build</div><strong>{project.lastBuildStatus === "success" ? `Passed (v${project.previewVersion})` : "Not passed"}</strong></div><div className="rounded-xl border p-2.5" style={{ borderColor: "var(--border)" }}><div className="nx-muted">GitHub repo</div><strong className="truncate block">{project.repositoryFullName || "Required"}</strong></div><div className="rounded-xl border p-2.5" style={{ borderColor: "var(--border)" }}><div className="nx-muted">Deployment</div><strong>{state}</strong></div></div>
      {project.lastBuildStatus !== "success" && <div className="rounded-xl p-3 text-[12px] font-semibold" style={{ background: "rgba(217,119,6,.12)", color: "var(--amber)" }}>Run a verified local build before requesting a Vercel deployment.</div>}
      {!project.repositoryFullName && <div className="rounded-xl p-3 text-[12px]" style={{ background: "var(--surface-2)" }}>A linked GitHub repository is required for Vercel Git deployments. Open the <strong>GitHub</strong> button in the workspace toolbar to create and sync a repository first.</div>}
      <div><div className="nx-label">Deployment target</div><div className="grid grid-cols-2 gap-2"><button className="nx-button sm" style={target === "preview" ? { borderColor: "var(--brand)", background: "var(--brand-soft)", color: "var(--brand)" } : {}} onClick={() => setTarget("preview")}>Preview deployment</button><button className="nx-button sm" style={target === "production" ? { borderColor: "var(--brand)", background: "var(--brand-soft)", color: "var(--brand)" } : {}} onClick={() => setTarget("production")}>Production deployment</button></div></div>
      <div><div className="mb-2 flex items-center justify-between"><span className="nx-label !mb-0">Environment variables (optional)</span><button className="nx-button sm" onClick={() => setEnvList((items) => [...items, { key: "", value: "" }])}><Plus size={13} /> Add variable</button></div>{envList.map((item, index) => <div key={index} className="mb-2 flex gap-2"><input className="nx-input" placeholder="KEY_NAME" value={item.key} onChange={(e) => setEnvList((list) => list.map((v, i) => i === index ? { ...v, key: e.target.value } : v))} /><input type="password" className="nx-input" placeholder="Encrypted value (never logged)" value={item.value} onChange={(e) => setEnvList((list) => list.map((v, i) => i === index ? { ...v, value: e.target.value } : v))} /><button className="nx-button sm danger" onClick={() => setEnvList((list) => list.filter((_, i) => i !== index))}><X size={13} /></button></div>)}</div>
      <label className="flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-[12px]" style={{ borderColor: "var(--border)", background: "var(--surface-2)" }}><input type="checkbox" className="mt-0.5" checked={authorized} onChange={(e) => setAuthorized(e.target.checked)} /><span><strong>Deployment authorization:</strong> I authorize NEXLY to trigger a {target} deployment for this linked repository using my Vercel account.</span></label>
      <button className="nx-button primary w-full" disabled={busy || !project.repositoryFullName || project.lastBuildStatus !== "success"} onClick={startDeployment}><Rocket size={15} /> {busy ? "Requesting deployment..." : `Deploy ${target} to Vercel`}</button>
      {deploymentId && <div className="rounded-xl border p-3" style={{ borderColor: "var(--border)" }}><div className="flex items-center justify-between text-[12px]"><div className="flex items-center gap-2 font-bold"><CheckCircle2 size={15} /> Deployment ID: <code>{deploymentId.slice(0, 16)}</code></div><button className="nx-button sm" onClick={() => poll()}><RefreshCw size={12} /> Check status</button></div><div className="mt-2 text-[12px]">Status: <strong>{state}</strong></div>{liveUrl && <a href={liveUrl} target="_blank" rel="noreferrer" className="mt-2 inline-block rounded-lg px-3 py-2 text-[12px] font-bold text-white" style={{ background: "var(--mint)" }}>Open verified live URL ↗</a>}{logs.length > 0 && <div className="mt-3 max-h-36 overflow-auto rounded-lg bg-slate-950 p-2.5 font-mono text-[11px] text-slate-200">{logs.map((log, i) => <div key={i}><span style={{ color: log.type === "error" ? "#f87171" : "#34d399" }}>[{log.type}]</span> {log.text}</div>)}</div>}</div>}
    </div>}
  </div></div>;
}

export function CheckpointsModal({ project, checkpoints, onClose, onRefresh, notify }: ModalProps & { checkpoints: Array<{ id: string; label: string; buildStatus: string; createdAt: string; fileCount: Array<{ path: string; content: string }> }> }) {
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  async function create() {
    setBusy(true);
    const res = await fetch(`/api/projects/${project.id}/checkpoints`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ label: label.trim() || "Manual checkpoint" }) });
    if (res.ok) { setLabel(""); notify("Checkpoint saved"); await onRefresh(); }
    setBusy(false);
  }
  async function restore(id: string, checkpointLabel: string) {
    if (!window.confirm(`Restore "${checkpointLabel}"? A backup checkpoint will be created before restoring.`)) return;
    setBusy(true);
    const res = await fetch(`/api/projects/${project.id}/checkpoints`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "restore", checkpointId: id }) });
    const data = await res.json();
    if (res.ok) { notify("Checkpoint restored. Build again to update preview."); await onRefresh(); }
    else notify(data.error || "Restore failed", true);
    setBusy(false);
  }
  return <div className="nx-modal-backdrop" onClick={onClose}><div className="nx-modal max-w-[520px]" onClick={(e) => e.stopPropagation()}>
    <div className="mb-4 flex items-center justify-between"><div className="flex items-center gap-2"><History size={18} style={{ color: "var(--brand)" }} /><h2 className="text-lg font-bold">Checkpoints & recovery</h2></div><button onClick={onClose} className="nx-button sm ghost"><X size={16} /></button></div>
    <div className="flex gap-2"><input className="nx-input" placeholder="Checkpoint label (e.g. before redesign)" value={label} onChange={(e) => setLabel(e.target.value)} /><button className="nx-button primary sm" disabled={busy} onClick={create}>Save checkpoint</button></div>
    <div className="mt-4 max-h-80 space-y-2 overflow-y-auto">{checkpoints.map((cp) => <div key={cp.id} className="flex items-center justify-between gap-2 rounded-xl border p-3" style={{ borderColor: "var(--border)", background: "var(--surface-2)" }}><div><div className="text-[12.5px] font-bold">{cp.label}</div><div className="nx-muted mt-0.5 flex items-center gap-2 text-[11px]"><Clock3 size={11} /> <ClientDate value={cp.createdAt} variant="datetime" /> · {cp.fileCount.length} files · {cp.buildStatus}</div></div><button className="nx-button sm" disabled={busy} onClick={() => restore(cp.id, cp.label)}><RotateCcw size={12} /> Restore</button></div>)}{!checkpoints.length && <div className="nx-muted py-8 text-center text-[12.5px]">No checkpoints saved yet. Create one before major edits.</div>}</div>
  </div></div>;
}



/**
 * Private in-app feedback. What is sent — and only this:
 * - the category and the message text typed in this form;
 * - an excerpt ONLY when the user ticks the explicit consent box.
 * No conversation content, documents, or API keys are attached
 * automatically, and nothing is posted publicly.
 */
export function FeedbackModal({ onClose, notify }: { onClose: () => void; notify: (message: string, isError?: boolean) => void }) {
  const [category, setCategory] = useState<string>("general");
  const [message, setMessage] = useState("");
  const [includeExcerpt, setIncludeExcerpt] = useState(false);
  const [excerpt, setExcerpt] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!message.trim()) { notify("Please describe your feedback first.", true); return; }
    setBusy(true);
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category,
          message: message.trim(),
          consent: includeExcerpt,
          ...(includeExcerpt && excerpt.trim() ? { excerpt: excerpt.trim() } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not send feedback");
      notify("Feedback sent — thank you. It goes privately to the NEXLY owner.");
      onClose();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not send feedback", true);
    } finally { setBusy(false); }
  }

  return <div className="nx-modal-backdrop" onClick={onClose}><div className="nx-modal" onClick={(e) => e.stopPropagation()}>
    <div className="mb-4 flex items-center justify-between"><div className="flex items-center gap-2"><MessageSquarePlus size={19} style={{ color: "var(--brand)" }} /><h2 className="text-lg font-bold">Send feedback</h2></div><button onClick={onClose} className="nx-button sm ghost"><X size={16} /></button></div>
    <p className="nx-muted text-[12.5px] leading-relaxed">Feedback goes privately to the NEXLY owner — it is not posted publicly. We store only the category and the message you type below. We do <strong>not</strong> attach your conversations, documents, or API keys.</p>
    <div className="mt-4 space-y-4">
      <div><label className="nx-label">Category</label>
        <select className="nx-input" value={category} onChange={(e) => setCategory(e.target.value)}>
          {FEEDBACK_CATEGORIES.map((c) => <option key={c} value={c}>{FEEDBACK_CATEGORY_LABELS[c]}</option>)}
        </select>
      </div>
      <div><label className="nx-label">Your feedback</label>
        <textarea className="nx-input" rows={5} maxLength={FEEDBACK_MAX_MESSAGE_CHARS} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="What happened? What did you expect? Which model, and was it a text, image, or PDF question?" />
        <p className="nx-muted mt-1 text-[11px]">{message.length}/{FEEDBACK_MAX_MESSAGE_CHARS} characters. Please don’t paste API keys or other people’s private data.</p>
      </div>
      <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-[12px]" style={{ borderColor: "var(--border)", background: "var(--surface-2)" }}>
        <input type="checkbox" className="mt-0.5" checked={includeExcerpt} onChange={(e) => setIncludeExcerpt(e.target.checked)} />
        <span><strong>Optional:</strong> I give explicit consent to include the short excerpt below so the owner can reproduce the issue. Without this tick, no conversation text is sent.</span>
      </label>
      {includeExcerpt && <div><label className="nx-label">Conversation excerpt (optional, max {FEEDBACK_MAX_EXCERPT_CHARS} characters)</label>
        <textarea className="nx-input" rows={3} maxLength={FEEDBACK_MAX_EXCERPT_CHARS} value={excerpt} onChange={(e) => setExcerpt(e.target.value)} placeholder="Paste only the short part needed to reproduce the problem (remove anything sensitive first)" />
      </div>}
      <div className="flex justify-end gap-2">
        <button className="nx-button sm ghost" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="nx-button primary sm" onClick={submit} disabled={busy || !message.trim()}>{busy ? "Sending…" : "Send feedback privately"}</button>
      </div>
    </div>
  </div></div>;
}
