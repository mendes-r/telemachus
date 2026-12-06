import { watch, type FSWatcher } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { listApiModels, MODEL_LIST_TIMEOUT_MS } from "./api-models.js";
import { readMcpServers, type McpServerResource, type ToolListCache } from "./mcp.js";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { missingEnv, type ModelSpec } from "./providers.js";
import type { Pricing } from "./measurements.js";
import type { TracerProvider } from "@opentelemetry/api";
import { findPosixShell } from "./shell-tool.js";
import { Telemetry } from "./telemetry.js";
import { RunStore } from "./run-store.js";
import { openCheckpointer } from "./checkpoints.js";
import { aggregatePerformance, type Performance } from "./performance.js";
import { WorkspaceGit } from "./workspace-git.js";
import { Runs, type RunEvent, type RunHandle, type RunRecord } from "./runs.js";
import { validateWorkflow, type ValidationResult } from "./validation.js";
import {
  createWorkflow,
  deleteWorkflow,
  listWorkflows,
  parseWorkflow,
  saveWorkflow,
  WORKFLOWS_DIR,
  type WorkflowEntry,
} from "./workflows.js";
import {
  isSubscription,
  PROVIDERS,
  type Provider,
  type SubscriptionProvider,
  type Workflow,
} from "./workflow-schema.js";
import { chatModelHost } from "./chat-model-host.js";
import type { HostAdapter, HostModel } from "./host.js";

export { BEGIN_MESSAGE, LimitReachedError } from "./host.js";
export { claudeCodeHost } from "./claude-code-host.js";
export { createCopilotHost, type CopilotHostOptions } from "./copilot-host.js";
export type { HostAdapter, HostModel, HostSession, HostTool, HostUsage, SessionRequest, ToolResult } from "./host.js";

export type { ModelSpec } from "./providers.js";
export { createTracerProvider, langfuseExporterConfig } from "./telemetry.js";
export { loadWorkspaceEnv, createChatModel } from "./providers.js";
export { EngineError, type EngineErrorCode } from "./runs.js";
export type { Measure, Measurements, ModelPrice, Pricing } from "./measurements.js";
export type { Performance, RunPerformance, StepPerformance } from "./performance.js";
export { questionsOf } from "./runs.js";
export type { OperatorQuestion, QuestionOutcome, RunEvent, RunHandle, RunRecord } from "./runs.js";
export type { WorkflowEntry } from "./workflows.js";
export type { ProblemRule, ValidationResult, WorkflowProblem } from "./validation.js";

import {
  defaultReaders,
  findConflicts,
  type InventoryConflict,
  type InventoryProblem,
  type SkillResource,
} from "./resources.js";

export type { McpServerResource, McpServerStatus, McpToolInfo } from "./mcp.js";
export type { InventoryConflict, InventoryProblem, SkillResource } from "./resources.js";
export type ChatModelFactory = (spec: ModelSpec) => BaseChatModel;

export interface AgentsMdResource {
  /** Path relative to the Workspace root, POSIX separators. */
  path: string;
  content: string;
}

/** Everything Telemachus found in the Workspace; the agentsMd list is the Workspace Context. */
export interface Inventory {
  agentsMd: AgentsMdResource[];
  skills: SkillResource[];
  mcpServers: McpServerResource[];
  conflicts: InventoryConflict[];
  problems: InventoryProblem[];
}

export interface RunWorkflow {
  /** The Workflow the Run used, or null when it can't be read back from the Workspace's history. */
  workflow: Workflow | null;
  /** True when the Workflow file has changed since the Run started: edited, committed over, or deleted. */
  changedSince: boolean;
}

export interface PendingApproval {
  runId: string;
  workflowName: string;
  startedAt: string;
  step: string;
  output: string;
}

/** One Provider Telemachus supports, as the editor's picker shows it. */
export interface ProviderInfo {
  id: Provider;
  /** The picker's text, e.g. `openai · API`. It comes from here so a new Provider needs no UI change. */
  label: string;
  kind: "api" | "subscription";
  /** False when the Provider can't be used yet: no key in the Workspace, not signed in. */
  usable: boolean;
  /** Why it can't be used, naming the fix. */
  problem?: string;
  /** The Provider's models; empty for one with no list (Azure) and when the list can't be had. */
  models: HostModel[];
  /** Why the list of models is empty though the Provider is usable: the call failed or ran out of time. */
  modelsProblem?: string;
}

