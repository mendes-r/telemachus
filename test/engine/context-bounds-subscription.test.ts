import { afterEach, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { claudeCodeHost } from "../../src/engine/claude-code-host.js";
import { createCopilotHost } from "../../src/engine/copilot-host.js";
import { openEngine, type Engine } from "../../src/engine/index.js";
import { upgradeModels } from "../../src/engine/legacy-workflow.js";
import type { ModelProfile } from "../../src/engine/model-profile.js";
import { validateWorkflow, workflowWarnings } from "../../src/engine/validation.js";
import { WorkflowSchema } from "../../src/engine/workflow-schema.js";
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

const flow = (a: string, b: string, name = "") => `name: W
steps:
  - id: a
    instruction: Plan it.
    model: ${a}
    output: { type: json, schema: { type: object, properties: { plan: { type: string } }, required: [plan] } }
  - id: b
    instruction: Build it.
    model: ${b}
transitions:
  - { from: a, to: b }
contextBounds:
  - { id: g, ${name}steps: [a, b] }
`;
const on = (provider: string, name = "m") => `{ provider: ${provider}, name: ${name} }`;
const same = (provider: string) => flow(on(provider), on(provider));
const parse = (yaml: string) => {
  const profiles: ModelProfile[] = [];
  return { wf: WorkflowSchema.parse(upgradeModels(parseYaml(yaml), profiles)), profiles };
};
const problemsOf = (yaml: string) => validateWorkflow(parse(yaml).wf, undefined, parse(yaml).profiles);
const warningsOf = (yaml: string) => workflowWarnings(parse(yaml).wf, parse(yaml).profiles);

const noChatModel = () => {
  throw new Error("no chat model");
};

it("on Claude Code, a Step starts from the transcript of the earlier Step of its bound", async () => {
  // A model change, so the Step replays (the same model resumes: see context-bounds-resume.test.ts).
  ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": flow(on("claude-code"), on("claude-code", "other")) });
  const seen: string[] = [];
  const a: FakeScript = async function* (claude) {
    seen.push(await claude.nextUser());
    yield* claudeReply({ text: "Planning.", toolUses: [{ name: "mcp__tm__extract", input: { plan: "PLAN-OUT" } }] });
    await claude.call("extract", { plan: "PLAN-OUT" }, "msg_x_0");
    yield result();
  };
  const b: FakeScript = async function* (claude) {
    seen.push(await claude.nextUser());
    yield* claudeReply({ text: "B-DONE" });
    yield result();
  };
  const claude = fakeClaudeQuery([a, b]);
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: {},
    chatModelFactory: noChatModel,
    hosts: { "claude-code": claudeCodeHost({ query: claude.query }) },
  });
  const record = await (await engine.startRun("w", {})).done;
  expect(record.error).toBeUndefined();
  expect(record.outputs.b).toBe("B-DONE");
  const [first, second] = seen as [string, string];
  expect(first).not.toContain("Earlier context");
  expect(second).toContain("Plan it.");
  expect(second).toContain("Planning.");
  expect(second).toContain("PLAN-OUT");
  expect(second).toContain("Output received.");
  expect(second.indexOf("Plan it.")).toBeLessThan(second.indexOf('# Start of Step "b"'));
  expect(second).toContain("Build it.");
});

it("on Copilot, a Step starts from the transcript of the earlier Step of its bound", async () => {
  ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": flow(on("copilot"), on("copilot", "other")) });
  const a: Script = async ({ emit, call }) => {
    emit("assistant.turn_start", { turnId: "t" });
    emit("assistant.message", {
      content: "Planning.",
      messageId: "m1",
      toolRequests: [{ toolCallId: "c0", name: "extract", arguments: { plan: "PLAN-OUT" } }],
    });
    await call("extract", { plan: "PLAN-OUT" });
    emit("session.idle");
  };
  const b: Script = ({ emit }) => {
    emit("assistant.turn_start", { turnId: "t" });
    emit("assistant.message", { content: "B-DONE", messageId: "m2" });
    emit("session.idle");
  };
  const copilot = fakeCopilot([a, b]);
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
  const record = await (await engine.startRun("w", {})).done;
  expect(record.error).toBeUndefined();
  expect(record.outputs.b).toBe("B-DONE");
  const second = copilot.sessions[1]!.prompts[0]!;
  expect(copilot.sessions[0]!.prompts[0]).not.toContain("Earlier context");
  expect(second).toContain("Plan it.");
  expect(second).toContain("Planning.");
  expect(second).toContain("PLAN-OUT");
  expect(second).toContain("Output received.");
  expect(second.indexOf("Plan it.")).toBeLessThan(second.indexOf('# Start of Step "b"'));
  expect(second).toContain("Build it.");
});

it("refuses a bound whose Steps use different Providers, naming the bound and the Providers", () => {
  const problems = problemsOf(flow(on("anthropic"), on("copilot"), "name: Plan, "));
  const mixed = problems.filter((p) => p.rule === "invalid-context-bound");
  expect(mixed).toHaveLength(1);
  expect(mixed[0]!.message).toBe(
    'Context Bound "Plan" mixes Providers (anthropic, copilot): every Step in a bound must use the same Provider',
  );
});

it("accepts a bound whose Steps share a Provider", () => {
  expect(problemsOf(flow(on("anthropic"), on("anthropic", "other")))).toEqual([]);
});

it("warns on a model change inside a bound, on the Step that changes it", () => {
  expect(warningsOf(flow(on("anthropic"), on("anthropic", "other")))).toEqual([
    {
      step: "b",
      message: "Different model from the previous Step in this Context Bound: it re-reads the whole context.",
    },
  ]);
});

it("stays quiet when the Provider and model match, or the Steps are in no bound", () => {
  expect(warningsOf(same("anthropic"))).toEqual([]);
  const unbound = flow(on("anthropic"), on("anthropic", "other")).replace(/contextBounds:[\s\S]*/, "");
  expect(warningsOf(unbound)).toEqual([]);
});
