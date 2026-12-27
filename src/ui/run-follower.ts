import type { RunEvent, RunRecord, RunWorkflow } from "../engine/index.js";
import { ApiError, errorMessage, type Api } from "./api.js";
import { followStream, reduceRun, type RunModel, type RunStream } from "./run-model.js";

/** The changes of a Parallel Path that the Run ended before joining. */
export interface PathChanges {
  /** Its first Step, which names it. */
  first: string;
  branch: string;
  /** The worktree it worked in, relative to the Workspace, and the git repositories in there that hold changes of it. */
  worktree: string;
  onlyInWorktree?: string[];
  /** The unified diff, once it has been read. */
  diff?: string;
  /** Why the diff can't be read. */
  error?: string;
}

/** What is left of a finished Run's branch. A Trial has none. */
export interface RunBranch {
  /** The unified diff, once it has been read. */
  diff?: string;
  discarded: boolean;
  /** Why the diff can't be read. */
  error?: string;
  /** What Parallel Paths changed that is not on the Run's branch. */
  paths?: PathChanges[];
}

/** What is known of one Run so far. */
export interface FollowedRun {
  model: RunModel;
  /** Its record, for what the events don't say. */
  run?: RunRecord;
  /** The Workflow the Run used. Undefined until the engine answers; its `workflow` is null when it can't be read back. */
  drawn?: RunWorkflow;
  branch: RunBranch;
}

/** One Run, followed for as long as anyone is subscribed. */
export interface RunFollower {
  get(): FollowedRun;
  subscribe(listener: () => void): () => void;
  /** What the Operator can do to the Run. Each rejects when the server refuses it. `step` says which pause is meant. */
  approve(step: string): Promise<void>;
  reject(step: string, comment: string): Promise<void>;
  resume(step: string): Promise<void>;
  cancel(): Promise<void>;
  /** Answers an Operator Question, the oldest unless `questionId` says which. */
  answer(text: string, images?: string[], questionId?: string): Promise<void>;
  discardBranch(): Promise<void>;
}

/**
 * Follows Runs: everything that shows a Run shares its one stream. A Run's stream ends when it pauses or finishes, and an
 * action is what sets it going again, so it is reopened after one, and replays from the start.
 */
