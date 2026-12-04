import { randomUUID } from "node:crypto";
import { MISSING_SHELL_MESSAGE } from "./shell-tool.js";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { emptyMeasurements, measurementsOf, type Measure, type Measurements, type Pricing } from "./measurements.js";
import { isSpanContextValid } from "@opentelemetry/api";
import { Command } from "@langchain/langgraph";
import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { buildGraph, declaresScripts, findSkills, type ApprovalDecision } from "./interpreter.js";
import { McpUsageError, startMcpHost, type McpHost, type McpUsageErrorCode } from "./mcp-host.js";
import { missingEnv, type Env } from "./providers.js";
import { fail, type Telemetry } from "./telemetry.js";
import type { EvalResult } from "./scoring.js";
import type { ToolOutcome } from "./tool-outcome.js";
import type { SkillDef } from "./interpreter.js";
import type { ReadBack } from "./run-workflow.js";
import type { RunStore } from "./run-store.js";
import { validateWorkflow } from "./validation.js";
import type { RunWorktree, WorkspaceGit } from "./workspace-git.js";
import type { RunInputDecl, Workflow } from "./workflow-schema.js";
import type { WorkflowEntry } from "./workflows.js";

export type RunInputValue = string | number | boolean;
export type RunStatus = "running" | "paused" | "succeeded" | "failed" | "cancelled";

export type RunEvent =
  | { type: "run-started" }
  | { type: "step-started"; step: string }
  | { type: "skill-loaded"; step: string; skill: string; how: "required" | "on-demand" }
  | { type: "skill-refused"; step: string; skill: string }
  | { type: "activity"; step: string; text: string }
  | ({ type: "tool-call"; step: string; tool: string; args: unknown } & ToolOutcome)
  | { type: "step-output"; step: string; output: string }
  | { type: "attempt-failed"; step: string; attempt: number; maxAttempts: number; errors: string[]; output: string }
  | { type: "run-paused"; step: string; reason: string }
  /** `to` is the target of the Guard's Transition; absent on Runs recorded before it was kept. */
  | { type: "approval-requested"; step: string; output: string; to?: string }
  | { type: "approval-decided"; step: string; decision: "approved" | "rejected"; comment?: string; to?: string }
  | {
      type: "step-measured";
      step: string;
      measure: Measure;
      /** OpenTelemetry span of the Step's last attempt. */ spanId?: string;
    }
  | { type: "step-scored"; step: string; result: EvalResult }
  | { type: "run-finished"; status: "succeeded" | "failed" | "cancelled"; error?: string };

/** What a Run keeps of a skill, to describe it later. Its content is read in place, never recorded. */
export interface RecordedSkill {
  description: string;
  /** Names of its Skill Scripts. */
  scripts: string[];
}

export interface RunRecord {
  id: string;
  workflowId: string;
  workflowName: string;
  /** Commit of the Workflow file the Run used. Absent for a Draft Run. */
  workflowVersion?: string;
  /** True when the Workflow file had uncommitted changes at start: a Draft Run has no Workflow Version. */
  draft?: boolean;
  /** The Workflow file the Run used, relative to the Workspace root. Absent on Runs recorded before it was kept. */
  workflowFile?: string;
  /** A Draft Run's Workflow as it was at start, since a Draft has no Workflow Version to read it back from. */
  draftWorkflow?: Workflow;
  inputs: Record<string, RunInputValue>;
  /** The skills its Steps declare, as they were at start. Absent on Runs recorded before they were kept. */
  skills?: Record<string, RecordedSkill>;
  status: RunStatus;
  startedAt: string;
  finishedAt?: string;
  error?: string;
  outputs: Record<string, string>;
  measurements: Measurements;
  /** Eval results per Step id. */
  scores: Record<string, EvalResult[]>;
  events: RunEvent[];
  /** The Step Output a paused Run is waiting for the Operator to approve or reject. */
  pendingApproval?: { step: string; output: string };
  /** OpenTelemetry trace of the Run, when tracing was on. */
  traceId?: string;
  /** OpenTelemetry span id of each Step's last attempt, by Step id. */
  stepSpans?: Record<string, string>;
  /** The Operator's decisions at approval Guards, in order. */
  approvals: { step: string; decision: "approved" | "rejected"; comment?: string; at: string }[];
  /** The Run's own git branch and worktree. */
  branch?: string;
  worktree?: string;
  baseCommit?: string;
  /** True once the Operator discarded the Run's branch and worktree. */
  discarded?: boolean;
}