export interface Engine {
  readonly workspaceDir: string;
  /** Computes a fresh Inventory snapshot. Snapshots are plain values: later changes never touch one already taken. */
  inventory(): Promise<Inventory>;
  /** Calls `listener` with a new Inventory whenever Resource files change on disk. Returns an unsubscribe function. */
  onInventoryChange(listener: (inventory: Inventory) => void): () => void;
  /** Stops watching the Workspace. */
  close(): Promise<void>;
  workflows(): Promise<WorkflowEntry[]>;
  /**
   * Every supported Provider's label, kind, state and models, cached for about 30 seconds unless `fresh` is asked for.
   * Never calls a model.
   */
  providers(options?: { fresh?: boolean }): Promise<ProviderInfo[]>;
  /** Creates a starter Workflow named `name` and returns it. */
  createWorkflow(name: string): Promise<WorkflowEntry>;
  /** Writes a Workflow file. Invalid Workflows are saved too; the returned entry carries their problems. */
  saveWorkflow(workflowId: string, workflow: unknown): Promise<WorkflowEntry>;
  /** Deletes a Workflow file. Throws EngineError if there is no such Workflow. */
  deleteWorkflow(workflowId: string): Promise<void>;
  /** Calls `listener` with the Workflow list whenever Workflow files change on disk, including hand edits. */
  onWorkflowsChange(listener: (workflows: WorkflowEntry[]) => void): () => void;
  /** Checks a Workflow against the rules and the live Inventory. Undefined if there is no such Workflow. */
  validateWorkflow(workflowId: string): Promise<ValidationResult | undefined>;
  /** Validates Inputs and provider keys, then starts a Run in the background. Throws EngineError for fixable problems. */
  startRun(workflowId: string, inputs: Record<string, unknown>, options?: { answering?: boolean }): Promise<RunHandle>;
  getRun(id: string): Promise<RunRecord | undefined>;
  /** The Workflow a Run used, for drawing its graph. Undefined if there is no such Run. */
  runWorkflow(id: string): Promise<RunWorkflow | undefined>;
  /** Run history, newest first. */
  listRuns(): Promise<RunRecord[]>;
  /**
   * Calls `listener` with the Run history whenever a Run starts or resumes, pauses, finishes, is cancelled or is
   * discarded. Not on every event of a running Run: a Run's own events come from `subscribe`. Returns an unsubscribe function.
   */
  onRunsChange(listener: (runs: RunRecord[]) => void): () => void;
  /** Unified diff of a finished Run's branch against where it started. Throws EngineError if running or discarded. */
  runDiff(id: string): Promise<string>;
  /** Removes a finished Run's worktree and branch. Telemachus never merges or pushes. */
  discardRun(id: string): Promise<void>;
  /** Paused Runs waiting for the Operator, with the Step Output to decide on. */
  pendingApprovals(): Promise<PendingApproval[]>;
  /** Approves the Output a paused Run waits on; the Run continues. Throws EngineError if the Run is not waiting for approval. */
  approveRun(id: string): Promise<RunHandle>;
  /** Rejects the Output with a comment; the Run goes back into the Step with the comment as feedback. */
  rejectRun(id: string, comment: string): Promise<RunHandle>;
  /** Answers the Operator Question a running Run's Step is waiting on. Throws EngineError if it is not waiting for one. */
  answerRun(id: string, answer: string): Promise<void>;
  /** Says whether the Operator is answering the Run's Operator Questions; off answers waiting ones at once. Throws EngineError if the Run is not running or paused. */
  setRunAnswering(id: string, answering: boolean): Promise<void>;
  /** Re-runs the Step a subscription limit interrupted. Throws EngineError for any other pause or status. */
  resumeRun(id: string): Promise<RunHandle>;
  /** Run store figures for the Performance screen: per Run and Step, across Workflow Versions, and approval rejection rates. */
  performance(): Promise<Performance>;
  /** Cancels a running or paused Run and stops its MCP servers. Returns the Run as it ended. */
  cancelRun(id: string): Promise<RunRecord>;
  /** Resolves once no Run is in flight and every Run record is saved. */
  idle(): Promise<void>;
  /** Replays a Run's events, then streams new ones. Returns an unsubscribe function. */
  subscribe(id: string, listener: (event: RunEvent) => void): Promise<() => void>;
}

