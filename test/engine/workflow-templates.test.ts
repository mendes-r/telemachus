import { AIMessage, AIMessageChunk } from "@langchain/core/messages";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openEngine, type Engine } from "../../src/engine/index.js";
import { transitionWarnings, workflowWarnings } from "../../src/engine/validation.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
let engine: Engine | undefined;
afterEach(async () => {
  await engine?.close();
  engine = undefined;
  ws?.cleanup();
});

const PROFILES = "default: Opus\nprofiles:\n  - { name: Opus, provider: anthropic, model: claude-opus-4 }\n";
const start = async (files: Record<string, string> = {}, model = new ScriptedChatModel([])) => {
  ws = createFixtureWorkspace(files);
  engine = await openEngine({
    workspaceDir: ws.dir,
    chatModelFactory: () => model,
    env: { ANTHROPIC_API_KEY: "k" },
  });
  return engine;
};
const dir = () => join(ws.dir, ".telemachus/workflows");
const file = (id: string) => join(dir(), `${id}.yaml`);

describe("Workflow Templates", () => {
  it("lists the three shipped Workflow Templates without their citation", async () => {
    const e = await start();
    const list = await e.listWorkflowTemplates();
    expect(list.map((t) => t.id)).toEqual(["sequential-pipeline", "review-loop", "router"]);
    expect(list.map((t) => t.name)).toEqual(["Sequential pipeline", "Review loop", "Router"]);
    for (const t of list) {
      expect(t.description.length).toBeGreaterThan(10);
      expect(t.workflow.steps.length).toBeGreaterThan(1);
      expect(t).not.toHaveProperty("source");
      expect(JSON.stringify(t)).not.toMatch(/Dibia/);
    }
  });

  it.each(["sequential-pipeline", "review-loop", "router"])(
    "creates %s as a valid Workflow on the default Model Profile with no skills or MCP tools",
    async (template) => {
      const e = await start({ ".telemachus/model-profiles.yaml": PROFILES });
      const entry = await e.createWorkflow("Mine", { template });
      expect(entry.problems).toBeUndefined();
      expect(entry.valid).toBe(true);
      expect(workflowWarnings(entry.workflow!, (await e.modelProfiles()).profiles)).toEqual([]);
      expect(transitionWarnings(entry.workflow!)).toEqual([]);
      for (const s of entry.workflow!.steps) {
        expect(s.model).toBe("Opus");
        expect(s.skills).toEqual({ required: [], available: [] });
        expect(s.mcpTools).toEqual([]);
        expect(s.instruction.length).toBeGreaterThan(20);
      }
      expect(entry.workflow!.inputs).toHaveLength(1);
      expect(Object.keys(entry.workflow!.layout ?? {})).toHaveLength(entry.workflow!.steps.length);
      expect(readFileSync(file("mine"), "utf8")).not.toMatch(/Dibia|source:|Use (for|when)/);
    },
  );

  it("shapes the Review loop as a verdict-driven loop with approval before finish", async () => {
    const e = await start();
    const wf = (await e.createWorkflow("Loop", { template: "review-loop" })).workflow!;
    expect(wf.steps.map((s) => s.id)).toEqual(["draft", "review", "finish"]);
    expect(wf.steps[1]!.decidedBy).toBe("verdict");
    expect(wf.transitions).toContainEqual({
      from: "review",
      to: "draft",
      when: ["revise"],
      handsOn: ["feedback"],
    });
    expect(wf.transitions).toContainEqual({
      from: "review",
      to: "finish",
      when: ["pass"],
      handsOn: ["draft"],
      guard: { type: "operator-approval" },
    });
  });

  it("has the Review loop's `draft` remember its draft, given only the feedback, and hands the draft on to `finish`", async () => {
    const review = (args: Record<string, unknown>) =>
      new AIMessageChunk({ content: "", tool_calls: [{ name: "extract", args, id: "t" }] });
    const model = new ScriptedChatModel([
      new AIMessage("FIRST-DRAFT"),
      review({ verdict: "revise", draft: "FIRST-DRAFT", feedback: "FIRST-FEEDBACK" }),
      new AIMessage("SECOND-DRAFT"),
      review({ verdict: "pass", draft: "SECOND-DRAFT", feedback: "PASS-FEEDBACK" }),
      new AIMessage("FINAL"),
    ]);
    const e = await start({ ".telemachus/model-profiles.yaml": PROFILES }, model);
    await e.createWorkflow("Loop", { template: "review-loop" });
    const paused = await (await e.startRun("loop", { brief: "BRIEF" })).done;
    const run = await (await e.approveRun(paused.id)).done;
    expect(run.error).toBeUndefined();
    expect(run.status).toBe("succeeded");

    const given = (call: number) => model.calls[call]!.messages.map((m) => String(m.content)).join("\n");
    const revising = given(2);
    // Once: its own, from its earlier Visit, and not the reviewer's copy as well.
    expect(revising.split("FIRST-DRAFT")).toHaveLength(2);
    expect(revising).toContain("FIRST-FEEDBACK");
    const finishing = given(4);
    expect(finishing).toContain("SECOND-DRAFT");
    expect(finishing).not.toContain("PASS-FEEDBACK");
  });

  it("takes the Workflow Template's name for a blank name, and suffixes a taken one", async () => {
    const e = await start();
    const first = await e.createWorkflow("  ", { template: "router" });
    expect(first).toMatchObject({ id: "router", workflow: { name: "Router" } });
    expect((await e.createWorkflow("", { template: "router" })).id).toBe("router-2");
  });

  it("refuses an unknown Workflow Template and writes nothing", async () => {
    const e = await start();
    await expect(e.createWorkflow("X", { template: "nope" })).rejects.toMatchObject({
      code: "unknown-workflow-template",
    });
    expect(existsSync(dir()) ? readdirSync(dir()) : []).toEqual([]);
  });

  it("still creates one placeholder Step without a Workflow Template", async () => {
    const e = await start();
    expect((await e.createWorkflow("Plain")).workflow!.steps).toHaveLength(1);
  });
});