export interface RunHandle {
  id: string;
  done: Promise<RunRecord>;
}

export type EngineErrorCode =
  | "unknown-workflow"
  | "invalid-workflow"
  | "invalid-inputs"
  | "missing-key"
  | "unknown-run"
  | "run-active"
  | "run-discarded"
  | "missing-shell"
  | "not-awaiting-approval"
  | "cannot-resume"
  | "run-not-active"
  | "comment-required"
  | McpUsageErrorCode;

/** A problem the Operator can fix; raised before a Run starts. */
export class EngineError extends Error {
  constructor(
    readonly code: EngineErrorCode,
    message: string,
    readonly problems: string[] = [],
  ) {
    super(message);
  }
}

export function validateInputs(decls: RunInputDecl[], inputs: Record<string, unknown>): string[] {
  const problems: string[] = [];
  for (const d of decls) {
    const v = inputs[d.name];
    if (v === undefined || v === null || v === "") {
      if (d.required) problems.push(`Input "${d.name}" is required`);
    } else if (typeof v !== d.type || (d.type === "number" && !Number.isFinite(v))) {
      problems.push(`Input "${d.name}" must be a ${d.type}`);
    }
  }
  const declared = new Set(decls.map((d) => d.name));
  for (const k of Object.keys(inputs))
    if (!declared.has(k)) problems.push(`Input "${k}" is not declared by the Workflow`);
  return problems;
}

/** Each skill the Workflow's Steps declare. Where a name has several copies, the first counts, as in the Run. */
function recordedSkills(workflow: Workflow, skills: SkillDef[]): Record<string, RecordedSkill> {
  const names = new Set(workflow.steps.flatMap((s) => [...s.skills.required, ...s.skills.available]));
  return Object.fromEntries(
    findSkills(skills, [...names]).map((s) => [
      s.name,
      { description: s.description, scripts: s.scripts.map((script) => script.name) },
    ]),
  );
}

type Listener = (event: RunEvent) => void;

interface LiveRun {
  record: RunRecord;
  listeners: Set<Listener>;
  abort: AbortController;
  /** Announces the figures of the Attempt now running. */
  unmeasured: Set<() => void>;
  done?: Promise<RunRecord>;
}

type Checkpointer = BaseCheckpointSaver & { deleteThread(threadId: string): Promise<void>; close?(): void };

export class Runs {
  private live = new Map<string, LiveRun>();
  /** Runs whose approval or rejection is being applied, so a second decision is refused. */
  private deciding = new Set<string>();
  private saver?: Checkpointer;

  constructor(
    private deps: {
      store: RunStore;
      git: WorkspaceGit;
      env: Env;
      workspaceDir: string;
      chatModelFactory: (spec: { provider: string; model: string }) => BaseChatModel;
      pricing?: Pricing;
      telemetry: Telemetry;
      workflow(id: string): Promise<WorkflowEntry | undefined>;
      /** The Workflow a Run started with, which is what it resumes with. */
      runWorkflow(record: RunRecord): Promise<ReadBack>;
      workspaceContext(): Promise<{ path: string; content: string }[]>;
      skills(): Promise<SkillDef[]>;
      /** Locates a POSIX shell; undefined when there is none. */
      findShell(): string | undefined;
      /** Opens the durable graph checkpointer; called once, on first use. */
      openCheckpointer(): Checkpointer;
      /** Called after the Run list has changed: a Run started or resumed, paused, finished, was cancelled or discarded. */
      changed?(): void;
    },
  ) {}