export interface EngineOptions {
  workspaceDir: string;
  chatModelFactory: ChatModelFactory;
  /** Host adapters for the subscription Providers. A Provider without one can't be used. */
  hosts?: Partial<Record<SubscriptionProvider, HostAdapter>>;
  /** Used for the API Providers' model lists. Defaults to the global fetch. */
  fetch?: typeof fetch;
  /** How long an API Provider's model list may take. Defaults to 5 seconds. */
  modelListTimeoutMs?: number;
  /** Environment used to find model provider keys. Defaults to process.env. */
  env?: Record<string, string | undefined>;
  /** USD per million tokens by model name, used to compute cost. Unlisted models cost 0. */
  pricing?: Pricing;
  /** Where GenAI spans go. Omit for no tracing. */
  tracerProvider?: TracerProvider;
  /** Locates a POSIX shell for shell-granting Steps. Defaults to /bin/sh, or Git Bash on Windows. */
  findShell?: () => string | undefined;
}

/** How long a sign-in check or the Provider list is trusted: Workflows are validated on every list, save and start. */
const CACHE_TTL_MS = 30_000;

/** Remembers `make()` per key for `CACHE_TTL_MS`; `fresh` always recomputes. */
function ttlCache<T>() {
  const entries = new Map<string, { at: number; value: T }>();
  return (key: string, fresh: boolean, make: () => T): T => {
    let entry = entries.get(key);
    if (fresh || !entry || Date.now() - entry.at > CACHE_TTL_MS)
      entries.set(key, (entry = { at: Date.now(), value: make() }));
    return entry.value;
  };
}

const SKIPPED_DIRS = new Set([".git", "node_modules", ".telemachus"]);

async function findAgentsMd(root: string, rel = ""): Promise<string[]> {
  const entries = await readdir(join(root, rel), { withFileTypes: true });
  const found: string[] = [];
  for (const entry of entries) {
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) found.push(...(await findAgentsMd(root, childRel)));
    } else if (entry.isFile() && entry.name === "AGENTS.md") {
      found.push(childRel);
    }
  }
  return found;
}

