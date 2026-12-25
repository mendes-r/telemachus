import { afterEach, expect, it } from "vitest";
import { claudeCodeHost } from "../../src/engine/claude-code-host.js";
import { createCopilotHost } from "../../src/engine/copilot-host.js";
import { openEngine, type Engine } from "../../src/engine/index.js";
import { fakeClaudeQuery, reply as claudeReply, result, type FakeScript } from "../support/fake-claude-query.js";
import { fakeCopilot, type Script } from "../support/fake-copilot.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";

let ws: FixtureWorkspace;
let engine: Engine | undefined;
afterEach(async () => {
  await engine?.idle();
  await engine?.close();
  engine = undefined;
  ws?.cleanup();
});

const flow = (a: string, b: string, bound = true) => `name: W
steps:
  - id: a
    instruction: Plan it.
    model: { provider: ${a.split("/")[0]}, name: ${a.split("/")[1]} }
    output: { type: json, schema: { type: object, properties: { plan: { type: string } }, required: [plan] } }
  - id: b
    instruction: Build it.
    model: { provider: ${b.split("/")[0]}, name: ${b.split("/")[1]} }
transitions:
  - { from: a, to: b }
${bound ? "contextBounds:\n  - { id: g, steps: [a, b] }\n" : ""}`;
const noChatModel = () => {
  throw new Error("no chat model");
};
const workflow = (yaml: string) => createFixtureWorkspace({ ".telemachus/workflows/w.yaml": yaml });

// ---- Claude Code ----

const claudeScripts = (seen: string[]): FakeScript[] => [
  async function* (claude) {
    seen.push(await claude.nextUser());
    yield* claudeReply({ text: "Planning.", toolUses: [{ name: "mcp__tm__extract", input: { plan: "PLAN-OUT" } }] });
    await claude.call("extract", { plan: "PLAN-OUT" }, "msg_x_0");
    yield result();
  },
  async function* (claude) {
    seen.push(await claude.nextUser());
    yield* claudeReply({ text: "B-DONE" });
    yield result();
  },
];

const failing: FakeScript = async function* (claude) {
  await claude.nextUser();
  yield { type: "result", subtype: "error_during_execution", is_error: true, errors: ["No conversation found"] };
};

async function claudeEngine(scripts: FakeScript[], deleted: string[]) {
  const claude = fakeClaudeQuery(scripts);
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: {},
    chatModelFactory: noChatModel,
    hosts: {
      "claude-code": claudeCodeHost({ query: claude.query, deleteSession: async (id) => void deleted.push(id) }),
    },
  });
  return claude;
}

it("Claude Code: the same model resumes the kept session and sends no transcript again", async () => {
  ws = workflow(flow("claude-code/m", "claude-code/m"));
  const seen: string[] = [];
  const deleted: string[] = [];
  const claude = await claudeEngine(claudeScripts(seen), deleted);
  const record = await (await engine!.startRun("w", {})).done;
  expect(record.error).toBeUndefined();
  expect(record.outputs.b).toBe("B-DONE");
  const [first, second] = claude.sessions;
  expect(first!.options.persistSession).not.toBe(false);
  expect(first!.options.resume).toBeUndefined();
  expect(second!.options.resume).toBe("sess-1");
  expect(seen[1]).not.toContain("Earlier context");
  expect(seen[1]).not.toContain("PLAN-OUT");
  expect(seen[1]).toContain("Build it.");
  // The bound's last Step has closed: nothing stays kept.
  expect(deleted).toEqual(["sess-1"]);
});

it("Claude Code: Steps outside any bound keep no session", async () => {
  ws = workflow(flow("claude-code/m", "claude-code/m", false));
  const deleted: string[] = [];
  const claude = await claudeEngine(claudeScripts([]), deleted);
  await (
    await engine!.startRun("w", {})
  ).done;
  for (const s of claude.sessions) {
    expect(s.options.persistSession).toBe(false);
    expect(s.options.resume).toBeUndefined();
  }
  expect(deleted).toEqual([]);
});

