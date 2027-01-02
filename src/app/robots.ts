import type { MetadataRoute } from "next";

/**
 * Public pages are indexable; authenticated app areas and APIs are not.
 * (Workspace/project/settings URLs contain private user data references
 * and must never be crawled.)
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/", "/projects/", "/dashboard", "/settings"],
      },
    ],
    sitemap: "https://nexlyai.vercel.app/sitemap.xml",
  };
}
