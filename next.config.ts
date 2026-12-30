import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["esbuild"],
  // The settings/RLS route serves src/db/0001_rls.sql by reading it from disk;
  // on serverless hosts that file must be traced into the function bundle.
  outputFileTracingIncludes: {
    "/api/settings/rls": ["src/db/0001_rls.sql"],
  },
  // Allow the dev server to be opened through proxied preview hosts
  // (e.g. Arena sandbox previews) without weakening production origins.
  allowedDevOrigins: ["*.e2b.app", "*.vercel.app"],
};

export default nextConfig;
