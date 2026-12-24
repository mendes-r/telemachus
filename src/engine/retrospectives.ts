/** The Retrospectives of finished Runs: making one at a time for a Run, following it, and keeping what comes of it. */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { askedModel } from "./asked-model.js";
import type { ModelProfile, ResolvedModel } from "./model-profile.js";
import type { ProviderCatalog } from "./provider-catalog.js";
import type { Retrospective } from "./retrospective-report.js";
import type { RetrospectiveStore } from "./retrospective-store.js";
import { examine } from "./retrospective.js";
import { isFinished } from "./run-state.js";
import { runSources } from "./run-sources.js";
import { EngineError, type EngineErrorCode, type RunRecord } from "./runs.js";
import { WorkspaceReader } from "./workspace-reader.js";
import type { WorkspaceGit } from "./workspace-git.js";

const RequestSchema = z.object({
  /** The Model Profile to examine the Run through, by name. */
  model: z.string().trim().min(1),
  /** What bothers the asker. */
  question: z.string().trim().max(4000).optional(),
});
export type RetrospectiveRequest = z.input<typeof RequestSchema>;

/** The Retrospective of a Run that is being made, or the last one that came to nothing. Held in memory only. */
export interface RetrospectiveProgress {
  id: string;
  state: "running" | "failed" | "cancelled";
  model: ResolvedModel;
  question?: string;
  startedAt: string;
  /** The Turns it has started. */
  turns: number;
  /** Why it failed. */
  error?: string;
  code?: EngineErrorCode;
}

export interface RunRetrospectives {
  /** Newest first. */
  reports: Retrospective[];
  /** Absent once a report came of it, and after Telemachus is started again. */
  latest?: RetrospectiveProgress;
}

export type RetrospectiveOutcome =
  { state: "made"; report: Retrospective } | (RetrospectiveProgress & { state: "failed" | "cancelled" });

export interface RetrospectiveHandle {
  id: string;
  /** Resolves when it is over, whatever came of it. Never rejects. */
  done: Promise<RetrospectiveOutcome>;
}

export interface RetrospectivesDeps {
  run(id: string): Promise<RunRecord | undefined>;
  store: RetrospectiveStore;
  catalog: ProviderCatalog;
  profiles(): Promise<ModelProfile[]>;
  git: Pick<WorkspaceGit, "fileAt" | "filesAt" | "blob">;
  /** The AGENTS.md files of the working copy, as a Run finds them. */
  agentsMd(): Promise<string[]>;
  workspaceDir: string;
  hasBenchmark(workflowId: string): Promise<boolean>;
}

type Listener = (state: RunRetrospectives) => void;

/** One being made, from the moment it is asked for. */
interface Making {
  abort: AbortController;
  /** Resolves when nothing of it will be saved any more. */
  over: Promise<void>;
}

export class Retrospectives {
  private readonly making = new Map<string, Making>();
  private readonly latest = new Map<string, RetrospectiveProgress>();
  /** Runs that are being deleted: none is begun for them. */
  private readonly deleting = new Set<string>();
  private readonly followers = new Map<string, Set<Listener>>();
  private published = 0;
  private closed = false;

  constructor(private readonly deps: RetrospectivesDeps) {}

  private async existing(runId: string): Promise<RunRecord> {
    const record = this.deleting.has(runId) ? undefined : await this.deps.run(runId);
    if (!record) throw new EngineError("unknown-run", `No Run "${runId}"`);
    return record;
  }

  async list(runId: string): Promise<RunRetrospectives> {
    await this.existing(runId);
    const reports = await this.deps.store.list(runId);
    const latest = this.latest.get(runId);
    return { reports, ...(latest ? { latest: { ...latest } } : {}) };
  }

  /** Begins one in the background. Rejects, beginning nothing, when it can't be. */
  async start(runId: string, asked: RetrospectiveRequest): Promise<RetrospectiveHandle> {
    // Claimed before anything is waited for, so that of two that start at once only one goes on.
    if (this.making.has(runId))
      throw new EngineError("retrospective-active", "A Retrospective of this Run is already being made.");
    const abort = new AbortController();
    if (this.closed) abort.abort();
    let over!: () => void;
    this.making.set(runId, { abort, over: new Promise((resolve) => (over = resolve)) });
    const release = () => {
      this.making.delete(runId);
      over();
    };
    const { signal } = abort;
    const stopped = new Promise<never>((_, reject) => {
      const stop = () => reject(new EngineError("retrospective-not-active", "The Retrospective was cancelled."));
      if (signal.aborted) stop();
      else signal.addEventListener("abort", stop, { once: true });
    });
    stopped.catch(() => {});
    /** Waits no longer once it is stopped: a host may not notice. */
    const unlessStopped = <T>(work: Promise<T>) => {
      work.catch(() => {});
      return Promise.race([stopped, work]);
    };
    try {
      const { record, request, model } = await unlessStopped(this.prepare(runId, asked));
      const progress: RetrospectiveProgress = {
        id: randomUUID(),
        state: "running",
        model,
        ...(request.question ? { question: request.question } : {}),
        startedAt: new Date().toISOString(),
        turns: 0,
      };
      this.latest.set(runId, progress);
      this.publish(runId);
      const done = this.make(record, progress, signal, unlessStopped).finally(() => {
        release();
        this.publish(runId);
      });
      return { id: progress.id, done };
    } catch (e) {
      release();
      throw e;
    }
  }

