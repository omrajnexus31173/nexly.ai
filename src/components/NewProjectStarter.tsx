"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Brand } from "./Brand";
import { readTemplatePrefill } from "@/lib/workspace-preview";

/**
 * "New Project" landing: immediately creates a bare conversation project
 * through the existing POST /api/projects endpoint (conversation mode —
 * no name/description demanded, nothing built) and replaces the URL with
 * the workspace, where the user starts typing. Landing-template links
 * (`?prompt=&name=&stack=`) carry their intent into the creation and the
 * prompt is forwarded so the workspace can prefill the composer.
 *
 * Creation happens in an effect (never during render/prefetch), guarded
 * to run exactly once per mount, so link prefetching cannot spawn
 * projects and StrictMode double-effects cannot duplicate it.
 */
const STACKS = ["react", "html", "next", "node"] as const;

export function NewProjectStarter() {
  const router = useRouter();
  const [error, setError] = useState("");
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void (async () => {
      try {
        const prefill = readTemplatePrefill(window.location.search);
        const res = await fetch("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            conversation: true,
            ...(prefill?.name ? { name: prefill.name } : {}),
            ...(prefill?.prompt ? { description: prefill.prompt } : {}),
            ...(prefill?.stack && (STACKS as readonly string[]).includes(prefill.stack) ? { stack: prefill.stack } : {}),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Could not start a new conversation");
        const id = data.project?.id as string | undefined;
        if (!id) throw new Error("Could not start a new conversation");
        router.replace(prefill?.prompt ? `/projects/${id}?prompt=${encodeURIComponent(prefill.prompt)}` : `/projects/${id}`);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not start a new conversation");
      }
    })();
  }, [router]);

  return <div className="min-h-screen" style={{ background: "var(--bg)" }}>
    <header className="border-b" style={{ borderColor: "var(--border)", background: "var(--surface)" }}>
      <div className="nx-container flex h-[66px] items-center justify-between"><Brand href="/dashboard" /><Link href="/dashboard" className="nx-button sm">Dashboard</Link></div>
    </header>
    <main className="nx-container flex min-h-[60vh] items-center justify-center py-16">
      <div className="nx-card w-full max-w-md p-8 text-center">
        {error ? <>
          <h1 className="text-[18px] font-bold tracking-tight">Couldn’t start a new conversation</h1>
          <p className="nx-muted mt-2 text-[13px] leading-relaxed">{error}</p>
          <Link href="/dashboard" className="nx-button primary mt-5">Back to dashboard</Link>
        </> : <>
          <Loader2 size={26} className="mx-auto animate-spin" style={{ color: "var(--brand)" }} />
          <h1 className="mt-4 text-[18px] font-bold tracking-tight">Starting your conversation…</h1>
          <p className="nx-muted mt-2 text-[13px] leading-relaxed">Your workspace opens right away — just describe what you want to build.</p>
        </>}
      </div>
    </main>
  </div>;
}
