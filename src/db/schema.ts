import {
  pgTable,
  uuid,
  text,
  timestamp,
  jsonb,
  integer,
  boolean,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  avatarUrl: text("avatar_url"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("sessions_user_idx").on(table.userId)]
);

export const userSettings = pgTable("user_settings", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  monthlyBudgetCents: integer("monthly_budget_cents").default(0).notNull(),
  allowPaidModels: boolean("allow_paid_models").default(false).notNull(),
  preferredProvider: text("preferred_provider").default("auto").notNull(),
  theme: text("theme").default("light").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const providerCredentials = pgTable(
  "provider_credentials",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    apiKeyEncrypted: text("api_key_encrypted").notNull(),
    isEnabled: boolean("is_enabled").default(true).notNull(),
    budgetCents: integer("budget_cents").default(0).notNull(),
    spentCents: integer("spent_cents").default(0).notNull(),
    lastError: text("last_error"),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("provider_credentials_user_provider_idx").on(table.userId, table.provider)]
);

export const integrations = pgTable(
  "integrations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    accessTokenEncrypted: text("access_token_encrypted").notNull(),
    refreshTokenEncrypted: text("refresh_token_encrypted"),
    externalAccountId: text("external_account_id"),
    username: text("username"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
    connectedAt: timestamp("connected_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("integrations_user_provider_idx").on(table.userId, table.provider)]
);

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull(),
    stack: text("stack").notNull().default("react"),
    category: text("category").notNull().default("web-app"),
    status: text("status").notNull().default("draft"),
    attachments: jsonb("attachments").$type<Array<{ name: string; content: string }>>().default([]).notNull(),
    specification: jsonb("specification").$type<Record<string, unknown>>().default({}).notNull(),
    plan: jsonb("plan").$type<Record<string, unknown>>().default({}).notNull(),
    knownIssues: jsonb("known_issues").$type<string[]>().default([]).notNull(),
    lastBuildStatus: text("last_build_status").notNull().default("not_built"),
    generationSource: text("generation_source").default("").notNull(),
    capabilityTier: text("capability_tier").default("template-starter").notNull(),
    previewVersion: integer("preview_version").notNull().default(0),
    repositoryId: text("repository_id"),
    repositoryFullName: text("repository_full_name"),
    repositoryUrl: text("repository_url"),
    repositoryDefaultBranch: text("repository_default_branch").default("main"),
    vercelProjectId: text("vercel_project_id"),
    vercelDeploymentId: text("vercel_deployment_id"),
    deploymentState: text("deployment_state").notNull().default("not_deployed"),
    deploymentUrl: text("deployment_url"),
    lastCommitSha: text("last_commit_sha"),
    isPinned: boolean("is_pinned").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("projects_user_updated_idx").on(table.userId, table.updatedAt)]
);

export const projectInstructions = pgTable(
  "project_instructions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    category: text("category").notNull().default("requirement"),
    priority: integer("priority").notNull().default(10),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("instructions_project_idx").on(table.projectId)]
);

export const projectFiles = pgTable(
  "project_files",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    content: text("content").notNull().default(""),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("project_files_project_path_idx").on(table.projectId, table.path)]
);

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull().default("New conversation"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("conversations_project_updated_idx").on(table.projectId, table.updatedAt)]
);

export const projectMessages = pgTable(
  "project_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id").references(() => conversations.id, { onDelete: "set null" }),
    role: text("role").notNull(),
    content: text("content").notNull(),
    mode: text("mode"),
    providerUsed: text("provider_used"),
    modelUsed: text("model_used"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("messages_project_created_idx").on(table.projectId, table.createdAt)]
);

export const projectBuilds = pgTable(
  "project_builds",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    output: text("output").notNull().default(""),
    diagnostics: jsonb("diagnostics").$type<Array<{ file?: string; line?: number; message: string; severity: "error" | "warning" }>>().default([]).notNull(),
    durationMs: integer("duration_ms").default(0).notNull(),
    previewVersion: integer("preview_version").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("builds_project_created_idx").on(table.projectId, table.createdAt)]
);

export const projectCheckpoints = pgTable(
  "project_checkpoints",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    filesSnapshot: jsonb("files_snapshot").$type<Array<{ path: string; content: string }>>().default([]).notNull(),
    buildStatus: text("build_status").default("unknown").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("checkpoints_project_created_idx").on(table.projectId, table.createdAt)]
);

export const projectAssets = pgTable(
  "project_assets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    mime: text("mime").notNull(),
    prompt: text("prompt"),
    dataBase64: text("data_base64").notNull(),
    sizeBytes: integer("size_bytes").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("assets_project_created_idx").on(table.projectId, table.createdAt)]
);

export const modelUsageLogs = pgTable(
  "model_usage_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").default(0).notNull(),
    outputTokens: integer("output_tokens").default(0).notNull(),
    costCents: integer("cost_cents").default(0).notNull(),
    status: text("status").notNull(),
    fallbackFrom: text("fallback_from"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("usage_user_created_idx").on(table.userId, table.createdAt)]
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    details: jsonb("details").$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("audit_user_created_idx").on(table.userId, table.createdAt)]
);

export type User = typeof users.$inferSelect;
export type Project = typeof projects.$inferSelect;
export type ProjectFile = typeof projectFiles.$inferSelect;
export type ProjectInstruction = typeof projectInstructions.$inferSelect;
export type ProjectMessage = typeof projectMessages.$inferSelect;
export type ProjectBuild = typeof projectBuilds.$inferSelect;
export type ProjectCheckpoint = typeof projectCheckpoints.$inferSelect;
export type Conversation = typeof conversations.$inferSelect;
export type ProjectAsset = typeof projectAssets.$inferSelect;
