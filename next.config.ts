import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pdfjs/canvas/tesseract and Tesseract's runtime deps are loaded from
  // disk (worker threads, .wasm cores, native skia) — as externals their
  // full package files are traced into the function bundle, which plain
  // import-graph tracing misses for dynamically-required worker code.
  serverExternalPackages: ["esbuild", "pdfjs-dist", "@napi-rs/canvas", "tesseract.js", "tesseract.js-core", "wasm-feature-detect", "regenerator-runtime", "is-url", "bmp-js", "@tesseract.js-data/eng"],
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
    "/api/projects/[id]/agent": [
      "node_modules/react/**", "node_modules/react-dom/**", "node_modules/scheduler/**", "node_modules/lucide-react/dist/**",
      // Multimodal attachment pipeline: pdf.js standard fonts + Tesseract
      // English data are loaded from disk by relative path at runtime, which
      // NFT cannot see statically — trace them explicitly.
      "node_modules/pdfjs-dist/standard_fonts/**",
      "node_modules/@tesseract.js-data/eng/4.0.0_best_int/**",
      // Tesseract's Node worker (spawned by path at runtime) and its
      // dynamically-required core variants are anchored in the module
      // graph from src/lib/pdf-extract.ts; trace the worker tree too.
      "node_modules/tesseract.js/src/**",
    ],
    "/api/projects/[id]/build": ["node_modules/react/**", "node_modules/react-dom/**", "node_modules/scheduler/**", "node_modules/lucide-react/dist/**"],
    "/api/projects/**": ["node_modules/react/**", "node_modules/react-dom/**", "node_modules/scheduler/**", "node_modules/lucide-react/dist/**"],
    "/api/preview/[id]": ["node_modules/react/**", "node_modules/react-dom/**", "node_modules/scheduler/**", "node_modules/lucide-react/dist/**"],
    "/api/preview/**": ["node_modules/react/**", "node_modules/react-dom/**", "node_modules/scheduler/**", "node_modules/lucide-react/dist/**"],
  },
  async headers() {
    return [{
      source: "/(.*)",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      ],
    }];
  },
  // Allow the dev server to be opened through proxied preview hosts
  // (e.g. Arena sandbox previews) without weakening production origins.
  allowedDevOrigins: ["*.e2b.app", "*.vercel.app"],
};

export default nextConfig;
