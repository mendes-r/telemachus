import { AIMessage, ToolMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { openEngine, type RunEvent } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel, type ScriptItem } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const skill = (name: string, body: string) => `---\nname: ${name}\ndescription: Does ${name}\n---\n${body}\n`;

const workflow = (skills: string) => `
name: Skilled
steps:
  - id: work
    instruction: Do the work.
    model: { name: test-model }
${skills}
`;

async function setup(skillsYaml: string, script: ScriptItem[]) {
  ws = createFixtureWorkspace({
    ".claude/skills/planning/SKILL.md": skill("planning", "PLANNING-BODY"),
    ".claude/skills/review/SKILL.md": skill("review", "REVIEW-BODY"),
    ".claude/skills/secret/SKILL.md": skill("secret", "SECRET-BODY"),
    ".telemachus/workflows/skilled.yaml": workflow(skillsYaml),
  });
  const model = new ScriptedChatModel(script);
  const engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => model,
  });
  return { model, engine };
}

const text = (m: unknown) => String((m as { content: unknown }).content);
const load = (name: string, id = "c1") =>
  new AIMessage({ content: "", tool_calls: [{ name: "load_skill", args: { name }, id }] });

it("loads Required Skills into the Step's context before its first model call", async () => {
  const { model, engine } = await setup("    skills: { required: [planning] }", [new AIMessage("done")]);
  const record = await (await engine.startRun("skilled", {})).done;

  expect(record.status).toBe("succeeded");
  expect(text(model.calls[0]!.messages[0])).toContain("PLANNING-BODY");
  expect(text(model.calls[0]!.messages[0])).not.toContain("REVIEW-BODY");
  expect(record.events).toContainEqual({
    type: "skill-loaded",
    step: "work",
    skill: "planning",
    how: "required",
    at: expect.any(String),
  });
});

it("tells the model only about Available Skills and lets it load them on demand", async () => {
  const { model, engine } = await setup("    skills: { available: [review] }", [load("review"), new AIMessage("done")]);
  const record = await (await engine.startRun("skilled", {})).done;

  expect(record.status).toBe("succeeded");
  const first = model.calls[0]!;
  expect(first.tools).toEqual(["load_skill"]);
  expect(text(first.messages[0])).toContain("review");
  expect(text(first.messages[0])).not.toContain("planning");
  expect(text(first.messages[0])).not.toContain("REVIEW-BODY"); // not loaded until asked
  const reply = model.calls[1]!.messages.at(-1) as ToolMessage;
  expect(reply).toBeInstanceOf(ToolMessage);
  expect(text(reply)).toContain("REVIEW-BODY");
  expect(record.events).toContainEqual({
    type: "skill-loaded",
    step: "work",
    skill: "review",
    how: "on-demand",
    at: expect.any(String),
  });
  expect(record.outputs.work).toBe("done");
});

it("refuses to load a skill the Step did not declare, even if it exists in the Workspace", async () => {
  const { model, engine } = await setup("    skills: { available: [review] }", [
    load("secret", "a"),
    load("nonexistent", "b"),
    new AIMessage("done"),
  ]);
  const record = await (await engine.startRun("skilled", {})).done;

  expect(record.status).toBe("succeeded");
  const replies = model.calls[2]!.messages.filter((m): m is ToolMessage => m instanceof ToolMessage);
  expect(replies).toHaveLength(2);
  for (const r of replies) {
    expect(text(r)).toMatch(/not available/i);
    expect(text(r)).not.toContain("SECRET-BODY");
  }
  expect(record.events.filter((e: RunEvent) => e.type === "skill-loaded")).toEqual([]);
  expect(record.events).toContainEqual({
    type: "skill-refused",
    step: "work",
    skill: "secret",
    at: expect.any(String),
  });
});

it("does not offer a skill-loading tool to a Step with no Available Skills", async () => {
  const { model, engine } = await setup("", [new AIMessage("done")]);
  await (
    await engine.startRun("skilled", {})
  ).done;
  expect(model.calls[0]!.tools).toEqual([]);
});

it("rejects a Run whose Step names a skill that is not in the Inventory", async () => {
  const { engine } = await setup("    skills: { required: [ghost] }", [new AIMessage("done")]);
  await expect(engine.startRun("skilled", {})).rejects.toMatchObject({ code: "invalid-workflow" });
});

it("answers a request for a Required Skill with a reminder, not a refusal", async () => {
  const { model, engine } = await setup("    skills: { required: [planning] }", [
    load("planning"),
    new AIMessage("done"),
  ]);
  const record = await (await engine.startRun("skilled", {})).done;

  expect(record.events.filter((e: RunEvent) => e.type === "skill-refused")).toEqual([]);
  expect(text(model.calls[1]!.messages.at(-1))).toMatch(/already loaded/);
});
