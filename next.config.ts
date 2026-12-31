import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["esbuild"],
  // The settings/RLS route serves src/db/0001_rls.sql by reading it from disk;
  // on serverless hosts that file must be traced into the function bundle.
  outputFileTracingIncludes: {
    "/api/settings/rls": ["src/db/0001_rls.sql"],
    // The preview builder bundles generated apps with esbuild at request
    // time, resolving react/react-dom/lucide-react from node_modules on
    // disk. Trace those packages in full: default tracing only packs the
    // entry files Next itself uses, leaving react's cjs/* siblings behind
    // so every serverless React build fails ("Could not resolve
    // ./cjs/react.production.js").
    "/api/projects": ["node_modules/react/**", "node_modules/react-dom/**", "node_modules/scheduler/**", "node_modules/lucide-react/dist/**"],
    "/api/projects/[id]/agent": ["node_modules/react/**", "node_modules/react-dom/**", "node_modules/scheduler/**", "node_modules/lucide-react/dist/**"],
    "/api/projects/[id]/build": ["node_modules/react/**", "node_modules/react-dom/**", "node_modules/scheduler/**", "node_modules/lucide-react/dist/**"],
    "/api/projects/**": ["node_modules/react/**", "node_modules/react-dom/**", "node_modules/scheduler/**", "node_modules/lucide-react/dist/**"],
    "/api/preview/[id]": ["node_modules/react/**", "node_modules/react-dom/**", "node_modules/scheduler/**", "node_modules/lucide-react/dist/**"],
    "/api/preview/**": ["node_modules/react/**", "node_modules/react-dom/**", "node_modules/scheduler/**", "node_modules/lucide-react/dist/**"],
  },
  // Allow the dev server to be opened through proxied preview hosts
  // (e.g. Arena sandbox previews) without weakening production origins.
  allowedDevOrigins: ["*.e2b.app", "*.vercel.app"],
};

export default nextConfig;
