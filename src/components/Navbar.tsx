"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, LogOut } from "lucide-react";
import { Brand } from "./Brand";
import { ThemeToggle } from "./ThemeToggle";

export function Navbar({ user }: { user: { name: string; email: string } | null }) {
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  async function logout() {
    setBusy(true);
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/");
    router.refresh();
  }
  return <header className="nx-nav">
    <div className="nx-container nx-nav-inner">
      <Brand />
      <nav className="nx-nav-links">
        <Link href="/#templates">Templates</Link>
        <Link href="/#capabilities">Capabilities</Link>
        <Link href="/#workflow">How it works</Link>
        <Link href="/#integrations">Integrations</Link>
      </nav>
      <div className="flex items-center gap-2">
        <ThemeToggle />
        {user ? <>
          <Link href="/dashboard" className="nx-button sm ghost ws-hide-mobile">{user.name.split(" ")[0]}</Link>
          <Link href="/projects/new" className="nx-button primary sm">New project <ArrowRight size={14} /></Link>
          <button onClick={logout} disabled={busy} className="nx-button sm ghost" title="Sign out" aria-label="Sign out"><LogOut size={15} /></button>
        </> : <>
          <Link href="/auth" className="nx-button sm ghost">Sign in</Link>
          <Link href="/auth?mode=register" className="nx-button primary sm">Start building <ArrowRight size={14} /></Link>
        </>}
      </div>
    </div>
  </header>;
}
