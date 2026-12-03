import { AIMessage } from "@langchain/core/messages";
import { afterEach, describe, expect, it } from "vitest";
import { openEngine, type Engine, type RunRecord, type WorkflowEntry } from "../../src/engine/index.js";
import type { Api } from "../../src/ui/api.js";
import { createLiveData, pendingApprovals } from "../../src/ui/live-data.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

/** Lets fetches and microtasks settle. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A server stream the test drives: it records who is connected and lets the test open and push. */
function fakeStream<T>() {
  const connections: { listener: (value: T) => void; onOpen?: () => void; closed: boolean }[] = [];
  return {
    connections,
    get open() {
      return connections.filter((c) => !c.closed).length;
    },
    subscribe(listener: (value: T) => void, onOpen?: () => void) {
      const connection = { listener, onOpen, closed: false };
      connections.push(connection);
      return () => void (connection.closed = true);
    },
    /** The connection opens, as EventSource does on the first connect and on every reconnect. */
    opened: () => connections.filter((c) => !c.closed).forEach((c) => c.onOpen?.()),
    push: (value: T) => connections.filter((c) => !c.closed).forEach((c) => c.listener(value)),
  };
}

const wf = (id: string): WorkflowEntry => ({ id, valid: true });
const run = (id: string, patch: Partial<RunRecord> = {}) =>
  ({ id, workflowId: "w", workflowName: "W", status: "succeeded", startedAt: id, ...patch }) as RunRecord;

function setup() {
  const streams = { workflows: fakeStream<WorkflowEntry[]>(), runs: fakeStream<RunRecord[]>() };
  const calls = { workflows: 0, runs: 0, performance: 0 };
  let workflows = [wf("a")];
  let runs: RunRecord[] = [];
  let workflowsDown = false;
  const api = {
    workflows: {
      list: async () => {
        calls.workflows++;
        if (workflowsDown) throw new Error("down");
        return workflows;
      },
      subscribe: streams.workflows.subscribe,
    },
    inventory: { get: async () => ({}), subscribe: fakeStream().subscribe },
    runs: { list: async () => (calls.runs++, runs), subscribe: streams.runs.subscribe },
    performance: { get: async () => (calls.performance++, { runs: [] }) },
  } as unknown as Api;
  return {
    live: createLiveData(api),
    streams,
    calls,
    failWorkflows: () => (workflowsDown = true),
    serve: (next: { workflows?: WorkflowEntry[]; runs?: RunRecord[] }) => {
      workflows = next.workflows ?? workflows;
      runs = next.runs ?? runs;
    },
  };
}

describe("a store", () => {
  it("fetches once, then follows the server's stream", async () => {
    const { live, streams, calls } = setup();
    const changes: unknown[] = [];
    live.workflows.subscribe(() => changes.push(live.workflows.get()));
    expect(live.workflows.get()).toBeUndefined();
    await flush();
    expect(live.workflows.get()).toEqual([wf("a")]);
    expect(calls.workflows).toBe(1);

    streams.workflows.push([wf("a"), wf("b")]);
    expect(live.workflows.get()).toEqual([wf("a"), wf("b")]);
    expect(changes).toHaveLength(2);
  });

  it("shares one stream and one fetch between every component that reads it", async () => {
    const { live, streams, calls } = setup();
    const stopA = live.workflows.subscribe(() => {});
    const stopB = live.workflows.subscribe(() => {});
    await flush();
    expect(streams.workflows.connections).toHaveLength(1);
    expect(calls.workflows).toBe(1);

    stopA();
    await flush();
    expect(streams.workflows.open).toBe(1);
    stopB();
    await flush();
    expect(streams.workflows.open).toBe(0);
  });

  it("keeps the stream when one component leaves and the next arrives in the same commit", async () => {
    const { live, streams } = setup();
    const stop = live.workflows.subscribe(() => {});
    await flush();
    stop();
    live.workflows.subscribe(() => {});
    await flush();
    expect(streams.workflows.connections).toHaveLength(1);
    expect(streams.workflows.open).toBe(1);
  });

  it("keeps its last value while nobody reads it, and fetches again when read again", async () => {
    const { live, streams, calls, serve } = setup();
    const stop = live.workflows.subscribe(() => {});
    await flush();
    stop();
    await flush();
    expect(streams.workflows.open).toBe(0);
    expect(live.workflows.get()).toEqual([wf("a")]);

    serve({ workflows: [wf("a"), wf("c")] });
    live.workflows.subscribe(() => {});
    await flush();
    expect(calls.workflows).toBe(2);
    expect(live.workflows.get()).toEqual([wf("a"), wf("c")]);
  });

  it("fetches again when the stream reconnects, but not when it first opens", async () => {
    const { live, streams, calls, serve } = setup();
    live.workflows.subscribe(() => {});
    await flush();
    streams.workflows.opened(); // the first connection
    await flush();
    expect(calls.workflows).toBe(1);

    serve({ workflows: [wf("a"), wf("missed")] }); // changed while the connection was down
    streams.workflows.opened(); // the reconnect
    await flush();
    expect(calls.workflows).toBe(2);
    expect(live.workflows.get()).toEqual([wf("a"), wf("missed")]);
  });

  it("drops a fetch that a push has overtaken", async () => {
    const { live, streams } = setup();
    live.workflows.subscribe(() => {});
    streams.workflows.push([wf("pushed")]); // arrives before the fetch resolves
    await flush();
    expect(live.workflows.get()).toEqual([wf("pushed")]);
  });

  it("keeps what it shows when a fetch fails, and recovers on the next push", async () => {
    const { live, streams, failWorkflows } = setup();
    failWorkflows();
    live.workflows.subscribe(() => {});
    await flush();
    expect(live.workflows.get()).toBeUndefined();
    streams.workflows.push([wf("a")]);
    expect(live.workflows.get()).toEqual([wf("a")]);
  });

  it("shows a local update at once, until the next push overwrites it", async () => {
    const { live, streams } = setup();
    live.workflows.subscribe(() => {});
    await flush();
    live.workflows.update((list) => [...(list ?? []), wf("created")]);
    expect(live.workflows.get()).toEqual([wf("a"), wf("created")]);
    streams.workflows.push([wf("a"), wf("created"), wf("hand-edited")]);
    expect(live.workflows.get()).toHaveLength(3);
  });
});

