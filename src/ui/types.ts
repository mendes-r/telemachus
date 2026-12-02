import type { Workflow } from "../engine/workflow-schema.js";

export interface Inventory {
  agentsMd: { path: string; content: string }[];
  skills: { name: string; description: string; path: string; content: string }[];
  mcpServers: {
    name: string;
    status: "available" | "needs-setup" | "conflict" | "failed";
    locations: { path: string }[];
    tools: { name: string; description: string }[];
    reason?: string;
  }[];
  conflicts: { kind: string; name: string; paths: string[] }[];
  problems: { path: string; message: string }[];
}

export interface RunInputDecl {
  name: string;
  type: "string" | "number" | "boolean";
  description?: string;
  required: boolean;
}
export interface WorkflowEntry {
  id: string;
  valid: boolean;
  workflow?: Workflow;
  problems?: string[];
}
export interface RunEvent {
  type: string;
  step?: string;
  skill?: string;
  how?: string;
  text?: string;
  output?: string;
  status?: string;
  error?: string;
  attempt?: number;
  maxAttempts?: number;
  errors?: string[];
  reason?: string;
  decision?: string;
  comment?: string;
  measure?: Measure;
  result?: { id: string; score?: number; reason?: string; error?: string };
}
export interface Measure {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs: number;
  attempts: number;
}
export interface RunSummary {
  id: string;
  workflowName: string;
  workflowVersion?: string;
  draft?: boolean;
  status: string;
  startedAt: string;
  inputs: Record<string, unknown>;
}
