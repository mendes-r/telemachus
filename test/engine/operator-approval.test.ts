import { AIMessage } from "@langchain/core/messages";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { openEngine, type Engine } from "../../src/engine/index.js";
import { createFixtureWorkspace, fixtureServer, type FixtureWorkspace } from "../support/fixture-workspace.js";

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const WORKFLOW = `
name: Approved
steps:
  - id: draft
    instruction: Draft it.
    maxAttempts: 2
    model: { name: m-draft }
  - id: publish
    instruction: Publish it.
    model: { name: m-publish }
transitions:
  - { from: draft, to: publish, guard: { type: operator-approval } }
`;

function open(models: Record<string, ScriptedChatModel>, existing = false): Promise<Engine> {
  if (!existing) ws = createFixtureWorkspace({ ".telemachus/workflows/a.yaml": WORKFLOW });
  return openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: (spec) => models[spec.model],
  });
}
const say = (s: string) => new AIMessage(s);

it("reaching an approval Guard pauses the Run with the Step's Output pending for the Operator", async () => {
  const draft = new ScriptedChatModel([say("Draft v1")]);
  const publish = new ScriptedChatModel([say("published")]);
  const engine = await open({ "m-draft": draft, "m-publish": publish });
  const record = await (await engine.startRun("a", {})).done;

  expect(record.error).toBeUndefined();
  expect(record.status).toBe("paused");
  expect(record.finishedAt).toBeUndefined();
  expect(record.pendingApproval).toEqual({ step: "draft", output: "Draft v1" });
  expect(publish.calls).toHaveLength(0);
  expect(record.events.map((e) => e.type)).toContain("approval-requested");
  expect((await engine.getRun(record.id))?.pendingApproval?.output).toBe("Draft v1");
});

const text = (m: ScriptedChatModel, i: number) => m.calls[i].messages.map((x) => String(x.content)).join("\n---\n");

it("approving continues along the Transition and stores the decision with the Run", async () => {
  const draft = new ScriptedChatModel([say("Draft v1")]);
  const publish = new ScriptedChatModel([say("published")]);
  const engine = await open({ "m-draft": draft, "m-publish": publish });
  const paused = await (await engine.startRun("a", {})).done;

  const record = await (await engine.approveRun(paused.id)).done;
  expect(record.status).toBe("succeeded");
  expect(record.pendingApproval).toBeUndefined();
  expect(record.outputs.publish).toBe("published");
  expect(text(publish, 0)).toContain("Draft v1");
  expect(draft.calls).toHaveLength(1);
  expect(record.approvals).toEqual([{ step: "draft", decision: "approved", at: expect.any(String) }]);
  expect((await engine.getRun(paused.id))?.approvals).toHaveLength(1);
});

it("rejecting with a comment sends the Run back into the Step with the comment as feedback, counting as an attempt", async () => {
  const draft = new ScriptedChatModel([say("Draft v1"), say("Draft v2")]);
  const publish = new ScriptedChatModel([say("published")]);
  const engine = await open({ "m-draft": draft, "m-publish": publish });
  const paused = await (await engine.startRun("a", {})).done;

  const again = await (await engine.rejectRun(paused.id, "Too long")).done;
  expect(again.status).toBe("paused");
  expect(again.pendingApproval).toEqual({ step: "draft", output: "Draft v2" });
  expect(text(draft, 1)).toContain("Too long");
  expect(text(draft, 1)).toContain("Draft v1");
  expect(again.measurements.steps.draft.attempts).toBe(2);

  const done = await (await engine.approveRun(paused.id)).done;
  expect(done.status).toBe("succeeded");
  expect(done.approvals.map((a) => [a.decision, a.comment])).toEqual([
    ["rejected", "Too long"],
    ["approved", undefined],
  ]);
});

it("a rejection that uses up the Step's attempts fails the Run", async () => {
  const draft = new ScriptedChatModel([say("v1"), say("v2")]);
  const engine = await open({ "m-draft": draft, "m-publish": new ScriptedChatModel([]) });
  const paused = await (await engine.startRun("a", {})).done;
  await (
    await engine.rejectRun(paused.id, "no")
  ).done;
  const record = await (await engine.rejectRun(paused.id, "still no")).done;
  expect(record.status).toBe("failed");
  expect(record.error).toMatch(/out of attempts/);
});

