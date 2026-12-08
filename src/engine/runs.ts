import { randomUUID } from "node:crypto";
import { MISSING_SHELL_MESSAGE } from "./shell-tool.js";
import { emptyMeasurements, recordStep, type Measure, type Measurements } from "./measurements.js";
import { isSpanContextValid } from "@opentelemetry/api";
import { Command } from "@langchain/langgraph";
import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { buildGraph, type ApprovalDecision } from "./interpreter.js";
import { OperatorQuestions } from "./operator-questions.js";
import { McpUsageError, startMcpHost, type McpHost, type McpUsageErrorCode } from "./mcp-host.js";
import type { ProviderCatalog } from "./provider-catalog.js";
import type { Env } from "./providers.js";
import { fail, type Telemetry } from "./telemetry.js";
import type { EvalResult } from "./scoring.js";
import type { SkillDef } from "./interpreter.js";
import type { RunStore } from "./run-store.js";
import { KeptSessions } from "./kept-sessions.js";
import type { RunWorktree, WorkspaceGit } from "./workspace-git.js";
import type { SkillResource } from "./resources.js";
import { ANSWERING_BY_DEFAULT, type RunInputDecl, type Workflow } from "./workflow-schema.js";
import type { WorkflowEntry } from "./workflows.js";

export type RunInputValue = string | number | boolean;
export type RunStatus = "running" | "paused" | "succeeded" | "failed" | "cancelled";

export type RunEvent =
  | { type: "run-started" }
  /** `continues` names the Step whose Context Bound context this Step carries on from; absent when it starts fresh. */
  | { type: "step-started"; step: string; continues?: string }
  /** A Turn of the Step's current attempt has started; `turn` counts from 1. */
  | { type: "turn"; step: string; turn: number }
  /** The Provider compacted the Step's context because it outgrew the model: the model may have lost detail. */
  | { type: "compacted"; step: string; tokensBefore?: number; tokensAfter?: number }
  | { type: "skill-loaded"; step: string; skill: string; how: "required" | "on-demand" }
  | { type: "skill-refused"; step: string; skill: string }
  | { type: "activity"; step: string; text: string }
  /** The model's reasoning as it streams, for those watching: never saved. An empty `text` says it is over. */
  | { type: "reasoning"; step: string; text: string }
  | {
      type: "tool-call";
      step: string;
      tool: string;
      args: unknown;
      result: string;
      refused?: boolean;
      failed?: boolean;
    }
  | { type: "step-output"; step: string; output: string }
  | { type: "attempt-failed"; step: string; attempt: number; maxAttempts: number; errors: string[]; output: string }
  /** `limit` marks a pause for a subscription limit, the only pause that can be resumed. */
  | { type: "run-paused"; step: string; reason: string; limit?: boolean; resetsAt?: string }
  /** The Operator resumed a limit pause; the Step runs again from its start. */
  | { type: "run-resumed"; step: string }
  | { type: "approval-requested"; step: string; output: string }
  | { type: "approval-decided"; step: string; decision: "approved" | "rejected"; comment?: string }
  /** The Operator switched answering on or off, or started the Run with it off. */
  | { type: "answering-changed"; answering: boolean }
  /** A Step put a question to the Operator and is waiting for the answer. */
  | {
      type: "question-asked";
      step: string;
      attempt: number;
      question: string;
      askedAt: string;
      /** Absent in Run records saved before questions had ids. */
      questionId?: string;
    }
  /** The question is closed: answered, left unanswered because the Operator is not answering, refused, or cancelled with the Run. */
  | {
      type: "question-answered";
      step: string;
      attempt: number;
      question: string;
      answer?: string;
      outcome: QuestionOutcome;
      askedAt: string;
      waitedMs: number;
      /** The `questionId` of the `question-asked` it closes. Absent in Run records saved before questions had ids. */
      questionId?: string;
    }
  | {
      type: "step-measured";
      step: string;
      measure: Measure;
      /** OpenTelemetry span of the Step's last attempt. */ spanId?: string;
      /** The Step was interrupted by a subscription limit; a later measurement of it includes this one. */
      partial?: boolean;
    }
  | { type: "step-scored"; step: string; result: EvalResult }
  | { type: "run-finished"; status: "succeeded" | "failed" | "cancelled"; error?: string };

