import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["esbuild"],
  // Allow the dev server to be opened through proxied preview hosts
  // (e.g. Arena sandbox previews) without weakening production origins.
  allowedDevOrigins: ["*.e2b.app", "*.vercel.app"],
};

export default nextConfig;