  private async prepare(runId: string, asked: RetrospectiveRequest) {
    const parsed = RequestSchema.safeParse(asked);
    if (!parsed.success)
      throw new EngineError(
        "invalid-retrospective",
        "Pick a Model Profile for the Retrospective. A question may have up to 4,000 characters.",
      );
    const record = await this.existing(runId);
    if (record.trial)
      throw new EngineError("run-is-trial", `Run "${runId}" is a Trial: a Retrospective is made of ordinary Runs only`);
    if (!isFinished(record.status))
      throw new EngineError("run-active", `Run "${runId}" is not finished: a Retrospective is made once it is`);
    const model = await askedModel(this.deps.catalog, await this.deps.profiles(), parsed.data.model);
    return { record, request: parsed.data, model };
  }

  private async make(
    record: RunRecord,
    progress: RetrospectiveProgress,
    signal: AbortSignal,
    unlessStopped: <T>(work: Promise<T>) => Promise<T>,
  ): Promise<RetrospectiveOutcome> {
    const { store, catalog, git, agentsMd, workspaceDir } = this.deps;
    const { id: runId } = record;
    const { id, question, model, startedAt } = progress;
    try {
      const found = await unlessStopped(
        (async () =>
          examine({
            catalog,
            model,
            record,
            sources: await runSources(git, record, await agentsMd()),
            reader: new WorkspaceReader(workspaceDir),
            ...(question ? { question } : {}),
            signal,
            onTurn: (turn) => {
              progress.turns = turn;
              this.publish(runId);
            },
          }))(),
      );
      const hasBenchmark = await unlessStopped(this.deps.hasBenchmark(record.workflowId).catch(() => false));
      const report: Retrospective = {
        id,
        runId,
        ...(question ? { question } : {}),
        model,
        startedAt,
        finishedAt: new Date().toISOString(),
        ...found,
        hasBenchmark,
      };
      signal.throwIfAborted();
      // Not given up on halfway: whoever stops it waits until what was written is gone again.
      await store.save(report);
      if (signal.aborted) {
        await store.delete(runId, id);
        signal.throwIfAborted();
      }
      this.latest.delete(runId);
      return { state: "made", report };
    } catch (e) {
      const failure = e instanceof EngineError ? { code: e.code } : {};
      const ended = signal.aborted
        ? { state: "cancelled" as const }
        : { state: "failed" as const, error: e instanceof Error ? e.message : String(e), ...failure };
      return Object.assign(progress, ended);
    }
  }

  /** Stops the one being made for a Run, and waits until nothing of it will be saved. */
  private async stop(runId: string): Promise<boolean> {
    const making = this.making.get(runId);
    if (!making) return false;
    making.abort.abort();
    await making.over;
    return true;
  }

  async cancel(runId: string): Promise<RunRetrospectives> {
    await this.existing(runId);
    if (!(await this.stop(runId)))
      throw new EngineError("retrospective-not-active", "No Retrospective of this Run is being made.");
    return this.list(runId);
  }

  async remove(runId: string, id: string): Promise<void> {
    await this.existing(runId);
    if (!(await this.deps.store.delete(runId, id)))
      throw new EngineError("unknown-retrospective", `This Run has no Retrospective "${id}"`);
    this.publish(runId);
  }

  /** Deletes a Run's reports with it, and what is being made of it. None can begin meanwhile, or be left behind. */
  async deleteWith(runId: string, deleteRecord: () => Promise<void>): Promise<void> {
    this.deleting.add(runId);
    try {
      await this.stop(runId);
      await this.deps.store.deleteAll(runId);
      await deleteRecord();
      this.latest.delete(runId);
      this.followers.delete(runId);
    } finally {
      this.deleting.delete(runId);
    }
  }

  /** Calls `listener` with how it stands now, then with every change. Returns an unsubscribe function. */
  follow(runId: string, listener: Listener): () => void {
    const listeners = this.followers.get(runId) ?? new Set();
    this.followers.set(runId, listeners.add(listener));
    this.publish(runId);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0 && this.followers.get(runId) === listeners) this.followers.delete(runId);
    };
  }

  private readonly newest = new Map<string, number>();
  private publish(runId: string): void {
    if (this.closed || !this.followers.has(runId)) return;
    // Reading the reports takes a while: only what the last change led to is told.
    const change = ++this.published;
    this.newest.set(runId, change);
    void this.list(runId).then(
      (state) => {
        if (this.closed || this.newest.get(runId) !== change) return;
        this.newest.delete(runId);
        for (const listener of [...(this.followers.get(runId) ?? [])]) listener(state);
      },
      () => void this.newest.delete(runId), // the Run is gone
    );
  }

  /** Stops every one being made. Nothing of them is saved. */
  async close(): Promise<void> {
    this.closed = true;
    await Promise.all([...this.making.keys()].map((runId) => this.stop(runId)));
    this.followers.clear();
  }
}