it("a paused Run survives a restart of the engine and resumes with the Operator's decision", async () => {
  const first = await open({
    "m-draft": new ScriptedChatModel([say("Draft v1")]),
    "m-publish": new ScriptedChatModel([]),
  });
  const paused = await (await first.startRun("a", {})).done;
  await first.close();

  const publish = new ScriptedChatModel([say("published")]);
  const draft = new ScriptedChatModel([]);
  const second = await open({ "m-draft": draft, "m-publish": publish }, true);
  expect((await second.getRun(paused.id))?.pendingApproval?.output).toBe("Draft v1");
  const record = await (await second.approveRun(paused.id)).done;
  expect(record.status).toBe("succeeded");
  expect(text(publish, 0)).toContain("Draft v1");
  expect(draft.calls).toHaveLength(0);
});

it("a decision on a Run that is not waiting for approval is refused", async () => {
  const engine = await open({
    "m-draft": new ScriptedChatModel([say("x")]),
    "m-publish": new ScriptedChatModel([say("y")]),
  });
  const paused = await (await engine.startRun("a", {})).done;
  await (
    await engine.approveRun(paused.id)
  ).done;
  await expect(engine.approveRun(paused.id)).rejects.toMatchObject({ code: "not-awaiting-approval" });
  await expect(engine.approveRun("nope")).rejects.toMatchObject({ code: "unknown-run" });
  await expect(engine.rejectRun("nope", "  ")).rejects.toMatchObject({ code: "comment-required" });
});

class HangingModel extends ScriptedChatModel {
  async _generate(): Promise<never> {
    this.calls.push({ messages: [], tools: [] });
    return new Promise<never>(() => {});
  }
}

it("the Operator can cancel a running Run, and its MCP servers shut down", async () => {
  const log = join(mkdtempSync(join(tmpdir(), "telemachus-cancel-")), "start.log");
  ws = createFixtureWorkspace({
    ".mcp.json": JSON.stringify({
      mcpServers: { srv: { ...fixtureServer("read"), env: { FIXTURE_LOG: log, FIXTURE_LABEL: "srv" } } },
    }),
    ".telemachus/workflows/h.yaml":
      "name: H\nsteps:\n  - id: a\n    instruction: Hang.\n    model: { name: m }\n    mcpTools:\n      - { server: srv, tool: read }\n",
  });
  const model = new HangingModel([]);
  const engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => model,
  });
  const handle = await engine.startRun("h", {});
  await vi.waitFor(() => expect(model.calls).toHaveLength(1));
  const pid = Number(readFileSync(log, "utf8").trim().split(" ")[1]);
  expect(alive(pid)).toBe(true);

  const record = await engine.cancelRun(handle.id);
  expect(record.status).toBe("cancelled");
  expect(record.events.at(-1)).toMatchObject({ type: "run-finished", status: "cancelled" });
  expect((await handle.done).status).toBe("cancelled");
  expect((await engine.getRun(handle.id))?.status).toBe("cancelled");
  await vi.waitFor(() => expect(alive(pid)).toBe(false));
});

it("cancelling a finished Run is refused", async () => {
  const engine = await open({
    "m-draft": new ScriptedChatModel([say("x")]),
    "m-publish": new ScriptedChatModel([say("y")]),
  });
  const paused = await (await engine.startRun("a", {})).done;
  await (
    await engine.approveRun(paused.id)
  ).done;
  await expect(engine.cancelRun(paused.id)).rejects.toMatchObject({ code: "run-not-active" });
});

it("the Operator can cancel a paused Run", async () => {
  const engine = await open({ "m-draft": new ScriptedChatModel([say("x")]), "m-publish": new ScriptedChatModel([]) });
  const paused = await (await engine.startRun("a", {})).done;
  const record = await engine.cancelRun(paused.id);
  expect(record.status).toBe("cancelled");
  expect(record.finishedAt).toBeDefined();
  expect(record.pendingApproval).toBeUndefined();
  expect(record.events.at(-1)).toMatchObject({ type: "run-finished", status: "cancelled" });
  await expect(engine.approveRun(paused.id)).rejects.toMatchObject({ code: "not-awaiting-approval" });
});

it("records which Transition each approval request and decision is on", async () => {
  const draft = new ScriptedChatModel([say("Draft v1"), say("Draft v2")]);
  const publish = new ScriptedChatModel([say("published")]);
  const engine = await open({ "m-draft": draft, "m-publish": publish });
  const first = await (await engine.startRun("a", {})).done;
  const again = await (await engine.rejectRun(first.id, "Too long")).done;
  const record = await (await engine.approveRun(again.id)).done;

  const onGuard = record.events.flatMap((e) =>
    e.type === "approval-requested" || e.type === "approval-decided" ? [e.to] : [],
  );
  expect(onGuard).toEqual(["publish", "publish", "publish", "publish"]);
});