it("Claude Code: a model change replays the transcript and deletes the kept session", async () => {
  ws = workflow(flow("claude-code/m", "claude-code/other"));
  const seen: string[] = [];
  const deleted: string[] = [];
  const claude = await claudeEngine(claudeScripts(seen), deleted);
  await (
    await engine!.startRun("w", {})
  ).done;
  expect(claude.sessions[1]!.options.resume).toBeUndefined();
  expect(seen[1]).toContain("PLAN-OUT");
  expect(deleted).toEqual(["sess-1"]);
});

it("Claude Code: a resume that fails falls back to the transcript and the Run continues", async () => {
  ws = workflow(flow("claude-code/m", "claude-code/m"));
  const seen: string[] = [];
  const deleted: string[] = [];
  const [a, b] = claudeScripts(seen) as [FakeScript, FakeScript];
  const claude = await claudeEngine([a, failing, b], deleted);
  const record = await (await engine!.startRun("w", {})).done;
  expect(record.error).toBeUndefined();
  expect(record.outputs.b).toBe("B-DONE");
  expect(claude.sessions[1]!.options.resume).toBe("sess-1");
  expect(claude.sessions[2]!.options.resume).toBeUndefined();
  expect(seen[1]).toContain("PLAN-OUT");
  expect(deleted).toContain("sess-1");
});

it("Claude Code: a kept session is deleted when the Run fails", async () => {
  ws = workflow(flow("claude-code/m", "claude-code/m"));
  const deleted: string[] = [];
  const [a] = claudeScripts([]) as [FakeScript];
  const b: FakeScript = async function* (claude) {
    await claude.nextUser();
    yield* claudeReply({ text: "Building." });
    throw new Error("the process died");
  };
  await claudeEngine([a, b], deleted);
  const record = await (await engine!.startRun("w", {})).done;
  expect(record.status).toBe("failed");
  expect(deleted).toContain("sess-1");
});

// ---- Copilot ----

const copilotScripts = (): Script[] => [
  async ({ emit, call }) => {
    emit("assistant.turn_start", { turnId: "t" });
    emit("assistant.message", {
      content: "Planning.",
      messageId: "m1",
      toolRequests: [{ toolCallId: "c0", name: "extract", arguments: { plan: "PLAN-OUT" } }],
    });
    await call("extract", { plan: "PLAN-OUT" });
    emit("session.idle");
  },
  ({ emit }) => {
    emit("assistant.turn_start", { turnId: "t" });
    emit("assistant.message", { content: "B-DONE", messageId: "m2" });
    emit("session.idle");
  },
];

async function copilotEngine(copilot: ReturnType<typeof fakeCopilot>) {
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: {},
    chatModelFactory: noChatModel,
    hosts: {
      copilot: createCopilotHost({
        createClient: copilot.createClient,
        ghToken: async () => "gho_x",
        baseDirectory: `${ws.dir}/.cp`,
      }),
    },
  });
}

it("Copilot: the same model resumes the kept session and sends no transcript again", async () => {
  ws = workflow(flow("copilot/m", "copilot/m"));
  const copilot = fakeCopilot(copilotScripts());
  copilot.models = [{ id: "m", name: "M", capabilities: { supports: { reasoningEffort: true } } }];
  await copilotEngine(copilot);
  const record = await (await engine!.startRun("w", {})).done;
  expect(record.error).toBeUndefined();
  expect(record.outputs.b).toBe("B-DONE");
  // The first session was kept when its Step closed; the second one is the first, resumed.
  expect(copilot.resumed).toEqual(["s1"]);
  expect(copilot.sessions).toHaveLength(2);
  expect(copilot.sessions.map((s) => s.config.reasoningSummary)).toEqual(["concise", "concise"]);
  expect(copilot.sessions[1]!.prompts[0]).not.toContain("Earlier context");
  expect(copilot.sessions[1]!.prompts[0]).toContain("Build it.");
  // Deleted when the bound's last Step closed, and not before (it may be asked twice: the host and the engine).
  expect([...new Set(copilot.deleted)]).toEqual(["s1"]);
  expect(copilot.sessions[0]!.disconnected).toBe(true);
});

