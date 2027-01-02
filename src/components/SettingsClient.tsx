"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Activity, ArrowLeft, CheckCircle2, Database, Download, GitBranch, KeyRound, Layers, LogOut, RefreshCw, Rocket, ShieldAlert, ShieldCheck, SlidersHorizontal, Sparkles, Trash2 } from "lucide-react";
import { Brand } from "./Brand";
import { ClientDate, formatNumberDeterministic } from "./DateText";
import { ThemeToggle } from "./ThemeToggle";

type SettingsData = {
  user: { id: string; name: string; email: string };
  settings: { monthlyBudgetCents: number; allowPaidModels: boolean; preferredProvider: string; theme: string };
  models: Array<{ id: string; label: string; provider: string; codingScore: number; reasoningScore: number; contextWindow: number; supportsTools: boolean; supportsStreaming: boolean; paid: boolean; inputCostPerMillionUsd: number; outputCostPerMillionUsd: number }>;
  providers: { availability: Array<{ provider: string; configured: boolean; source?: string; enabled: boolean; budgetCents: number; spentCents: number }>; allowPaidModels: boolean; monthlyBudgetCents: number };
  github: { connected: boolean; username: string | null; oauthConfigured: boolean };
  vercel: { connected: boolean; username: string | null; oauthConfigured: boolean };
  supabase: { primaryDatabaseReady: boolean; externalConnected: boolean; rlsMigration: string };
  usage: Array<{ id: string; provider: string; model: string; inputTokens: number; outputTokens: number; costCents: number; status: string; fallbackFrom: string | null; errorMessage: string | null; createdAt: string }>;
  audits: Array<{ id: string; action: string; createdAt: string }>;
  providerErrors: Array<{ provider: string; lastError: string | null; spentCents: number; budgetCents: number }>;
};

const AI_PROVIDERS = [
  { id: "openai", label: "OpenAI", placeholder: "sk-..." },
  { id: "anthropic", label: "Anthropic", placeholder: "sk-ant-..." },
  { id: "gemini", label: "Google Gemini", placeholder: "AIza..." },
  { id: "deepseek", label: "DeepSeek", placeholder: "sk-..." },
];