  async start(workflowId: string, inputs: Record<string, unknown>): Promise<RunHandle> {
    const entry = await this.deps.workflow(workflowId);
    if (!entry) throw new EngineError("unknown-workflow", `No Workflow "${workflowId}" in this Workspace`);
    if (!entry.valid || !entry.workflow)
      throw new EngineError("invalid-workflow", `Workflow "${workflowId}" is not valid`, entry.problems);
    const workflow = entry.workflow;

    const problems = validateInputs(workflow.inputs, inputs);
    if (problems.length > 0) throw new EngineError("invalid-inputs", problems.join("; "), problems);

    const { shellPath, skills } = await this.preflight(workflowId, workflow);
    const host = await this.startHost(workflow);
    return this.drive(
      {
        id: randomUUID(),
        workflowId,
        workflowName: workflow.name,
        ...(await this.versionFields(entry.file, workflow)),
        ...(entry.file ? { workflowFile: entry.file } : {}),
        inputs: inputs as Record<string, RunInputValue>,
        skills: recordedSkills(workflow, skills),
        status: "running",
        startedAt: new Date().toISOString(),
        outputs: {},
        measurements: emptyMeasurements(),
        scores: {},
        events: [],
        approvals: [],
      },
      workflow,
      host,
      shellPath,
    );
  }

  /** Where the Run's Workflow can be read back from: its Workflow Version, or a snapshot when it is a Draft. */
  private async versionFields(file: string | undefined, workflow: Workflow) {
    const version = file ? await this.deps.git.workflowVersion(file) : { draft: true as const };
    return version.draft
      ? { draft: true, draftWorkflow: workflow }
      : { draft: false, workflowVersion: version.version };
  }

  /**
   * Checks everything a Run needs from the Workspace before it starts or resumes. Returns the skills it checked, and
   * the shell path if any Step needs one.
   */
  private async preflight(workflowId: string, workflow: Workflow) {
    for (const step of workflow.steps) {
      const providers = new Set([step.model.provider, ...step.evals.map((e) => e.model.provider)]);
      const missing = [...providers].flatMap((p) => missingEnv(p, this.deps.env));
      if (missing.length > 0)
        throw new EngineError(
          "missing-key",
          `Step "${step.id}" uses ${step.model.provider}, but ${missing.join(", ")} is not set. Add it to your environment or the Workspace .env file.`,
          missing,
        );
    }

    const skills = await this.deps.skills();
    const needsShell = workflow.steps.some((s) => s.shell || declaresScripts(skills, s));
    const shellPath = needsShell ? this.deps.findShell() : undefined;
    if (needsShell && !shellPath) throw new EngineError("missing-shell", MISSING_SHELL_MESSAGE);
    return { shellPath, skills };
  }

  private async startHost(workflow: Workflow): Promise<McpHost> {
    try {
      return await startMcpHost(this.deps.workspaceDir, this.deps.env, workflow.steps);
    } catch (e) {
      if (e instanceof McpUsageError) throw new EngineError(e.code, e.message, e.problems);
      throw e;
    }
  }

  private checkpointer(): Checkpointer {
    return (this.saver ??= this.deps.openCheckpointer());
  }

