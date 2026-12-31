import { describe, expect, it } from "vitest";
import type { RunEvent, RunRecord } from "../../src/engine/index.js";
import { ApiError, type Api } from "../../src/ui/api.js";
import { createRunFollowers } from "../../src/ui/run-follower.js";

/** Lets fetches and microtasks settle. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const started: RunEvent = { type: "run-started" };
const step: RunEvent = { type: "step-started", step: "a" };
const paused: RunEvent = { type: "run-paused", step: "a", kind: "approval", reason: "Waiting", output: "v1" };
const approved: RunEvent = { type: "approval-decided", step: "a", decision: "approved", at: "2026-01-01" };
const finished: RunEvent = { type: "run-finished", status: "succeeded" };

/** A server whose streams and answers the test drives. */
function setup(record: Partial<RunRecord> = {}) {
  const streams: { runId: string; send(event: RunEvent): void; closed: boolean }[] = [];
  const calls: string[] = [];
  const server = {
    record: { id: "r1", workflowName: "W", ...record } as RunRecord,
    diff: async (): Promise<string> => "+42",
    approve: async (): Promise<void> => {},
    pathDiff: async (first: string): Promise<string> => `+${first}`,
  };
  let workflowsChanged = () => {};
  const runs = {
    events(runId: string, listener: (event: RunEvent) => void) {
      const stream = { runId, send: listener, closed: false };
      streams.push(stream);
      return () => void (stream.closed = true);
    },
    get: async () => (calls.push("get"), server.record),
    workflow: async () => (calls.push("workflow"), { workflow: null, changedSince: calls.length > 2 }),
    diff: () => (calls.push("diff"), server.diff()),
    pathDiff: (_id: string, first: string) => (calls.push("pathDiff"), server.pathDiff(first)),
    approve: () => server.approve(),
    reject: async () => {},
    resume: async () => {},
    answer: async () => {},
    discard: async () => {},
  };
  const followers = createRunFollowers({ runs } as unknown as Api, {
    subscribe(listener) {
      workflowsChanged = listener;
      return () => void (workflowsChanged = () => {});
    },
  });
  const count = (call: string) => calls.filter((c) => c === call).length;
  const open = () => streams.filter((s) => !s.closed);
  return { followers, streams, server, count, open, workflowsChanged: () => workflowsChanged() };
}

describe("following a Run", () => {
  it("shares one stream between everything that shows the Run, and closes it after the last", async () => {
    const { followers, streams, open } = setup();
    const stopView = followers.of("r1").subscribe(() => {});
    const band = followers.of("r1");
    const stopBand = band.subscribe(() => {});
    streams[0]!.send(started);
    expect(streams).toHaveLength(1);
    expect(band.get().model.events).toEqual([started]);

    stopView();
    await flush();
    expect(open()).toHaveLength(1);
    stopBand();
    await flush();
    expect(open()).toHaveLength(0);
    // Followed again later, it starts from nothing.
    expect(followers.of("r1").get().model.phase).toBe("loading");
  });

  it("is one follower for two views that ask for it before either is on screen", () => {
    const { followers } = setup();
    expect(followers.of("r1")).toBe(followers.of("r1"));
    expect(followers.of("r1")).not.toBe(followers.of("r2"));
  });

  it("keeps its stream when one view of the Run leaves and the next arrives in the same commit", async () => {
    const { followers, streams, open } = setup();
    const stop = followers.of("r1").subscribe(() => {});
    stop();
    followers.of("r1").subscribe(() => {});
    await flush();
    expect(streams).toHaveLength(1);
    expect(open()).toHaveLength(1);
  });

  it("reopens the stream after an action, and shows what it showed until the replay has caught up", async () => {
    const { followers, streams, count } = setup();
    const run = followers.of("r1");
    run.subscribe(() => {});
    for (const e of [started, step, paused]) streams[0]!.send(e);
    expect(run.get().model.phase).toBe("paused");
    const read = count("get");

    await run.approve("a");
    expect(streams).toHaveLength(2);
    expect(streams[0]!.closed).toBe(true);
    // A resumed Run may name another Model Profile, which the record holds.
    expect(count("get")).toBe(read + 1);

    streams[1]!.send(started);
    expect(run.get().model.events).toEqual([started, step, paused]);
    for (const e of [step, paused, approved]) streams[1]!.send(e);
    expect(run.get().model.phase).toBe("live");
    // What the closed stream still says is not taken for news.
    streams[0]!.send(finished);
    expect(run.get().model.phase).toBe("live");
  });

  it.each(["approve", "reject", "resume", "answer"] as const)(
    "still holds the reasoning shown after: %s",
    async (action) => {
      const { followers, streams } = setup();
      const run = followers.of("r1");
      run.subscribe(() => {});
      const thinks: RunEvent = { type: "reasoning", step: "a", text: "Hmm." };
      for (const e of [started, step, thinks, paused]) streams[0]!.send(e);
      await (action === "answer" ? run.answer("text") : run[action]("a", "text"));
      const [again] = streams.slice(1);
      for (const e of [started, step, paused]) again?.send(e);
      streams.at(-1)!.send(approved);
      expect(run.get().model.events).toEqual([started, step, thinks, paused, approved]);
    },
  );

  it("does not take a replayed pause for the end of the stream", () => {
    const { followers, streams } = setup();
    followers.of("r1").subscribe(() => {});
    for (const e of [started, step, paused]) streams[0]!.send(e);
    expect(streams[0]!.closed).toBe(false);
  });

  it("rejects a refused action, and leaves the stream as it is", async () => {
    const { followers, streams, server } = setup();
    server.approve = async () => {
      throw new ApiError(409, "Not waiting", "not-awaiting-approval");
    };
    const run = followers.of("r1");
    run.subscribe(() => {});
    await expect(run.approve("a")).rejects.toThrow("Not waiting");
    expect(streams).toHaveLength(1);
  });

  it("needs no new stream after an answer", async () => {
    const { followers, streams } = setup();
    const run = followers.of("r1");
    run.subscribe(() => {});
    await run.answer("42");
    expect(streams).toHaveLength(1);
  });

  it("reads the Workflow again when the Workflow list changes", async () => {
    const { followers, count, workflowsChanged } = setup();
    const run = followers.of("r1");
    run.subscribe(() => {});
    await flush();
    expect(run.get().drawn).toEqual({ workflow: null, changedSince: false });
    workflowsChanged();
    await flush();
    expect(count("workflow")).toBe(2);
    expect(run.get().drawn).toEqual({ workflow: null, changedSince: true });
  });
});