it("Copilot: Steps outside any bound delete their session on close", async () => {
  ws = workflow(flow("copilot/m", "copilot/m", false));
  const copilot = fakeCopilot(copilotScripts());
  await copilotEngine(copilot);
  await (
    await engine!.startRun("w", {})
  ).done;
  expect(copilot.resumed).toEqual([]);
  expect(copilot.deleted).toEqual(["s1", "s2"]);
});

it("Copilot: a model change replays the transcript and deletes the kept session", async () => {
  ws = workflow(flow("copilot/m", "copilot/other"));
  const copilot = fakeCopilot(copilotScripts());
  await copilotEngine(copilot);
  await (
    await engine!.startRun("w", {})
  ).done;
  expect(copilot.resumed).toEqual([]);
  expect(copilot.sessions[1]!.prompts[0]).toContain("PLAN-OUT");
  expect(copilot.deleted).toContain("s1");
});

it("Copilot: a resume that fails falls back to the transcript and the Run continues", async () => {
  ws = workflow(flow("copilot/m", "copilot/m"));
  const copilot = fakeCopilot(copilotScripts(), { resumeFails: true });
  await copilotEngine(copilot);
  const record = await (await engine!.startRun("w", {})).done;
  expect(record.error).toBeUndefined();
  expect(record.outputs.b).toBe("B-DONE");
  expect(copilot.sessions[1]!.prompts[0]).toContain("PLAN-OUT");
  expect(copilot.deleted).toContain("s1");
});

// ---- A Kept Context ----

it("Claude Code: a Step with a Kept Context resumes its own session on its next Visit, and none is left after the Run", async () => {
  const model = "{ provider: claude-code, name: m }";
  ws = workflow(`name: W
steps:
  - { id: a, instruction: Draft it., model: ${model}, keepsContext: true }
  - id: b
    instruction: Review it.
    model: ${model}
    output: { fields: [{ name: verdict, type: choice, options: [pass, revise] }] }
    decidedBy: verdict
  - { id: z, instruction: End., model: ${model} }
transitions:
  - { from: a, to: b }
  - { from: b, to: a, when: [revise] }
  - { from: b, to: z, when: [pass] }
`);
  const seen: string[] = [];
  const says = (text: string): FakeScript =>
    async function* (claude) {
      seen.push(await claude.nextUser());
      yield* claudeReply({ text });
      yield result();
    };
  const decides = (verdict: string): FakeScript =>
    async function* (claude) {
      seen.push(await claude.nextUser());
      yield* claudeReply({ text: "Reviewed.", toolUses: [{ name: "mcp__tm__extract", input: { verdict } }] });
      await claude.call("extract", { verdict }, "msg_x_0");
      yield result();
    };
  const deleted: string[] = [];
  const claude = await claudeEngine(
    [says("DRAFT-1"), decides("revise"), says("DRAFT-2"), decides("pass"), says("END")],
    deleted,
  );
  const record = await (await engine!.startRun("w", {})).done;
  expect(record.error).toBeUndefined();
  expect(claude.sessions.map((s) => s.options.resume)).toEqual([undefined, undefined, "sess-1", undefined, undefined]);
  expect(seen[2]).not.toContain("DRAFT-1");
  expect(seen[2]).toContain("revise");
  // A resumed session keeps its id, so the drafter has one. The other Steps' sessions are never kept.
  expect(claude.sessions.map((s) => s.options.persistSession !== false)).toEqual([true, false, true, false, false]);
  expect(deleted).toEqual(["sess-1"]);
});