export type QuestionOutcome = "answered" | "no-operator" | "cancelled" | "refused";

/** One Operator Question as the Run record keeps it. */
export interface OperatorQuestion {
  step: string;
  attempt: number;
  question: string;
  answer?: string;
  outcome: QuestionOutcome;
  askedAt: string;
  /** How long the Step waited, in milliseconds. */
  waitedMs: number;
  questionId?: string;
}

/** The Operator Questions the events close, in order: what the Run record's `questions` holds. */
export function questionsOf(events: RunEvent[]): OperatorQuestion[] {
  return events.flatMap((e) => {
    if (e.type !== "question-answered") return [];
    const { type: _type, ...question } = e;
    return [question];
  });
}

export interface RunRecord {
  id: string;
  workflowId: string;
  workflowName: string;
  /** Commit of the Workflow file the Run used. Absent for a Draft Run. */
  workflowVersion?: string;
  /** True when the Workflow file, or a skill a Step declares, had uncommitted changes at start: a Draft Run has no Workflow Version. */
  draft?: boolean;
  /** Which of the two made the Run a Draft, for the Draft badge's tooltip. Absent when `draft` is not true. */
  draftReason?: "workflow" | "skill";
  /** The declared skill whose SKILL.md was uncommitted or untracked, when `draftReason` is "skill". */
  draftSkill?: string;
  /** The Workflow file the Run used, relative to the Workspace root. Absent on Runs recorded before it was kept. */
  workflowFile?: string;
  /** A Draft Run's Workflow as it was at start, since a Draft has no Workflow Version to read it back from. */
  draftWorkflow?: Workflow;
  inputs: Record<string, RunInputValue>;
  status: RunStatus;
  /** The Telemachus process that last drove the Run. Absent in records saved before it was kept. */
  pid?: number;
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
  /** The subscription limit a paused Run is waiting out before the Operator resumes it. */
  pendingResume?: { step: string; reason: string; resetsAt?: string };
  /** OpenTelemetry trace of the Run, when tracing was on. */
  traceId?: string;
  /** OpenTelemetry span id of each Step's last attempt, by Step id. */
  stepSpans?: Record<string, string>;
  /** The Operator's decisions at approval Guards, in order. */
  approvals: { step: string; decision: "approved" | "rejected"; comment?: string; at: string }[];
  /** False while the Operator is not answering Operator Questions. Absent means answering (`ANSWERING_BY_DEFAULT`). */
  answering?: boolean;
  /** Every Operator Question the Run's Steps asked, closed ones only, in order. */
  questions: OperatorQuestion[];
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
  | "not-awaiting-answer"
  | "answer-required"
  | "answering-required"
  | "not-resumable"
  | "run-not-active"
  | "comment-required"
  | "invalid-question"
  | "provider-unusable"
  | "limit-reached"
  | "model-failed"
  | "unknown-skill"
  | "skill-not-editable"
  | "invalid-skill-name"
  | "invalid-skill-location"
  | "skill-exists"
  | McpUsageErrorCode;

/** A problem the person asking can fix: raised before a Run starts, or when the Guide can't answer. */
export class EngineError extends Error {
  constructor(
    readonly code: EngineErrorCode,
    message: string,
    readonly problems: string[] = [],
  ) {
    super(message);
  }
}

/** Whether another process, still alive, is the one named. Signal 0 only asks; EPERM means it exists. */
function drivenElsewhere(pid: number | undefined): boolean {
  if (pid === undefined || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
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

/** A Run that is no longer paused waits for nothing. */
function clearPause(record: RunRecord): void {
  delete record.pendingApproval;
  delete record.pendingResume;
}

type Listener = (event: RunEvent) => void;

/** Whether the Operator is answering a Run's Operator Questions. A record that says nothing is answering. */
export function answeringOf(record: { answering?: boolean }): boolean {
  return record.answering ?? ANSWERING_BY_DEFAULT;
}

/** A question a Step is waiting on. Answered in the order asked. */
interface LiveRun {
  record: RunRecord;
  questions: OperatorQuestions;
  listeners: Set<Listener>;
  abort: AbortController;
  /** Records an event on the Run and tells its listeners. */
  emit: Listener;
  done?: Promise<RunRecord>;
}

type Checkpointer = BaseCheckpointSaver & { deleteThread(threadId: string): Promise<void>; close?(): void };

export class Runs {
  private live = new Map<string, LiveRun>();
  /** Runs whose approval, rejection or resume is being applied, so a second one is refused. */
  private deciding = new Set<string>();
  private saver?: Checkpointer;

  constructor(
    private deps: {
      store: RunStore;
      git: WorkspaceGit;
      env: Env;
      workspaceDir: string;
      catalog: ProviderCatalog;
      telemetry: Telemetry;
      workflow(id: string): Promise<WorkflowEntry | undefined>;
      workspaceContext(): Promise<{ path: string; content: string }[]>;
      skills(): Promise<SkillDef[]>;
      /** Every skill in the Inventory, with its path, used to find a Step's declared skills on disk for Draft detection. */
      skillResources(): Promise<SkillResource[]>;
      /** Locates a POSIX shell; undefined when there is none. */
      findShell(): string | undefined;
      /** Opens the durable graph checkpointer; called once, on first use. */
      openCheckpointer(): Checkpointer;
      /** Called after the Run list has changed: a Run started or resumed, paused, finished, was cancelled or discarded. */
      changed?(): void;
    },
  ) {}

  async start(
    workflowId: string,
    inputs: Record<string, unknown>,
    options: { answering?: boolean } = {},
  ): Promise<RunHandle> {
    const entry = await this.deps.workflow(workflowId);
    if (!entry) throw new EngineError("unknown-workflow", `No Workflow "${workflowId}" in this Workspace`);
    if (!entry.valid || !entry.workflow) {
      // A missing key is reported as such, ahead of the general "not valid" it also causes.
      if (entry.workflow) this.checkKeys(entry.workflow);
      throw new EngineError("invalid-workflow", `Workflow "${workflowId}" is not valid`, entry.problems);
    }
    const workflow = entry.workflow;

    const problems = validateInputs(workflow.inputs, inputs);
    if (problems.length > 0) throw new EngineError("invalid-inputs", problems.join("; "), problems);

    const shellPath = await this.preflight(workflowId, workflow);
    const host = await this.startHost(workflow);
    return this.drive(
      {
        id: randomUUID(),
        workflowId,
        workflowName: workflow.name,
        ...(await this.versionFields(entry.file, workflow)),
        ...(entry.file ? { workflowFile: entry.file } : {}),
        inputs: inputs as Record<string, RunInputValue>,
        status: "running",
        startedAt: new Date().toISOString(),
        outputs: {},
        measurements: emptyMeasurements(),
        scores: {},
        events: [],
        approvals: [],
        questions: [],
        ...(options.answering === false ? { answering: false } : {}),
      },
      workflow,
      host,
      shellPath,
    );
  }

  /** Where the Run's Workflow can be read back from: its Workflow Version, or a snapshot when it is a Draft. */
  private async versionFields(file: string | undefined, workflow: Workflow) {
    const version = file ? await this.deps.git.fileVersion(file) : { draft: true as const };
    if (version.draft) return { draft: true as const, draftWorkflow: workflow, draftReason: "workflow" as const };
    const draftSkill = await this.firstUncommittedDeclaredSkill(workflow);
    if (draftSkill !== undefined)
      return { draft: true as const, draftWorkflow: workflow, draftReason: "skill" as const, draftSkill };
    return { draft: false as const, workflowVersion: version.version };
  }

  /**
   * The name of the first declared skill (Required or Available, of any Step) whose SKILL.md is uncommitted or
   * untracked, since a Run reads skills from the working copy, not from a commit. Skills a Step doesn't declare,
   * and other files in a skill's folder, don't count. Undefined when every declared skill is committed.
   */
  private async firstUncommittedDeclaredSkill(workflow: Workflow): Promise<string | undefined> {
    const names = [...new Set(workflow.steps.flatMap((s) => [...s.skills.required, ...s.skills.available]))];
    if (names.length === 0) return undefined;
    const resources = await this.deps.skillResources();
    for (const name of names) {
      const resource = resources.find((r) => r.name === name);
      // Not in the Inventory: validation reports this, Draft detection has nothing to check.
      if (!resource) continue;
      const status = await this.deps.git.fileVersion(resource.path);
      if (status.draft) return name;
    }
    return undefined;
  }

  /**
   * Throws `missing-key` naming the Step, or the Eval and its own Provider, that lacks an API key. A Subscription
   * Provider that is signed out is reported by validation, not here.
   */
  private checkKeys(workflow: Workflow): void {
    for (const step of workflow.steps) {
      const users = [
        { who: `Step "${step.id}"`, provider: step.model.provider },
        ...step.evals.map((e) => ({ who: `Eval "${e.id}" of Step "${step.id}"`, provider: e.model.provider })),
      ];
      for (const { who, provider } of users) {
        // Keys only: asking a Subscription Provider's host may start it, and validation has already done that.
        const missing = this.deps.catalog.missingKeys(provider);
        if (missing.length)
          throw new EngineError(
            "missing-key",
            `${who} uses ${provider}, but ${missing.join(", ")} is not set. Add it to your environment or the Workspace .env file.`,
            missing,
          );
      }
    }
  }

  /** Checks everything a Run needs from the Workspace before it starts or resumes. Returns the shell path, if any Step needs one. */
  private async preflight(workflowId: string, workflow: Workflow): Promise<string | undefined> {
    this.checkKeys(workflow);

    const needsShell = workflow.steps.some((s) => s.shell);
    const shellPath = needsShell ? this.deps.findShell() : undefined;
    if (needsShell && !shellPath) throw new EngineError("missing-shell", MISSING_SHELL_MESSAGE);
    return shellPath;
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
   * Runs the Run's graph from its start, or, when `resume` is given, from the pause it is in.
   * The MCP host is stopped whenever the Run stops, whether it finished, paused or was cancelled.
   */
  private drive(
    record: RunRecord,
    workflow: Workflow,
    host: McpHost,
    shellPath: string | undefined,
    /** The event announcing what the Operator did, and the value the paused graph resumes with. */
    resume?: { event: RunEvent; value: unknown },
  ): RunHandle {
    const listeners = new Set<Listener>();
    const abort = new AbortController();
    const questions = new OperatorQuestions({
      emit: (event) => emit(event),
      answering: answeringOf(record),
      signal: abort.signal,
    });
    const entry: LiveRun = { record, questions, listeners, abort, emit: (event) => emit(event) };
    record.pid = process.pid;
    this.live.set(record.id, entry);
    this.deps.changed?.();
    const emit: Listener = (event) => {
      if (abort.signal.aborted) return; // a cancelled Run's lingering work says nothing more
      if (event.type !== "reasoning") record.events.push(event);
      if (event.type === "step-output") record.outputs[event.step] = event.output;
      if (event.type === "step-measured") {
        recordStep(record.measurements, event.step, event.measure);
        if (event.spanId) (record.stepSpans ??= {})[event.step] = event.spanId;
      }
      if (event.type === "step-scored") (record.scores[event.step] ??= []).push(event.result);
      if (event.type === "question-answered") record.questions.push(questionsOf([event])[0]);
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
      // Sessions the hosts keep for Context Bounds live only as long as this drive of the Run.
      const kept = new KeptSessions();
      try {
        emit(resume?.event ?? { type: "run-started" });
        if (!resume && !answeringOf(record)) emit({ type: "answering-changed", answering: false });
        if (!wt) {
          wt = await this.deps.git.createWorktree(record.id);
          Object.assign(record, wt);
        }
        await this.deps.store.save(record);
        const graph = buildGraph(workflow, {
          hostFor: (spec) => this.deps.catalog.adapterFor(spec),
          workspaceContext: await this.deps.workspaceContext(),
          skills: await this.deps.skills(),
          skillsNow: () => this.deps.skills(),
          runInputs: record.inputs,
          toolsFor: (step) => host.toolsFor(step),
          costOf: (spec, usage) => this.deps.catalog.costOf(spec, usage),
          telemetry: this.deps.telemetry,
          runSpan,
          runId: record.id,
          worktreeDir: this.deps.git.absolute(wt.worktree),
          shellPath,
          checkpointer: this.checkpointer(),
          signal: abort.signal,
          emit,
          questions,
          kept,
        });
        const cancelled = new Promise<never>((_, reject) =>
          abort.signal.addEventListener("abort", () => reject(new Error("Run cancelled by the Operator")), {
            once: true,
          }),
        );
        cancelled.catch(() => {});
        const invoking = graph.invoke(resume ? new Command({ resume: resume.value }) : {}, {
          configurable: { thread_id: record.id },
          signal: abort.signal,
        });
        invoking.catch(() => {});
        const result = (await Promise.race([invoking, cancelled])) as {
          __interrupt__?: {
            value: { kind?: "approval" | "limit"; step: string; reason?: string; output?: string; resetsAt?: string };
          }[];
        };
        const paused = result.__interrupt__?.[0]?.value;
        if (paused?.kind === "approval") {
          record.status = "paused";
          record.pendingApproval = { step: paused.step, output: paused.output ?? "" };
          emit({ type: "approval-requested", step: paused.step, output: paused.output ?? "" });
          emit({
            type: "run-paused",
            step: paused.step,
            reason: `Waiting for the Operator to approve Step "${paused.step}"`,
          });
        } else if (paused?.kind === "limit") {
          const hit = {
            step: paused.step,
            reason: paused.reason ?? "",
            ...(paused.resetsAt ? { resetsAt: paused.resetsAt } : {}),
          };
          record.status = "paused";
          record.pendingResume = hit;
          record.error = hit.reason;
          emit({ type: "run-paused", limit: true, ...hit });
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
        // Finished, failed, cancelled or paused: nothing will resume a kept session now (a resumed Run replays).
        await kept.endAll();
        await host.stop();
      }
      runSpan.end();
      // The branch carries the Run's work, so the Operator can diff it.
      if (wt) await this.deps.git.commitChanges(wt, `Run ${record.id}`).catch(() => {});
      if (record.status === "paused" && abort.signal.aborted) {
        // Cancelled in the instant between pausing and being saved.
        record.status = "cancelled";
        clearPause(record);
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

  private decide(id: string, decision: ApprovalDecision): Promise<RunHandle> {
    return this.continuePaused(id, "not-awaiting-approval", `Run "${id}" is not waiting for approval`, (record) => {
      if (!record.pendingApproval) return undefined;
      const { step } = record.pendingApproval;
      const event: RunEvent = {
        type: "approval-decided",
        step,
        decision: decision.approved ? "approved" : "rejected",
        ...(decision.comment !== undefined ? { comment: decision.comment } : {}),
      };
      return { event, value: { approved: decision.approved, comment: decision.comment } };
    });
  }

  /** Runs the Step a subscription limit interrupted again, then carries on with the Run. */
  resume(id: string): Promise<RunHandle> {
    return this.continuePaused(id, "not-resumable", `Run "${id}" is not paused for a subscription limit`, (record) =>
      record.pendingResume
        ? { event: { type: "run-resumed", step: record.pendingResume.step }, value: true }
        : undefined,
    );
  }

  /** Gives the Operator's answer to the question a Step is waiting on, the oldest first. */
  async answer(id: string, text: string): Promise<void> {
    const live = this.live.get(id);
    if (!live) {
      if (!(await this.deps.store.get(id))) throw new EngineError("unknown-run", `No Run "${id}"`);
      throw new EngineError("run-not-active", `Run "${id}" is not running`);
    }
    const answer = text.trim();
    if (!answer) throw new EngineError("answer-required", "An answer can't be empty");
    if (!live.questions.answer(answer))
      throw new EngineError("not-awaiting-answer", `Run "${id}" is not waiting for an answer`);
  }

  /**
   * Says whether the Operator is answering this Run's Operator Questions. Turning it off answers every waiting
   * question at once. Works on a running or a paused Run; the setting is kept in the Run's record.
   */
  async setAnswering(id: string, answering: boolean): Promise<void> {
    if (typeof answering !== "boolean")
      throw new EngineError("answering-required", "Say whether the Operator is answering: true or false");
    const live = this.live.get(id);
    if (live) {
      await live.questions.setAnswering(answering, () => {
        live.record.answering = answering;
        return this.deps.store.save(live.record);
      });
      return;
    }
    const record = await this.deps.store.get(id);
    if (!record) throw new EngineError("unknown-run", `No Run "${id}"`);
    if (record.status !== "paused") throw new EngineError("run-not-active", `Run "${id}" is not running or paused`);
    record.answering = answering;
    record.events.push({ type: "answering-changed", answering });
    await this.deps.store.save(record);
    this.deps.changed?.();
  }

  /** Sets a paused Run going again. `plan` is undefined when the Run is not in the kind of pause being answered. */
  private async continuePaused(
    id: string,
    code: EngineErrorCode,
    refusal: string,
    plan: (record: RunRecord) => { event: RunEvent; value: unknown } | undefined,
  ): Promise<RunHandle> {
    const refused = () => new EngineError(code, refusal);
    if (this.deciding.has(id)) throw refused();
    this.deciding.add(id);
    try {
      const record = await this.get(id);
      if (!record) throw new EngineError("unknown-run", `No Run "${id}"`);
      const resume = record.status === "paused" ? plan(record) : undefined;
      if (!resume) throw refused();
      const entry = await this.deps.workflow(record.workflowId);
      if (!entry?.valid || !entry.workflow)
        throw new EngineError(
          "invalid-workflow",
          `Workflow "${record.workflowId}" is not valid`,
          entry?.problems ?? [],
        );
      const shellPath = await this.preflight(record.workflowId, entry.workflow);
      const host = await this.startHost(entry.workflow);
      record.status = "running";
      clearPause(record);
      delete record.error;
      return this.drive(record, entry.workflow, host, shellPath, resume);
    } finally {
      this.deciding.delete(id);
    }
  }

  /** Cancels a running or paused Run. A running Run's MCP servers are stopped; a paused Run's checkpoint is dropped. */
  async cancel(id: string): Promise<RunRecord> {
    const live = this.live.get(id);
    if (live?.done) {
      // The Run's lingering work says nothing once aborted, so the open questions are closed first.
      live.questions.cancel();
      live.abort.abort();
      return live.done;
    }
    const record = await this.deps.store.get(id);
    if (!record) throw new EngineError("unknown-run", `No Run "${id}"`);
    if (record.status !== "paused") throw new EngineError("run-not-active", `Run "${id}" is not running or paused`);
    record.status = "cancelled";
    clearPause(record);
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

  /**
   * Fails every Run left "running" by a Telemachus that has since stopped: nothing will ever finish it, so it could be
   * neither cancelled nor deleted. Called once, before any Run is started. A Run another live process drives is left.
   */
  async recover(): Promise<void> {
    for (const record of await this.deps.store.list()) {
      if (record.status !== "running" || drivenElsewhere(record.pid)) continue;
      record.status = "failed";
      record.error = "Telemachus stopped while this Run was going";
      record.finishedAt = new Date().toISOString();
      record.events.push({ type: "run-finished", status: "failed", error: record.error });
      // Whatever the Run had changed goes on its branch, as when a Run ends normally.
      if (record.branch && record.worktree && record.baseCommit)
        await this.deps.git.commitChanges(record as RunRecord & RunWorktree, `Run ${record.id}`).catch(() => {});
      await this.deps.store.save(record);
      // A Run that never checkpointed has nothing to drop, and the database says so by throwing.
      await this.checkpointer()
        .deleteThread(record.id)
        .catch(() => {});
    }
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

  /**
   * Takes a finished Run out of history. Its branch is kept, so nothing the Operator has yet to merge is lost:
   * `discard` is what removes a branch. A worktree that can't be removed without losing changes is left in place.
   */
  async delete(id: string): Promise<void> {
    const record = await this.get(id);
    if (!record) throw new EngineError("unknown-run", `No Run "${id}"`);
    if (this.live.has(id) || record.status === "running" || record.status === "paused")
      throw new EngineError("run-active", `Run "${id}" is not finished: cancel it first`);
    if (!record.discarded && record.branch && record.worktree && record.baseCommit)
      await this.deps.git.removeWorktree(record as RunRecord & RunWorktree).catch(() => {});
    await this.deps.store.delete(id);
    this.deps.changed?.();
  }

  async list(): Promise<RunRecord[]> {
    const stored = await this.deps.store.list();
    const liveRecords = [...this.live.values()].map((l) => l.record);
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