  /**
   * Runs the Run's graph from its start, or, when `decision` is given, resumes it from the approval it paused at.
   * The MCP host is stopped whenever the Run stops, whether it finished, paused or was cancelled.
   */
  private drive(
    record: RunRecord,
    workflow: Workflow,
    host: McpHost,
    shellPath: string | undefined,
    decision?: ApprovalDecision & { step: string; to?: string },
  ): RunHandle {
    const listeners = new Set<Listener>();
    const abort = new AbortController();
    const unmeasured = new Set<() => void>();
    const entry: LiveRun = { record, listeners, abort, unmeasured };
    this.live.set(record.id, entry);
    this.deps.changed?.();
    const emit: Listener = (event) => {
      if (abort.signal.aborted) return; // a cancelled Run's lingering work says nothing more
      record.events.push(event);
      if (event.type === "step-output") record.outputs[event.step] = event.output;
      if (event.type === "step-measured") {
        record.measurements = measurementsOf(record.events);
        if (event.spanId) (record.stepSpans ??= {})[event.step] = event.spanId;
      }
      if (event.type === "step-scored") (record.scores[event.step] ??= []).push(event.result);
      if (event.type === "approval-decided")
        record.approvals.push({
          step: event.step,
          decision: event.decision,
          ...(event.comment !== undefined ? { comment: event.comment } : {}),
          at: new Date().toISOString(),
        });
      for (const l of listeners) l(event);
    };

    entry.done = (async () => {
      const runSpan = this.deps.telemetry.runSpan({
        id: record.id,
        workflowName: workflow.name,
        workflowId: record.workflowId,
      });
      const traced = runSpan.spanContext();
      if (isSpanContextValid(traced)) record.traceId = traced.traceId;
      let wt: RunWorktree | undefined =
        record.branch && record.worktree && record.baseCommit
          ? { branch: record.branch, worktree: record.worktree, baseCommit: record.baseCommit }
          : undefined;
      try {
        if (decision) {
          emit({
            type: "approval-decided",
            step: decision.step,
            ...(decision.to ? { to: decision.to } : {}),
            decision: decision.approved ? "approved" : "rejected",
            ...(decision.comment !== undefined ? { comment: decision.comment } : {}),
          });
        } else emit({ type: "run-started" });
        if (!wt) {
          wt = await this.deps.git.createWorktree(record.id);
          Object.assign(record, wt);
        }
        await this.deps.store.save(record);
        const graph = buildGraph(workflow, {
          chatModelFactory: this.deps.chatModelFactory,
          workspaceContext: await this.deps.workspaceContext(),
          skills: await this.deps.skills(),
          runInputs: record.inputs,
          toolsFor: (step) => host.toolsFor(step),
          pricing: this.deps.pricing ?? {},
          telemetry: this.deps.telemetry,
          runSpan,
          runId: record.id,
          workspaceDir: this.deps.workspaceDir,
          worktreeDir: this.deps.git.absolute(wt.worktree),
          shellPath,
          checkpointer: this.checkpointer(),
          emit,
          unmeasured,
        });
        const cancelled = new Promise<never>((_, reject) =>
          abort.signal.addEventListener("abort", () => reject(new Error("Run cancelled by the Operator")), {
            once: true,
          }),
        );
        cancelled.catch(() => {});
        const invoking = graph.invoke(
          decision ? new Command({ resume: { approved: decision.approved, comment: decision.comment } }) : {},
          { configurable: { thread_id: record.id }, signal: abort.signal },
        );
        invoking.catch(() => {});
        const result = (await Promise.race([invoking, cancelled])) as {
          __interrupt__?: {
            value: { kind?: "approval"; step: string; to?: string; reason?: string; output?: string };
          }[];
        };
        const paused = result.__interrupt__?.[0]?.value;
        if (paused?.kind === "approval") {
          record.status = "paused";
          record.pendingApproval = { step: paused.step, output: paused.output ?? "" };
          emit({ type: "approval-requested", step: paused.step, to: paused.to, output: paused.output ?? "" });
          emit({
            type: "run-paused",
            step: paused.step,
            reason: `Waiting for the Operator to approve Step "${paused.step}"`,
          });
        } else if (paused) {
          record.status = "paused";
          record.error = paused.reason;
          emit({ type: "run-paused", step: paused.step, reason: paused.reason ?? "" });
        } else record.status = "succeeded";
      } catch (e) {
        if (abort.signal.aborted) record.status = "cancelled";
        else {
          record.status = "failed";
          record.error = e instanceof Error ? e.message : String(e);
          fail(runSpan, e);
        }
      } finally {
        await host.stop();
      }
      runSpan.end();
      // The branch carries the Run's work, so the Operator can diff it.
      if (wt) await this.deps.git.commitChanges(wt, `Run ${record.id}`).catch(() => {});
      if (record.status === "paused" && abort.signal.aborted) {
        // Cancelled in the instant between pausing and being saved.
        record.status = "cancelled";
        delete record.pendingApproval;
      }
      if (record.status === "paused") {
        // Not finished: the pause is already announced by "run-paused"; the checkpoint keeps the Run's state.
        await this.deps.store.save(record);
        this.live.delete(record.id);
        this.deps.changed?.();
        return record;
      }
      record.finishedAt = new Date().toISOString();
      // Persist before announcing the end, so a client that sees "run-finished" can rely on the stored Run.
      const finished: RunEvent = {
        type: "run-finished",
        status: record.status as "succeeded" | "failed" | "cancelled",
        ...(record.error ? { error: record.error } : {}),
      };
      record.events.push(finished);
      await this.deps.store.save(record);
      await this.checkpointer().deleteThread(record.id);
      this.live.delete(record.id);
      this.deps.changed?.();
      for (const l of listeners) l(finished);
      return record;
    })();
    return { id: record.id, done: entry.done };
  }