describe("the Run history, approvals and performance", () => {
  it("derives approvals from the Run history, and only announces a change when they change", async () => {
    const { live, streams } = setup();
    let announced = 0;
    live.approvals.subscribe(() => announced++);
    await flush();
    expect(streams.runs.open).toBe(1);
    const afterLoad = announced;

    const waiting = run("r1", { status: "paused", pendingApproval: { step: "draft", output: "v1" } });
    streams.runs.push([waiting, run("r0")]);
    expect(live.approvals.get()).toEqual([
      { runId: "r1", workflowName: "W", startedAt: "r1", step: "draft", output: "v1" },
    ]);
    expect(announced).toBe(afterLoad + 1);

    streams.runs.push([waiting, run("r0"), run("r2")]); // a Run finished: approvals are as they were
    expect(announced).toBe(afterLoad + 1);

    streams.runs.push([run("r1"), run("r0"), run("r2")]); // approved
    expect(live.approvals.get()).toEqual([]);
  });

  it("fetches performance again whenever the Run history changes, and keeps the history connected for it", async () => {
    const { live, streams, calls } = setup();
    live.performance.subscribe(() => {});
    await flush();
    expect(streams.runs.open).toBe(1);
    const afterLoad = calls.performance;

    streams.runs.push([run("r1")]);
    await flush();
    expect(calls.performance).toBe(afterLoad + 1);
  });

  it("closes the Run stream once neither the history, approvals nor performance are read", async () => {
    const { live, streams } = setup();
    const stops = [
      live.runs.subscribe(() => {}),
      live.approvals.subscribe(() => {}),
      live.performance.subscribe(() => {}),
    ];
    await flush();
    expect(streams.runs.connections.filter((c) => !c.closed)).toHaveLength(1);
    stops.forEach((stop) => stop());
    await flush();
    expect(streams.runs.open).toBe(0);
  });
});

describe("pendingApprovals against the engine's own", () => {
  let ws: FixtureWorkspace;
  let engine: Engine;
  afterEach(async () => {
    await engine?.close();
    ws?.cleanup();
  });

  it("gives the same answer for Runs that are paused, running, finished and cancelled", async () => {
    ws = createFixtureWorkspace({
      ".telemachus/workflows/a.yaml": `
name: Approved
steps:
  - { id: draft, instruction: Draft it., model: { name: m } }
  - { id: publish, instruction: Publish it., model: { name: m } }
transitions:
  - { from: draft, to: publish, guard: { type: operator-approval } }
`,
    });
    engine = await openEngine({
      workspaceDir: ws.dir,
      env: { ANTHROPIC_API_KEY: "k" },
      chatModelFactory: () =>
        new ScriptedChatModel([new AIMessage("Draft"), new AIMessage("Done"), new AIMessage("Draft 2")]),
    });
    expect(pendingApprovals(await engine.listRuns())).toEqual(await engine.pendingApprovals());

    const waiting = await (await engine.startRun("a", {})).done;
    expect(pendingApprovals(await engine.listRuns())).toEqual(await engine.pendingApprovals());
    expect(await engine.pendingApprovals()).toHaveLength(1);

    await (
      await engine.approveRun(waiting.id)
    ).done;
    const second = await (await engine.startRun("a", {})).done;
    await engine.cancelRun(second.id);
    expect(pendingApprovals(await engine.listRuns())).toEqual(await engine.pendingApprovals());
    expect(await engine.pendingApprovals()).toEqual([]);
  });
});