export function SettingsClient({ initial }: { initial: SettingsData }) {
  const [data, setData] = useState(initial);
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [githubToken, setGithubToken] = useState("");
  const [vercelToken, setVercelToken] = useState("");
  const [supabaseUrl, setSupabaseUrl] = useState("");
  const [supabaseAnon, setSupabaseAnon] = useState("");
  const [supabaseService, setSupabaseService] = useState("");
  const [budgetInput, setBudgetInput] = useState(String(initial.settings.monthlyBudgetCents / 100));
  const [nameInput, setNameInput] = useState(initial.user.name);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  const reload = useCallback(async () => {
    const res = await fetch("/api/settings", { cache: "no-store" });
    if (res.ok) setData(await res.json());
  }, []);

  useEffect(() => {
    fetch("/api/integrations/supabase").then((r) => r.json()).then((d) => { if (d.projectUrl) setSupabaseUrl(d.projectUrl); }).catch(() => {});
  }, []);

  async function patchSettings(payload: Record<string, unknown>, message = "Settings saved") {
    setError(""); setNotice(""); setBusy(true);
    try {
      const res = await fetch("/api/settings", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const response = await res.json();
      if (!res.ok) throw new Error(response.error || "Save failed");
      setNotice(message);
      await reload();
    } catch (err) { setError(err instanceof Error ? err.message : "Save failed"); }
    finally { setBusy(false); }
  }

  async function saveProviderKey(provider: string) {
    if (!keys[provider]) return;
    setError(""); setNotice(""); setBusy(true);
    try {
      const res = await fetch("/api/settings/providers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider, apiKey: keys[provider] }) });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || "Could not save provider key");
      setKeys((current) => ({ ...current, [provider]: "" }));
      setNotice(`${provider} API key encrypted and saved.`);
      await reload();
    } catch (err) { setError(err instanceof Error ? err.message : "Could not save key"); }
    finally { setBusy(false); }
  }

  async function toggleProvider(provider: string, enabled: boolean) {
    await fetch("/api/settings/providers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider, action: "toggle", isEnabled: enabled }) });
    await reload();
  }

  async function removeProvider(provider: string) {
    await fetch(`/api/settings/providers?provider=${provider}`, { method: "DELETE" });
    setNotice(`Removed stored ${provider} API key.`);
    await reload();
  }

  async function connectIntegration(provider: "github" | "vercel", token: string) {
    setError(""); setNotice(""); setBusy(true);
    try {
      const res = await fetch(`/api/integrations/${provider}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || "Connection failed");
      if (provider === "github") setGithubToken(""); else setVercelToken("");
      setNotice(`${provider === "github" ? "GitHub" : "Vercel"} connected as ${result.username}.`);
      await reload();
    } catch (err) { setError(err instanceof Error ? err.message : "Connection failed"); }
    finally { setBusy(false); }
  }

  async function disconnectIntegration(provider: "github" | "vercel") {
    await fetch(`/api/integrations/${provider}`, { method: "DELETE" });
    setNotice(`Disconnected ${provider}.`);
    await reload();
  }

  async function saveSupabase(event: React.FormEvent) {
    event.preventDefault();
    setError(""); setNotice(""); setBusy(true);
    try {
      const res = await fetch("/api/integrations/supabase", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectUrl: supabaseUrl, anonKey: supabaseAnon, serviceRoleKey: supabaseService }) });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || "Supabase config failed");
      setSupabaseAnon(""); setSupabaseService("");
      setNotice("Supabase project credentials encrypted and saved server-side.");
      await reload();
    } catch (err) { setError(err instanceof Error ? err.message : "Supabase config failed"); }
    finally { setBusy(false); }
  }

  async function logout() { await fetch("/api/auth/logout", { method: "POST" }); router.push("/"); router.refresh(); }

  return <div className="app-shell-page">
    <aside className="app-sidebar"><Brand href="/dashboard" /><div><Link href="/dashboard" className="app-sidebar-link"><ArrowLeft size={16} /> Back to dashboard</Link><Link href="/projects/new" className="app-sidebar-link"><Sparkles size={16} /> New project</Link><div className="mt-4 px-3 text-[10px] font-extrabold uppercase tracking-[0.14em] nx-muted">Settings</div><a href="#ai-models" className="app-sidebar-link active"><SlidersHorizontal size={16} /> AI models & budget</a><a href="#connections" className="app-sidebar-link"><GitBranch size={16} /> Connections</a><a href="#usage" className="app-sidebar-link"><Activity size={16} /> Usage & audits</a></div><div className="mt-auto"><button onClick={logout} className="app-sidebar-link"><LogOut size={15} /> Sign out</button></div></aside>
    <main className="min-w-0 px-4 py-6 sm:px-8 sm:py-8"><div className="mx-auto max-w-5xl space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3"><div><span className="nx-pill brand">ACCOUNT & PLATFORM CONTROL</span><h1 className="mt-2 text-[28px] font-extrabold tracking-tight">Settings</h1><p className="nx-muted text-[13px]">Manage AI providers, spending guardrails, GitHub, Vercel, and Supabase connections.</p></div><div className="flex gap-2"><ThemeToggle /><button onClick={reload} className="nx-button sm"><RefreshCw size={14} /> Refresh</button></div></header>
      {notice && <div className="rounded-xl px-4 py-3 text-[13px] font-semibold" style={{ background: "rgba(13,155,107,.12)", color: "var(--mint)" }}>{notice}</div>}
      {error && <div className="rounded-xl px-4 py-3 text-[13px] font-semibold" style={{ background: "rgba(220,38,38,.12)", color: "var(--red)" }}>{error}</div>}

      <section id="ai-models" className="space-y-4">
        <div className="nx-card p-5"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-[16px] font-bold">AI budget & authorization</h2><p className="nx-muted mt-0.5 text-[12.5px]">No paid API calls are made unless you explicitly enable paid usage AND set a monthly budget.</p></div><span className={`nx-pill ${data.settings.allowPaidModels && data.settings.monthlyBudgetCents > 0 ? "success" : "warning"}`}>{data.settings.allowPaidModels && data.settings.monthlyBudgetCents > 0 ? "Paid calls authorized" : "Paid calls blocked"}</span></div>
          <div className="mt-4 grid gap-4 sm:grid-cols-3"><div><label className="nx-label">Monthly spending limit (USD)</label><div className="flex gap-2"><input type="number" min="0" step="0.50" className="nx-input" value={budgetInput} onChange={(e) => setBudgetInput(e.target.value)} /><button className="nx-button sm" disabled={busy} onClick={() => patchSettings({ monthlyBudgetCents: Math.round((Number(budgetInput) || 0) * 100) })}>Save</button></div></div>
            <div className="flex flex-col justify-between rounded-xl border p-3" style={{ borderColor: "var(--border)", background: "var(--surface-2)" }}><span className="text-[12px] font-bold">Authorize paid model requests</span><label className="mt-2 flex cursor-pointer items-center gap-2 text-[12px]"><input type="checkbox" checked={data.settings.allowPaidModels} onChange={(e) => patchSettings({ allowPaidModels: e.target.checked }, e.target.checked ? "Paid API usage authorized up to your budget." : "Paid API usage disabled.")} /> I authorize pay-per-use API charges up to my configured limit</label></div>
            <div><label className="nx-label">Default routing preference</label><select className="nx-input" value={data.settings.preferredProvider} onChange={(e) => patchSettings({ preferredProvider: e.target.value })}><option value="auto">Auto (best eligible → local fallback)</option><option value="local">NEXLY Local Architect only</option><option value="openai">OpenAI</option><option value="anthropic">Anthropic</option><option value="gemini">Google Gemini</option><option value="deepseek">DeepSeek</option></select></div>
          </div>
        </div>
        <div className="grid gap-4 md:grid-cols-2">{AI_PROVIDERS.map((provider) => { const status = data.providers.availability.find((a) => a.provider === provider.id); return <div key={provider.id} className="nx-card p-5"><div className="flex items-center justify-between"><div className="flex items-center gap-2"><KeyRound size={17} style={{ color: "var(--brand)" }} /><strong className="text-[14.5px]">{provider.label}</strong></div><span className={`nx-pill ${status?.configured ? "success" : ""}`}>{status?.configured ? (status.source === "environment" ? "Server env key" : "Stored key") : "Not configured"}</span></div>
          <p className="nx-muted mt-1 text-[11.5px]">Official API adapter · Encrypted at rest · Auto-fallback enabled</p>
          <div className="mt-3 flex gap-2"><input type="password" className="nx-input" placeholder={provider.placeholder} value={keys[provider.id] || ""} onChange={(e) => setKeys((k) => ({ ...k, [provider.id]: e.target.value }))} /><button className="nx-button sm" disabled={busy || !keys[provider.id]} onClick={() => saveProviderKey(provider.id)}>Save</button></div>
          {status?.configured && <div className="mt-3 flex items-center justify-between text-[11.5px]"><label className="flex cursor-pointer items-center gap-1.5"><input type="checkbox" checked={status.enabled} onChange={(e) => toggleProvider(provider.id, e.target.checked)} /> Enabled</label><button className="text-red-500 hover:underline" onClick={() => removeProvider(provider.id)}>Remove personal key</button></div>}
        </div>; })}</div>
        <div className="nx-card p-5"><div className="flex items-center gap-2 text-[14px] font-bold"><Layers size={16} style={{ color: "var(--brand)" }} /> Model registry</div><div className="mt-3 overflow-x-auto"><table className="w-full text-left text-[12px]"><thead><tr className="border-b" style={{ borderColor: "var(--border)" }}><th className="py-2">Model</th><th>Coding</th><th>Context</th><th>Tools</th><th>Billing</th></tr></thead><tbody>{data.models.map((model) => <tr key={model.id} className="border-b last:border-0" style={{ borderColor: "var(--border)" }}><td className="py-2.5 font-semibold">{model.label}</td><td>{model.codingScore}/10</td><td>{formatNumberDeterministic(model.contextWindow)}</td><td>{model.supportsTools ? "Yes" : "No"}</td><td>{model.paid ? "Paid (opt-in)" : "Free deterministic"}</td></tr>)}</tbody></table></div></div>
      </section>

      <section id="connections" className="space-y-4"><h2 className="text-[18px] font-bold">Connected services</h2>
        <div className="grid gap-4 md:grid-cols-2"><div className="nx-card p-5"><div className="flex items-center justify-between"><div className="flex items-center gap-2 font-bold"><GitBranch size={17} /> GitHub</div><span className={`nx-pill ${data.github.connected ? "success" : "warning"}`}>{data.github.connected ? `Connected · @${data.github.username}` : "Not connected"}</span></div>
          <p className="nx-muted mt-2 text-[12px]">Create private repositories, commit generated files, manage branches, and pull authorized code.</p>
          {data.github.connected ? <button className="nx-button sm danger mt-3" onClick={() => disconnectIntegration("github")}>Disconnect GitHub</button> : <div className="mt-3 space-y-2">{data.github.oauthConfigured && <a href="/api/integrations/github/connect" className="nx-button sm">Connect with GitHub OAuth</a>}<div className="flex gap-2"><input type="password" className="nx-input" placeholder="Personal access token (repo scope)" value={githubToken} onChange={(e) => setGithubToken(e.target.value)} /><button className="nx-button sm primary" disabled={busy || !githubToken} onClick={() => connectIntegration("github", githubToken)}>Connect</button></div></div>}
        </div>
        <div className="nx-card p-5"><div className="flex items-center justify-between"><div className="flex items-center gap-2 font-bold"><Rocket size={17} /> Vercel</div><span className={`nx-pill ${data.vercel.connected ? "success" : "warning"}`}>{data.vercel.connected ? `Connected · ${data.vercel.username}` : "Not connected"}</span></div>
          <p className="nx-muted mt-2 text-[12px]">Deploy linked GitHub repositories to real Vercel preview or production URLs after approval.</p>
          {data.vercel.connected ? <button className="nx-button sm danger mt-3" onClick={() => disconnectIntegration("vercel")}>Disconnect Vercel</button> : <div className="mt-3 space-y-2">{data.vercel.oauthConfigured && <a href="/api/integrations/vercel/connect" className="nx-button sm">Connect with Vercel OAuth</a>}<div className="flex gap-2"><input type="password" className="nx-input" placeholder="Vercel access token" value={vercelToken} onChange={(e) => setVercelToken(e.target.value)} /><button className="nx-button sm primary" disabled={busy || !vercelToken} onClick={() => connectIntegration("vercel", vercelToken)}>Connect</button></div></div>}
        </div>
        <div className="nx-card p-5 md:col-span-2"><div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-2 font-bold"><Database size={17} /> PostgreSQL / Supabase</div><span className="nx-pill success">Primary PostgreSQL active · RLS applied</span></div>
          <p className="nx-muted mt-2 text-[12px]">NEXLY persists metadata, conversations, files, instructions, builds, and checkpoints in PostgreSQL with tenant-scoped queries and RLS policies. Optionally link an external Supabase project below.</p>
          <form onSubmit={saveSupabase} className="mt-3 grid gap-2 sm:grid-cols-4"><input className="nx-input" placeholder="https://your-project.supabase.co" value={supabaseUrl} onChange={(e) => setSupabaseUrl(e.target.value)} /><input type="password" className="nx-input" placeholder="Publishable / anon key" value={supabaseAnon} onChange={(e) => setSupabaseAnon(e.target.value)} /><input type="password" className="nx-input" placeholder="Service role (encrypted server-side)" value={supabaseService} onChange={(e) => setSupabaseService(e.target.value)} /><button className="nx-button sm" type="submit" disabled={busy}>Save Supabase link</button></form>
          <div className="mt-3 flex flex-wrap gap-2"><a href="/api/settings/rls" className="nx-button sm"><Download size={13} /> Download RLS SQL policy</a><a href="/api/settings/export" className="nx-button sm"><Download size={13} /> Export all my workspace data</a></div>
        </div>
        <div className="nx-card p-5 md:col-span-2"><div className="flex items-center gap-2 font-bold"><ShieldCheck size={17} /> Profile & account</div><div className="mt-3 flex flex-col gap-2 sm:flex-row"><input className="nx-input" value={nameInput} onChange={(e) => setNameInput(e.target.value)} /><span className="nx-input nx-muted" style={{ background: "var(--surface-2)" }}>{data.user.email}</span><button className="nx-button sm" onClick={() => patchSettings({ name: nameInput }, "Profile updated")}>Update name</button></div></div>
        </div>
      </section>

      <section id="usage" className="nx-card p-5"><div className="flex items-center justify-between"><h2 className="text-[16px] font-bold">Model usage & error history</h2><span className="nx-pill">{data.usage.length} events · ${(data.usage.reduce((sum, r) => sum + r.costCents, 0) / 100).toFixed(3)} total</span></div>
        {data.providerErrors.length > 0 && <div className="mt-3 rounded-xl border p-3 text-[12px]" style={{ borderColor: "var(--border)", background: "var(--surface-2)" }}><div className="flex items-center gap-2 font-bold"><ShieldAlert size={15} style={{ color: "var(--amber)" }} /> Provider errors</div>{data.providerErrors.map((err) => <div key={err.provider} className="mt-1 nx-muted">{err.provider}: {err.lastError}</div>)}</div>}
        <div className="mt-3 overflow-x-auto">{data.usage.length === 0 ? <p className="nx-muted text-[12.5px]">No external AI model calls yet. Local Architect generation does not incur API charges.</p> : <table className="w-full text-left text-[12px]"><thead><tr className="border-b" style={{ borderColor: "var(--border)" }}><th className="py-2">When</th><th>Provider / Model</th><th>Tokens</th><th>Cost</th><th>Status</th></tr></thead><tbody>{data.usage.map((log) => <tr key={log.id} className="border-b last:border-0" style={{ borderColor: "var(--border)" }}><td className="py-2"><ClientDate value={log.createdAt} variant="datetime" /></td><td>{log.model}{log.fallbackFrom ? ` (fallback from ${log.fallbackFrom})` : ""}</td><td>{log.inputTokens + log.outputTokens}</td><td>${(log.costCents / 100).toFixed(3)}</td><td><span className={`nx-pill ${log.status === "success" ? "success" : "error"}`}>{log.status}</span>{log.errorMessage && <div className="max-w-xs truncate text-[10.5px] text-red-500">{log.errorMessage}</div>}</td></tr>)}</tbody></table>}</div>
        {data.audits.length > 0 && <div className="mt-4 border-t pt-3" style={{ borderColor: "var(--border)" }}><div className="text-[12px] font-bold">Recent audit events</div><div className="mt-2 flex flex-wrap gap-1.5">{data.audits.slice(0, 12).map((audit) => <span key={audit.id} className="nx-pill" style={{ fontSize: 10 }}>{audit.action} · <ClientDate value={audit.createdAt} /></span>)}</div></div>}
      </section>
    </div></main>
  </div>;
}