export async function openEngine(options: EngineOptions): Promise<Engine> {
  const { workspaceDir } = options;
  const env = options.env ?? process.env;
  const mcpCache: ToolListCache = new Map();
  const listeners = new Set<(inventory: Inventory) => void>();
  let watcher: FSWatcher | undefined;
  let timer: NodeJS.Timeout | undefined;
  let closed = false;
  let lastPublished: string | undefined;

  const refresh = async () => {
    try {
      const inventory = await computeInventory();
      const serialized = JSON.stringify(inventory);
      if (closed || serialized === lastPublished) return;
      lastPublished = serialized;
      for (const l of [...listeners]) l(inventory);
    } catch {
      // A file vanished mid-scan; the change that caused it schedules another refresh.
    }
  };
  const schedule = (file: string | null) => {
    if (file && file.split(/[\\/]/).some((part) => SKIPPED_DIRS.has(part))) return;
    clearTimeout(timer);
    timer = setTimeout(() => void refresh(), 100);
  };
  const startWatching = () => {
    watcher = watch(workspaceDir, { recursive: true }, (_event, file) => schedule(file?.toString() ?? null));
    watcher.on("error", () => {});
    // Catch edits made before the OS watcher was fully established.
    schedule(null);
  };

  // Workflow files live under .telemachus, which the Inventory watcher skips; this one watches only them.
  const wfListeners = new Set<(workflows: WorkflowEntry[]) => void>();
  let wfWatcher: FSWatcher | undefined;
  let wfTimer: NodeJS.Timeout | undefined;
  let wfLast: string | undefined;
  const wfRefresh = async () => {
    try {
      const list = await workflows();
      const serialized = JSON.stringify(list);
      if (closed || serialized === wfLast) return;
      wfLast = serialized;
      for (const l of [...wfListeners]) l(list);
    } catch {
      // A file vanished mid-read; the change that caused it schedules another refresh.
    }
  };
  const wfSchedule = (file: string | null) => {
    if (file && !file.replaceAll("\\", "/").startsWith(".telemachus/workflows")) return;
    clearTimeout(wfTimer);
    wfTimer = setTimeout(() => void wfRefresh(), 100);
  };
  const startWatchingWorkflows = () => {
    // Watch the Workspace root, not the directory: it may not exist yet.
    wfWatcher = watch(workspaceDir, { recursive: true }, (_e, file) => wfSchedule(file?.toString() ?? null));
    wfWatcher.on("error", () => {});
    // Catch edits made before the OS watcher was fully established; also publishes the current list once.
    wfSchedule(null);
  };

  const readAgentsMd = async (): Promise<AgentsMdResource[]> => {
    const paths = (await findAgentsMd(workspaceDir)).sort();
    return Promise.all(
      paths.map(async (path) => ({ path, content: await readFile(join(workspaceDir, path), "utf8") })),
    );
  };
  const readSkills = async (): Promise<SkillResource[]> => {
    const results = await Promise.all(defaultReaders.map((r) => r.read(workspaceDir)));
    return results
      .flatMap((r) => r.resources)
      .filter((r): r is SkillResource => r.kind === "skill")
      .sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path));
  };

  async function computeInventory(): Promise<Inventory> {
    {
      const agentsMd = await readAgentsMd();
      const mcp = await readMcpServers(workspaceDir, env, { cache: mcpCache });
      const results = await Promise.all(defaultReaders.map((r) => r.read(workspaceDir)));
      const resources = results.flatMap((r) => r.resources);
      const skills = resources
        .filter((r): r is SkillResource => r.kind === "skill")
        .sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path));
      const problems = [...results.flatMap((r) => r.problems), ...mcp.problems].sort((a, b) =>
        a.path.localeCompare(b.path),
      );
      return {
        agentsMd,
        skills,
        mcpServers: mcp.mcpServers,
        conflicts: [...findConflicts(resources), ...mcp.conflicts].sort((a, b) => a.name.localeCompare(b.name)),
        problems,
      };
    }
  }

  const inventory = computeInventory;
  const signIns = ttlCache<Promise<string | undefined>>();
  /** Why a subscription Provider's login can't be used, if its host can say. Asking may start the host's runtime. */
  const signInProblem = async (provider: SubscriptionProvider, fresh = false) => {
    const host = options.hosts?.[provider];
    if (!host?.signInProblem) return undefined;
    return signIns(provider, fresh, () => host.signInProblem!().catch(() => "its sign-in could not be checked"));
  };
  /** The sign-in problems of the subscription Providers a Workflow uses. */
  const signInProblems = async (wf: Workflow) => {
    const used = new Set(wf.steps.flatMap((s) => [s.model.provider, ...s.evals.map((e) => e.model.provider)]));
    const problems: Record<string, string> = {};
    for (const provider of [...used].filter(isSubscription)) {
      const problem = await signInProblem(provider);
      if (problem) problems[provider] = problem;
    }
    return problems;
  };
  const subscriptionInfo = async (id: SubscriptionProvider, fresh: boolean): Promise<ProviderInfo> => {
    const base = { id, label: `${id} · subscription (SDK)`, kind: "subscription" as const };
    const host = options.hosts?.[id];
    if (!host) return { ...base, usable: false, problem: `Provider "${id}" is not available yet`, models: [] };
    const problem = await signInProblem(id, fresh);
    if (problem) return { ...base, usable: false, problem, models: [] };
    // A list that can't be had leaves the name to be typed.
    try {
      return { ...base, usable: true, models: (await host.listModels?.()) ?? [] };
    } catch {
      return { ...base, usable: true, models: [], modelsProblem: `The ${id} model list could not be fetched.` };
    }
  };
  const providerInfo = async (id: Provider, fresh: boolean): Promise<ProviderInfo> => {
    if (isSubscription(id)) return subscriptionInfo(id, fresh);
    const missing = missingEnv(id, env);
    const base = { id, label: `${id} · API`, kind: "api" as const, models: [] };
    if (missing.length)
      return {
        ...base,
        usable: false,
        problem: `Set ${missing.join(", ")} in the environment or the Workspace's .env file${id === "anthropic" ? ", or use claude-code to run on a Claude subscription" : ""}`,
      };
    try {
      const timeout = options.modelListTimeoutMs ?? MODEL_LIST_TIMEOUT_MS;
      return { ...base, usable: true, models: await listApiModels(id, env, options.fetch ?? fetch, timeout) };
    } catch (e) {
      return { ...base, usable: true, models: [], modelsProblem: `${(e as Error).message}.` };
    }
  };
  const providersCache = ttlCache<Promise<ProviderInfo[]>>();
  const providers = (opts: { fresh?: boolean } = {}) => {
    const fresh = opts.fresh ?? false;
    return providersCache("all", fresh, () => Promise.all(PROVIDERS.map((id) => providerInfo(id, fresh))));
  };
  /** Applies the Inventory-aware rules to an entry: the one validation that the list, the editor and Runs all share. */
  const withInventory = async (entry: WorkflowEntry, configOnly = false): Promise<WorkflowEntry> => {
    const wf = entry.workflow;
    if (!wf) return entry;
    const servers = [...new Set(wf.steps.flatMap((s) => s.mcpTools.map((t) => t.server)))];
    const mcpServers = servers.length
      ? (await readMcpServers(workspaceDir, env, { only: servers, cache: mcpCache, configOnly })).mcpServers
      : [];
    const skills = (await readSkills()).map((s) => s.name);
    const issues = validateWorkflow(wf, {
      skills,
      mcpServers,
      hosts: Object.keys(options.hosts ?? {}),
      signInProblems: await signInProblems(wf),
    });
    const { problems: _p, issues: _i, ...rest } = entry;
    return issues.length === 0
      ? { ...rest, valid: true }
      : { ...rest, valid: false, problems: issues.map((i) => i.message), issues };
  };
  const workflows = async () => Promise.all((await listWorkflows(workspaceDir)).map((e) => withInventory(e)));
  const workflowEntry = async (id: string, configOnly = false) => {
    const entry = (await listWorkflows(workspaceDir)).find((w) => w.id === id);
    return entry && withInventory(entry, configOnly);
  };
  const validate = async (id: string): Promise<ValidationResult | undefined> => {
    const entry = await workflowEntry(id);
    if (!entry) return undefined;
    if (!entry.workflow) {
      const problems = (entry.problems ?? []).map((message) => ({ rule: "invalid-file" as const, message }));
      return { valid: false, problems };
    }
    return { valid: entry.valid, problems: entry.issues ?? [] };
  };
  const runListeners = new Set<(runs: RunRecord[]) => void>();
  let publishing = false;
  let republish = false;
  // Changes that arrive while the list is being read are folded into one more publish, so listeners see the latest.
  const publishRuns = async () => {
    if (closed || runListeners.size === 0) return;
    if (publishing) {
      republish = true;
      return;
    }
    publishing = true;
    try {
      do {
        republish = false;
        const list = await runs.list();
        if (closed) return;
        for (const l of [...runListeners]) l(list);
      } while (republish);
    } catch {
      // A Run file vanished mid-read; the change that caused it publishes again.
    } finally {
      publishing = false;
    }
  };
  const git = new WorkspaceGit(workspaceDir);
  const runs = new Runs({
    changed: () => void publishRuns(),
    store: new RunStore(workspaceDir),
    git,
    env,
    hostFor: (spec) => {
      if (!isSubscription(spec.provider)) return chatModelHost(options.chatModelFactory(spec));
      const host = options.hosts?.[spec.provider];
      if (!host) throw new Error(`Provider "${spec.provider}" is not available`);
      return host;
    },
    pricing: options.pricing,
    telemetry: new Telemetry(options.tracerProvider),
    // A Run starts the servers itself and checks their tools then, so validation here does not start them too.
    workflow: (id) => workflowEntry(id, true),
    workspaceDir,
    // Not inventory(): that would start every MCP server, and a Run starts only the ones its Steps use.
    workspaceContext: readAgentsMd,
    skills: readSkills,
    findShell: options.findShell ?? (() => findPosixShell()),
    openCheckpointer: () => openCheckpointer(workspaceDir),
  });
  return {
    workspaceDir,
    inventory,
    workflows,
    providers,
    createWorkflow: async (name) => withInventory(await createWorkflow(workspaceDir, name)),
    saveWorkflow: async (id, doc) => withInventory(await saveWorkflow(workspaceDir, id, doc)),
    deleteWorkflow: (id) => deleteWorkflow(workspaceDir, id),
    onWorkflowsChange(listener) {
      wfListeners.add(listener);
      if (!wfWatcher && !closed) startWatchingWorkflows();
      return () => void wfListeners.delete(listener);
    },
    validateWorkflow: validate,
    startRun: (id, inputs, options) => runs.start(id, inputs, options),
    getRun: (id) => runs.get(id),
    runWorkflow: async (id) => {
      const record = await runs.get(id);
      if (!record) return undefined;
      // A Draft has no commit to read back from, so it was snapshotted at start.
      if (record.draft) return { workflow: record.draftWorkflow ?? null, changedSince: false };
      if (!record.workflowVersion) return { workflow: null, changedSince: false };
      // A Run recorded before its file was kept: look for the file by the Workflow's id.
      const candidates = record.workflowFile
        ? [record.workflowFile]
        : [`${WORKFLOWS_DIR}/${record.workflowId}.yaml`, `${WORKFLOWS_DIR}/${record.workflowId}.yml`];
      for (const file of candidates) {
        const source = await git.fileAt(record.workflowVersion, file);
        if (source === undefined) continue;
        // Deleted, edited or committed over since: the graph still shows what the Run used, and says so.
        const now = await git.workflowVersion(file);
        const changedSince = now.draft || now.version !== record.workflowVersion;
        return { workflow: parseWorkflow(record.workflowId, source).workflow ?? null, changedSince };
      }
      return { workflow: null, changedSince: false };
    },
    listRuns: () => runs.list(),
    onRunsChange(listener) {
      runListeners.add(listener);
      return () => void runListeners.delete(listener);
    },
    runDiff: (id) => runs.diff(id),
    discardRun: (id) => runs.discard(id),
    pendingApprovals: async () =>
      (await runs.list()).flatMap((r) =>
        r.status === "paused" && r.pendingApproval
          ? [{ runId: r.id, workflowName: r.workflowName, startedAt: r.startedAt, ...r.pendingApproval }]
          : [],
      ),
    approveRun: (id) => runs.approve(id),
    resumeRun: (id) => runs.resume(id),
    answerRun: (id, answer) => runs.answer(id, answer),
    setRunAnswering: (id, answering) => runs.setAnswering(id, answering),
    rejectRun: (id, comment) => runs.reject(id, comment),
    performance: async () => aggregatePerformance(await runs.list(), { langfuseBaseUrl: env.LANGFUSE_BASE_URL }),
    cancelRun: (id) => runs.cancel(id),
    idle: () => runs.idle(),
    subscribe: (id, listener) => runs.subscribe(id, listener),
    onInventoryChange(listener) {
      listeners.add(listener);
      if (!watcher && !closed) startWatching();
      return () => void listeners.delete(listener);
    },
    async close() {
      closed = true;
      clearTimeout(timer);
      watcher?.close();
      listeners.clear();
      clearTimeout(wfTimer);
      wfWatcher?.close();
      wfListeners.clear();
      runListeners.clear();
      runs.close();
      await Promise.all(Object.values(options.hosts ?? {}).map((h) => h.close?.()));
    },
  };
}