describe("a finished Run", () => {
  it("has its record read again, and its diff read once", async () => {
    const { followers, streams, server, count } = setup();
    const run = followers.of("r1");
    run.subscribe(() => {});
    await flush();
    expect(count("diff")).toBe(0);
    server.record = { ...server.record, branch: "telemachus/run-r1" };
    for (const e of [started, finished]) streams[0]!.send(e);
    await flush();
    expect(streams[0]!.closed).toBe(true);
    expect(run.get().run?.branch).toBe("telemachus/run-r1");
    expect(run.get().branch).toEqual({ discarded: false, diff: "+42" });
    expect(count("diff")).toBe(1);
  });

  it("has the changes of each path it ended before joining, until its branch is discarded", async () => {
    const { followers, streams, server, count } = setup();
    server.pathDiff = async (first) => {
      if (first === "c") throw new ApiError(500, "git failed");
      return "+B";
    };
    const run = followers.of("r1");
    run.subscribe(() => {});
    const path = (first: string) => ({ first, branch: `run-path-${first}`, worktree: first, baseCommit: "0" });
    server.record = { ...server.record, pathWorktrees: [path("b"), { ...path("c"), onlyInWorktree: ["lib"] }] };
    streams[0]!.send(started);
    await flush();
    // They still work.
    expect(count("pathDiff")).toBe(0);
    server.record = { ...server.record, finishedAt: "2026-01-01" };
    streams[0]!.send({ type: "run-finished", status: "failed" });
    await flush();
    expect(run.get().branch).toEqual({
      discarded: false,
      diff: "+42",
      paths: [
        { first: "b", branch: "run-path-b", worktree: "b", diff: "+B" },
        { first: "c", branch: "run-path-c", worktree: "c", onlyInWorktree: ["lib"], error: "git failed" },
      ],
    });
    expect(count("pathDiff")).toBe(2);
    await run.discardBranch();
    expect(run.get().branch).toEqual({ discarded: true });
  });

  it("has no branch when it is a Trial", async () => {
    const { followers, streams, count } = setup({ trial: { benchmarkRunId: "m", repository: "t" } });
    followers.of("r1").subscribe(() => {});
    for (const e of [started, finished]) streams[0]!.send(e);
    await flush();
    expect(count("diff")).toBe(0);
  });

  it("says when its branch was discarded, before or now, and why its diff can't be read", async () => {
    const branchAfter = async (diff: () => Promise<string>) => {
      const { followers, streams, server } = setup();
      server.diff = diff;
      const run = followers.of("r1");
      run.subscribe(() => {});
      for (const e of [started, finished]) streams[0]!.send(e);
      await flush();
      return run;
    };
    const refusing = (e: Error) => async () => {
      throw e;
    };
    const gone = await branchAfter(refusing(new ApiError(409, "Discarded", "run-discarded")));
    expect(gone.get().branch).toEqual({ discarded: true });
    const broken = await branchAfter(refusing(new ApiError(500, "git failed")));
    expect(broken.get().branch).toEqual({ discarded: false, error: "git failed" });

    const kept = await branchAfter(async () => "+42");
    await kept.discardBranch();
    expect(kept.get().branch).toEqual({ discarded: true });
  });
});
