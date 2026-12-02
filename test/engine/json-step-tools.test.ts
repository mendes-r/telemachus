import { AIMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const WORKFLOW = `
name: Extract
steps:
  - id: a
    instruction: Extract the title.
    model: { name: m }
    skills: { available: [review] }
    output:
      type: json
      schema:
        type: object
        properties: { title: { type: string } }
        required: [title]
`;

const usage = (i: number, o: number) => ({ input_tokens: i, output_tokens: o, total_tokens: i + o });

it("a JSON-output Step runs the tool loop with its declared tools, then returns the structured output with real usage", async () => {
  ws = createFixtureWorkspace({
    ".claude/skills/review/SKILL.md": "---\nname: review\ndescription: Reviews\n---\nREVIEW-BODY\n",
    ".telemachus/workflows/x.yaml": WORKFLOW,
  });
  const model = new ScriptedChatModel([
    new AIMessage({
      content: "",
      tool_calls: [{ name: "load_skill", args: { name: "review" }, id: "1" }],
      usage_metadata: usage(100, 10),
    }),
    new AIMessage({
      content: "",
      tool_calls: [{ name: "extract", args: { title: "Hello" }, id: "2" }],
      usage_metadata: usage(200, 20),
    }),
  ]);
  const engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => model,
    pricing: { m: { inputPerMTok: 1, outputPerMTok: 1 } },
  });
  const record = await (await engine.startRun("x", {})).done;

  expect(record.error).toBeUndefined();
  expect(model.calls[0].tools).toEqual(expect.arrayContaining(["load_skill", "extract"]));
  expect(String(model.calls[1].messages.at(-1)!.content)).toContain("REVIEW-BODY");
  expect(JSON.parse(record.outputs.a)).toEqual({ title: "Hello" });
  expect(record.measurements.steps.a).toMatchObject({ inputTokens: 300, outputTokens: 30 });
  expect(record.measurements.steps.a.costUsd).toBeGreaterThan(0);
});