  /** Approves the Output a paused Run is waiting on; the Run continues along the Transition. */
  approve(id: string): Promise<RunHandle> {
    return this.decide(id, { approved: true });
  }

  /** Rejects the Output with a comment; the Run goes back into the Step with the comment as feedback. */
  reject(id: string, comment: string): Promise<RunHandle> {
    const trimmed = comment.trim();
    if (!trimmed) return Promise.reject(new EngineError("comment-required", "A rejection needs a comment"));
    return this.decide(id, { approved: false, comment: trimmed });
  }

  private async decide(id: string, decision: ApprovalDecision): Promise<RunHandle> {
    const notWaiting = () => new EngineError("not-awaiting-approval", `Run "${id}" is not waiting for approval`);
    if (this.deciding.has(id)) throw notWaiting();
    this.deciding.add(id);
    try {
      await this.settled(id);
      const record = await this.get(id);
      if (!record) throw new EngineError("unknown-run", `No Run "${id}"`);
      if (record.status !== "paused" || !record.pendingApproval) throw notWaiting();
      const workflow = await this.resumable(record);
      const { shellPath } = await this.preflight(record.workflowId, workflow);
      const host = await this.startHost(workflow);
      const { step } = record.pendingApproval;
      const asked = record.events.findLast((e) => e.type === "approval-requested");
      record.status = "running";
      delete record.pendingApproval;
      delete record.error;
      return this.drive(record, workflow, host, shellPath, { ...decision, step, to: asked?.to });
    } finally {
      this.deciding.delete(id);
    }
  }

  /**
   * The Workflow a paused Run resumes with, or a refusal that leaves it paused. Skills are read in place, so one the
   * Workflow uses may be gone by now; the Step would silently run without it.
   */
  private async resumable(record: RunRecord): Promise<Workflow> {
    const refuse = (reasons: string[]) =>
      new EngineError("cannot-resume", `This Run can't be resumed: ${reasons.join("; ")}`, reasons);
    const read = await this.deps.runWorkflow(record);
    if (!read.workflow) throw refuse([read.reason]);
    const skills = (await this.deps.skills()).map((s) => s.name);
    const gone = validateWorkflow(read.workflow, { skills, mcpServers: [] }).filter((p) => p.rule === "unknown-skill");
    if (gone.length > 0) throw refuse(gone.map((p) => p.message));
    return read.workflow;
  }

  /**
   * A Run reads as paused before its record is saved. Waits that out, so a decision can't be overtaken by the end of
   * the drive that paused the Run.
   */
  private async settled(id: string): Promise<void> {
    const live = this.live.get(id);
    if (live?.record.status === "paused") await live.done;
  }

