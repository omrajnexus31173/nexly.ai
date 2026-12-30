import { eq } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { db } from "@/db";
import { projectInstructions, projects, userSettings, users } from "@/db/schema";
import { runProjectBuild, persistBuildResult } from "@/lib/agent/build";
import { createDevelopmentPlan, generateProjectFiles } from "@/lib/agent/scaffold";
import { saveFileMap } from "@/lib/projects";
import type { SupportedStack } from "@/lib/types";

export async function createIsolatedDemoUser() {
  const suffix = Math.random().toString(36).slice(2, 10);
  const [user] = await db.insert(users).values({
    email: `demo-${suffix}@nexly.local`,
    name: "Demo Explorer",
    passwordHash: await bcrypt.hash(Math.random().toString(36) + "Demo2026!", 10),
  }).returning();
  await db.insert(userSettings).values({ userId: user.id, monthlyBudgetCents: 0, allowPaidModels: false, theme: "light" }).onConflictDoNothing();
  await seedDemoProjects(user.id);
  return user;
}

export async function ensureDemoUser() {
  const [existing] = await db.select().from(users).where(eq(users.email, "demo@nexly.ai")).limit(1);
  if (existing) return existing;
  const [user] = await db.insert(users).values({
    email: "demo@nexly.ai",
    name: "Alex Morgan",
    passwordHash: await bcrypt.hash("NexlyDemo2026!", 11),
  }).returning();
  await db.insert(userSettings).values({ userId: user.id, monthlyBudgetCents: 0, allowPaidModels: false, theme: "light" }).onConflictDoNothing();
  await seedDemoProjects(user.id);
  return user;
}

async function seedDemoProjects(userId: string) {
  const seeds: Array<{ name: string; description: string; stack: SupportedStack; category: string; instructions: string }> = [
    { name: "PulseOps Analytics", description: "A modern SaaS operations dashboard with revenue metrics, searchable customer records, interactive reports, and activity insights.", stack: "react", category: "dashboard", instructions: "Keep the navigation clean and make the revenue metrics immediately visible. Use an indigo accent palette." },
    { name: "Atelier Commerce", description: "A refined e-commerce storefront for curated design objects with product search, category filters, and an interactive shopping cart.", stack: "react", category: "ecommerce", instructions: "Prioritize approachable shopping UX and a warm editorial design." },
    { name: "Studio North Portfolio", description: "A polished agency website showcasing creative work, services, testimonials, and a working contact experience.", stack: "html", category: "website", instructions: "Use clean typography and generous whitespace." },
  ];

  for (const seed of seeds) {
    const files = generateProjectFiles({ name: seed.name, description: seed.description, stack: seed.stack, instructions: [seed.instructions] });
    const [project] = await db.insert(projects).values({
      userId,
      name: seed.name,
      description: seed.description,
      stack: seed.stack,
      category: seed.category,
      status: "ready",
      specification: {
        summary: `${seed.name} — ${seed.description}`,
        category: seed.category,
        stack: seed.stack,
        coreFeatures: ["Interactive live workspace", "Persistent local data", "Responsive navigation", "Supabase-ready SQL schema"],
        dataModel: ["id", "title", "category", "status", "value", "description"],
        integrations: ["GitHub sync", "Vercel deployment"],
        guardrails: ["No exposed secrets", "Preserve user instructions"],
      } as unknown as Record<string, unknown>,
      plan: createDevelopmentPlan({ summary: seed.description, category: seed.category, stack: seed.stack, targetAudience: "Modern teams", coreFeatures: ["Interactive workspace", "Persistent state", "Responsive layout"], designDirection: "Clean editorial", dataModel: [], integrations: [], guardrails: [], sources: [] }),
    }).returning();
    await db.insert(projectInstructions).values({ userId, projectId: project.id, content: seed.instructions, category: "design", priority: 10, isActive: true });
    await saveFileMap(project.id, files);
    const build = await runProjectBuild(project, files);
    await persistBuildResult(userId, project.id, build);
  }
}

export async function createUserWelcomeProject(userId: string) {
  const [existing] = await db.select().from(projects).where(eq(projects.userId, userId)).limit(1);
  if (existing) return;
  const name = "My First NEXLY App";
  const description = "A polished interactive workspace for organizing projects, tasks, and ideas with live search, status tracking, and analytics.";
  const files = generateProjectFiles({ name, description, stack: "react", instructions: [] });
  const [project] = await db.insert(projects).values({
    userId,
    name,
    description,
    stack: "react",
    category: "web-app",
    status: "ready",
    specification: { summary: `${name} — ${description}`, category: "web-app", stack: "react", coreFeatures: ["Interactive workspace", "Live search", "Persistent local items", "Analytics snapshot"], dataModel: ["id", "title", "status", "value"], integrations: ["GitHub", "Vercel"], guardrails: ["No secrets in client code"], sources: [] } as unknown as Record<string, unknown>,
    plan: createDevelopmentPlan({ summary: description, category: "web-app", stack: "react", targetAudience: "Everyone", coreFeatures: ["Workspace", "Search", "Analytics"], designDirection: "Clean", dataModel: [], integrations: [], guardrails: [], sources: [] }),
  }).returning();
  await saveFileMap(project.id, files);
  const result = await runProjectBuild(project, files);
  await persistBuildResult(userId, project.id, result);
}