export function createRunFollowers(
  api: Pick<Api, "runs">,
  /** Announces each change of the Workflow list: an edit to the file while the Run is open is a change since it started. */
  workflows: { subscribe(listener: () => void): () => void },
) {
  const followers = new Map<string, RunFollower>();

  function follow(runId: string): RunFollower {
    const listeners = new Set<() => void>();
    let stream: RunStream | undefined;
    let known: Omit<FollowedRun, "model"> = { branch: { discarded: false } };
    let shown: FollowedRun | undefined;
    let finished = false;
    let branchRead = false;
    /** Counts the streams opened: what an earlier one still says is dropped, as is an earlier read of the record. */
    let opened = 0;
    let closeStream: (() => void) | undefined;
    let stopWorkflows: (() => void) | undefined;

    const changed = (more: Partial<typeof known> = {}) => {
      known = { ...known, ...more };
      shown = undefined;
      for (const l of [...listeners]) l();
    };

    /** The latest of several reads of one thing, so that a slow earlier one can't replace it, nor one after closing. */
    const latest = <T>(read: () => Promise<T>, use: (value: T) => void, failed: (e: unknown) => void = () => {}) => {
      let asked = 0;
      return {
        read() {
          const at = ++asked;
          read().then(
            (value) => at === asked && use(value),
            (e: unknown) => at === asked && failed(e),
          );
        },
        drop: () => void asked++,
      };
    };
    // The record and the graph are optional: when they can't be read, the event stream still shows the Run.
    const record = latest(
      () => api.runs.get(runId),
      (run) => {
        changed({ run });
        readBranch();
        readPaths(run);
      },
    );
    const drawn = latest(
      () => api.runs.workflow(runId),
      (value) => changed({ drawn: value }),
    );
    const diff = latest(
      () => api.runs.diff(runId),
      (text) => changed({ branch: { ...known.branch, discarded: false, diff: text } }),
      (e) =>
        changed({
          branch:
            e instanceof ApiError && e.code === "run-discarded"
              ? { discarded: true }
              : { ...known.branch, discarded: false, error: errorMessage(e) },
        }),
    );
    /** Once, when the Run is known to have finished and to be no Trial. */
    function readBranch() {
      if (branchRead || !finished || !known.run || known.run.trial) return;
      branchRead = true;
      diff.read();
    }
    /** Of each path the record lists, once, when the Run has finished. */
    function readPaths(run: RunRecord) {
      if (known.branch.paths || !run.finishedAt || run.discarded || !run.pathWorktrees?.length) return;
      const at = opened;
      const set = (paths: PathChanges[]) => changed({ branch: { ...known.branch, paths } });
      set(
        run.pathWorktrees.map(({ first, branch, worktree, onlyInWorktree }) => ({
          first,
          branch,
          worktree,
          onlyInWorktree,
        })),
      );
      for (const { first } of run.pathWorktrees) {
        const add = (more: Partial<PathChanges>) => {
          if (at === opened && known.branch.paths && !known.branch.discarded)
            set(known.branch.paths.map((p) => (p.first === first ? { ...p, ...more } : p)));
        };
        api.runs.pathDiff(runId, first).then(
          (text) => add({ diff: text }),
          (e: unknown) => add({ error: errorMessage(e) }),
        );
      }
    }

    function open() {
      closeStream?.();
      const at = ++opened;
      // The record again too: a resumed Run may have Steps that name another Model Profile.
      record.read();
      closeStream = api.runs.events(runId, (event: RunEvent) => {
        if (at !== opened) return;
        stream = followStream(stream, String(at), event);
        // Not on run-paused: a replayed pause may be followed by a decision. The server ends the stream itself.
        if (event.type === "run-finished") {
          finished = true;
          closeStream?.();
          // Its branch is made after the Run has started, and is in the record once it has finished.
          record.read();
          readBranch();
        }
        changed();
      });
    }

    function close() {
      opened++;
      closeStream?.();
      stopWorkflows?.();
      for (const reading of [record, drawn, diff]) reading.drop();
      closeStream = stopWorkflows = undefined;
      stream = shown = undefined;
      known = { branch: { discarded: false } };
      finished = branchRead = false;
      if (followers.get(runId) === follower) followers.delete(runId);
    }

    const act = async (action: Promise<unknown>) => {
      await action;
      if (listeners.size > 0) open();
    };

    const follower: RunFollower = {
      get: () => (shown ??= { ...known, model: reduceRun(stream?.events ?? []) }),
      subscribe(listener) {
        listeners.add(listener);
        if (!stopWorkflows) {
          // Subscribed to again after it was let go.
          if (!followers.has(runId)) followers.set(runId, follower);
          stopWorkflows = workflows.subscribe(() => drawn.read());
          drawn.read();
          open();
        }
        return () => {
          listeners.delete(listener);
          // Not at once: opening the Run again unmounts one view and mounts the next in the same commit.
          queueMicrotask(() => {
            if (listeners.size === 0 && stopWorkflows) close();
          });
        };
      },
      approve: (step) => act(api.runs.approve(runId, step)),
      reject: (step, comment) => act(api.runs.reject(runId, comment, step)),
      resume: (step) => act(api.runs.resume(runId, step)),
      cancel: () => act(api.runs.cancel(runId)),
      // Answering needs no new stream: the Run's own is still open and carries what follows.
      answer: (text, images, questionId) => api.runs.answer(runId, text, images, questionId),
      async discardBranch() {
        await api.runs.discard(runId);
        diff.drop();
        changed({ branch: { discarded: true } });
      },
    };
    return follower;
  }

  return {
    /** The Run's follower, the same one for all who follow it at the same time. */
    of(runId: string): RunFollower {
      // Kept from the first ask, not the first subscriber: two views rendered together ask before either subscribes.
      const follower = followers.get(runId) ?? follow(runId);
      followers.set(runId, follower);
      return follower;
    },
  };
}