  /** Cancels a running or paused Run. A running Run's MCP servers are stopped; a paused Run's checkpoint is dropped. */
  async cancel(id: string): Promise<RunRecord> {
    const live = this.live.get(id);
    if (live?.done) {
      // Before the abort, after which the Run records nothing more.
      for (const measure of [...live.unmeasured]) measure();
      live.abort.abort();
      const stopped = await live.done;
      // It may have been pausing already, too late to be interrupted: then it is cancelled as a paused Run is.
      if (stopped.status !== "paused") return stopped;
    }
    const record = await this.deps.store.get(id);
    if (!record) throw new EngineError("unknown-run", `No Run "${id}"`);
    if (record.status !== "paused") throw new EngineError("run-not-active", `Run "${id}" is not running or paused`);
    record.status = "cancelled";
    delete record.pendingApproval;
    record.finishedAt = new Date().toISOString();
    record.events.push({ type: "run-finished", status: "cancelled" });
    await this.deps.store.save(record);
    await this.checkpointer().deleteThread(id);
    this.deps.changed?.();
    return record;
  }

  /** Resolves once no Run is in flight: every running Run has finished or paused, and its record is saved. */
  async idle(): Promise<void> {
    while (this.live.size > 0) await Promise.allSettled([...this.live.values()].map((l) => l.done));
  }

  /** Releases the checkpoint database. Paused Runs stay paused on disk. */
  close(): void {
    this.saver?.close?.();
    this.saver = undefined;
  }

  async get(id: string): Promise<RunRecord | undefined> {
    return this.live.get(id)?.record ?? this.deps.store.get(id);
  }

  private async finishedRunWithBranch(id: string): Promise<RunRecord & RunWorktree> {
    const record = await this.get(id);
    if (!record) throw new EngineError("unknown-run", `No Run "${id}"`);
    if (record.status === "running") throw new EngineError("run-active", `Run "${id}" is still running`);
    if (record.discarded) throw new EngineError("run-discarded", `Run "${id}" was discarded`);
    if (!record.branch || !record.worktree || !record.baseCommit)
      throw new EngineError("run-discarded", `Run "${id}" has no branch`);
    return record as RunRecord & RunWorktree;
  }

  /** The unified diff of a finished Run's branch against the commit it started from. */
  async diff(id: string): Promise<string> {
    return this.deps.git.diff(await this.finishedRunWithBranch(id));
  }

  /** Removes a finished Run's worktree and branch. Nothing is merged. */
  async discard(id: string): Promise<void> {
    const record = await this.finishedRunWithBranch(id);
    await this.deps.git.discard(record);
    record.discarded = true;
    await this.deps.store.save(record);
    this.deps.changed?.();
  }

  async list(): Promise<RunRecord[]> {
    // Taken on both sides of the read: a Run that stops during it leaves `live` while its file may have been read as it
    // was before, and one that starts during it isn't in the first.
    const before = [...this.live.values()];
    const stored = await this.deps.store.list();
    const liveRecords = [...new Map([...before, ...this.live.values()].map((l) => [l.record.id, l.record])).values()];
    const ids = new Set(liveRecords.map((r) => r.id));
    return [...liveRecords, ...stored.filter((r) => !ids.has(r.id))].sort((a, b) =>
      b.startedAt.localeCompare(a.startedAt),
    );
  }

  /** Replays the Run's events so far, then delivers new ones. Returns an unsubscribe function. */
  async subscribe(id: string, listener: Listener): Promise<() => void> {
    const live = this.live.get(id);
    if (live) {
      const replayed = [...live.record.events];
      for (const e of replayed) listener(e);
      // Already announced in the replay. A Run whose status has changed is not over until run-finished is announced:
      // that waits on stopping MCP servers and committing the Run's branch, so a listener must still be added.
      if (live.record.status === "paused" || replayed.some((e) => e.type === "run-finished")) return () => {};
      live.listeners.add(listener);
      return () => live.listeners.delete(listener);
    }
    const record = await this.deps.store.get(id);
    for (const e of record?.events ?? []) listener(e);
    return () => {};
  }
}
