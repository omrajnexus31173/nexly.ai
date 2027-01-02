"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, CheckCircle2, Sparkles, Loader2 } from "lucide-react";
import { Brand } from "@/components/Brand";
import { ThemeToggle } from "@/components/ThemeToggle";

function AuthContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const initialMode = searchParams.get("mode") === "register" ? "register" : "login";
  const next = searchParams.get("next") || "/dashboard";
  const [mode, setMode] = useState<"login" | "register">(initialMode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  // Deterministic initial "" (server + first client render identical);
  // the ?invite= param is applied in an effect — reading window.location
  // in the initializer mismatched server HTML (hydration #418).
  const [inviteCode, setInviteCode] = useState("");
  useEffect(() => { const code = searchParams.get("invite"); if (code) setInviteCode(code); }, [searchParams]);
  const [betaEnabled, setBetaEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const res = await fetch(`/api/auth/${mode}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(mode === "register" ? { name, email, password, ...(inviteCode.trim() ? { inviteCode: inviteCode.trim() } : {}) } : { name, email, password }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Authentication failed");
      router.push(next.startsWith("/") ? next : "/dashboard");
      router.refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "Authentication failed"); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/beta-status").then((r) => r.json()).then((d) => { if (!cancelled) setBetaEnabled(Boolean(d.inviteOnly)); }).catch(() => { if (!cancelled) setBetaEnabled(null); });
    return () => { cancelled = true; };
  }, []);

  async function openDemo() {
    setError("");
    setBusy(true);
    try {
      const res = await fetch("/api/auth/demo", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Unable to open demo workspace");
      router.push("/dashboard");
      router.refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "Demo unavailable"); }
    finally { setBusy(false); }
  }

  return <div className="min-h-screen" style={{ background: "var(--bg)" }}>
    <header className="nx-container flex h-[72px] items-center justify-between"><Brand /><ThemeToggle /></header>
    <main className="nx-container grid gap-10 py-10 lg:grid-cols-[1fr_460px] lg:items-center lg:py-20">
      <div>
        <span className="nx-pill brand"><Sparkles size={13} /> YOUR SOFTWARE STUDIO</span>
        <h1 className="nx-section-title mt-5">Turn an idea into real software in minutes.</h1>
        <p className="nx-muted mt-5 max-w-lg text-[15.5px] leading-relaxed">Describe your website, SaaS dashboard, storefront, or developer tool. NEXLY plans the architecture, writes actual files, compiles a live preview, and helps you ship to GitHub and Vercel.</p>
        <div className="mt-8 grid gap-3 sm:grid-cols-2">
          {["Private projects protected by your account", "Real editable source files & live preview", "Persistent project instructions & memory", "Transparent BYOK AI providers — no silent paid calls"].map((item) => <div key={item} className="flex items-start gap-2.5 text-[13px] font-medium"><CheckCircle2 size={17} className="mt-0.5 shrink-0" style={{ color: "var(--mint)" }} /><span>{item}</span></div>)}
        </div>
        <div className="mt-10 overflow-hidden rounded-2xl border p-3" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
          <div className="mb-2 flex items-center gap-1.5 px-2"><span className="h-2.5 w-2.5 rounded-full bg-rose-400" /><span className="h-2.5 w-2.5 rounded-full bg-amber-400" /><span className="h-2.5 w-2.5 rounded-full bg-emerald-400" /><span className="ml-2 text-[11px] font-semibold nx-muted">nexly studio / live workspace</span></div>
          <div className="grid grid-cols-3 gap-2 text-[11px]"><div className="rounded-lg p-2.5" style={{ background: "var(--surface-2)" }}><div className="font-bold">Explorer</div><div className="nx-muted mt-1">src/App.tsx</div><div className="nx-muted">src/styles.css</div><div className="nx-muted">supabase/schema.sql</div></div><div className="rounded-lg p-2.5" style={{ background: "var(--brand-soft)" }}><div className="font-bold" style={{ color: "var(--brand)" }}>Preview v4</div><div className="mt-2 h-2 rounded bg-current opacity-25" /><div className="mt-1.5 h-8 rounded bg-current opacity-15" /></div><div className="rounded-lg p-2.5" style={{ background: "var(--surface-2)" }}><div className="font-bold">Build verified</div><div className="nx-muted mt-1">0 compiler errors</div><div className="nx-muted">esbuild · isolated</div></div></div>
        </div>
      </div>
      <div className="nx-card p-6 sm:p-7">
        <div className="mb-6 flex rounded-xl p-1" style={{ background: "var(--surface-2)" }}>
          <button className="flex-1 rounded-lg py-2.5 text-[13px] font-bold transition" style={mode === "login" ? { background: "var(--surface)", color: "var(--ink)", boxShadow: "var(--shadow-sm)" } : { color: "var(--muted)" }} onClick={() => { setMode("login"); setError(""); }}>Sign in</button>
          <button className="flex-1 rounded-lg py-2.5 text-[13px] font-bold transition" style={mode === "register" ? { background: "var(--surface)", color: "var(--ink)", boxShadow: "var(--shadow-sm)" } : { color: "var(--muted)" }} onClick={() => { setMode("register"); setError(""); }}>Create account</button>
        </div>
        <h2 className="text-xl font-bold tracking-tight">{mode === "login" ? "Welcome back" : "Create your NEXLY workspace"}</h2>
        <p className="nx-muted mt-1 text-[13px]">{mode === "login" ? "Sign in to continue building your projects." : "Start with a real workspace and your first editable project."}</p>
        <form onSubmit={submit} className="mt-5 space-y-4">
          {mode === "register" && <div><label className="nx-label">Your name</label><input className="nx-input" required minLength={2} value={name} onChange={(e) => setName(e.target.value)} placeholder="Alex Morgan" /></div>}
          <div><label className="nx-label">Email address</label><input type="email" className="nx-input" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" /></div>
          <div><label className="nx-label">Password</label><input type="password" className="nx-input" required minLength={mode === "register" ? 8 : 1} value={password} onChange={(e) => setPassword(e.target.value)} placeholder={mode === "register" ? "At least 8 characters" : "Enter password"} /></div>
          {mode === "register" && (betaEnabled || inviteCode) && <div><label className="nx-label">Beta invite code</label><input className="nx-input" value={inviteCode} onChange={(e) => setInviteCode(e.target.value)} placeholder="Enter the code from your invitation" autoComplete="off" /><p className="nx-muted mt-1 text-[11px]">NEXLY is in a small private beta. Paste the invite code you received to create your account.</p></div>}
          {error && <div className="rounded-xl px-3 py-2.5 text-[12.5px] font-semibold" style={{ background: "rgba(220,38,38,.1)", color: "var(--red)" }}>{error}</div>}
          <button className="nx-button primary w-full" disabled={busy}>{busy ? <Loader2 size={16} className="animate-spin" /> : <ArrowRight size={16} />}{mode === "login" ? "Sign in to workspace" : "Create free account"}</button>
        </form>
        <div className="my-5 flex items-center gap-3 text-[11px] font-semibold nx-muted"><span className="h-px flex-1" style={{ background: "var(--border)" }} />OR EXPLORE FIRST<span className="h-px flex-1" style={{ background: "var(--border)" }} /></div>
        <button onClick={openDemo} disabled={busy} className="nx-button w-full"><Sparkles size={16} style={{ color: "var(--brand)" }} />Open persistent demo workspace</button>
        <div className="mt-3 text-center text-[11px] nx-muted">Each demo click creates its own isolated private demo account with 3 built sample projects.</div>
        <div className="mt-5 text-center text-[12px] nx-muted"><Link href="/" className="hover:underline">← Back to NEXLY home</Link></div>
      </div>
    </main>
  </div>;
}

export default function AuthPage() {
  return <Suspense fallback={<div className="p-10 text-center">Loading NEXLY...</div>}><AuthContent /></Suspense>;
}
