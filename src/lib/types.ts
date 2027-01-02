export type OperatingMode = "plan" | "build" | "chat";
export type ModelPreference = "auto" | "local" | "openai" | "anthropic" | "gemini" | "deepseek";
export type SupportedStack = "react" | "html" | "next" | "node";

export type SpecObject = {
  summary: string;
  category: string;
  stack: SupportedStack;
  targetAudience: string;
  coreFeatures: string[];
  designDirection: string;
  dataModel: string[];
  integrations: string[];
  guardrails: string[];
  sources: string[];
};

export type PlanStep = {
  phase: string;
  title: string;
  details: string;
  files: string[];
};

export type AgentEvent = {
  type: "status" | "model" | "tool" | "diff" | "build" | "fallback" | "error" | "final" | "plan" | "delta" | "founder_profile";
  message: string;
  data?: Record<string, unknown>;
};

export type Diagnostic = {
  file?: string;
  line?: number;
  message: string;
  severity: "error" | "warning";
};

export type BuildResult = {
  status: "success" | "failed";
  output: string;
  diagnostics: Diagnostic[];
  durationMs: number;
  previewVersion: number;
  previewHtml?: string;
  previewStored?: boolean;
};
