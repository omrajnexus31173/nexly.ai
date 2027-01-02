import type { MetadataRoute } from "next";

/** Public, indexable pages only — authenticated app areas stay out. */
export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();
  return [
    { url: "https://nexlyai.vercel.app/", lastModified, changeFrequency: "weekly", priority: 1 },
    { url: "https://nexlyai.vercel.app/auth", lastModified, changeFrequency: "monthly", priority: 0.6 },
    { url: "https://nexlyai.vercel.app/privacy", lastModified, changeFrequency: "yearly", priority: 0.4 },
    { url: "https://nexlyai.vercel.app/terms", lastModified, changeFrequency: "yearly", priority: 0.4 },
  ];
}
