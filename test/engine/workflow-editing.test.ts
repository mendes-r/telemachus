import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openEngine, type Engine, type WorkflowEntry } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

const KEY = { ANTHROPIC_API_KEY: "k" };
let ws: FixtureWorkspace;
let engine: Engine | undefined;
afterEach(async () => {
  await engine?.close();
  engine = undefined;
  ws?.cleanup();
});

const start = async (files: Record<string, string> = {}) => {
  ws = createFixtureWorkspace(files);
  engine = await openEngine({ workspaceDir: ws.dir, chatModelFactory: () => new ScriptedChatModel([]), env: KEY });
  return engine;
};
const file = (id: string) => join(ws.dir, `.telemachus/workflows/${id}.yaml`);

const PROFILES = "profiles:\n  - { name: Opus, provider: anthropic, model: claude-opus-4 }\n";

const TWO_STEPS = `name: Review
steps:
  - id: draft
    instruction: Write a draft.
    model:
      name: claude-sonnet-4-5
  - id: polish
    instruction: Polish the draft.
    model:
      name: claude-sonnet-4-5
transitions:
  - from: draft
    to: polish
`;

describe("creating, saving and deleting Workflows", () => {
  it("creates a valid starter Workflow from a name", async () => {
    const e = await start({ ".telemachus/model-profiles.yaml": PROFILES });
    const entry = await e.createWorkflow("Release notes");
    expect(entry).toMatchObject({ id: "release-notes", valid: true, workflow: { name: "Release notes" } });
    expect(entry.workflow!.steps).toHaveLength(1);
    expect((await e.workflows()).map((w) => w.id)).toEqual(["release-notes"]);
  });

  it("gives a second Workflow with the same name its own file", async () => {
    const e = await start();
    await e.createWorkflow("Notes");
    expect((await e.createWorkflow("Notes")).id).toBe("notes-2");
  });

  it("saves an edited Workflow to its file and reads it back", async () => {
    const e = await start({
      ".telemachus/workflows/review.yaml": TWO_STEPS,
      ".telemachus/model-profiles.yaml": PROFILES,
    });
    const loaded = (await e.workflows())[0]!.workflow!;
    loaded.steps[1]!.instruction = "Polish hard.";
    loaded.steps[1]!.model = "Opus";
    loaded.steps.push({ ...loaded.steps[0]!, id: "ship", instruction: "Ship it." });
    loaded.transitions.push({ from: "polish", to: "ship" });
    const saved = await e.saveWorkflow("review", loaded);
    expect(saved.valid).toBe(true);
    const again = (await e.workflows())[0]!.workflow!;
    expect(again.steps.map((s) => s.id)).toEqual(["draft", "polish", "ship"]);
    expect(again.steps[1]).toMatchObject({ instruction: "Polish hard.", model: "Opus" });
    expect(again.transitions).toHaveLength(2);
  });

  it("leaves the file byte-for-byte alone when an unchanged Workflow is saved", async () => {
    const hand = `# my notes\nname: Review\nsteps:\n- {id: a, instruction: Do it, model: Opus}\n`;
    const e = await start({ ".telemachus/model-profiles.yaml": PROFILES, ".telemachus/workflows/review.yaml": hand });
    await e.saveWorkflow("review", (await e.workflows())[0]!.workflow!);
    expect(readFileSync(file("review"), "utf8")).toBe(hand);
  });

  it("writes a readable file without defaulted noise", async () => {
    const e = await start();
    await e.createWorkflow("Plain");
    const text = readFileSync(file("plain"), "utf8");
    expect(text).not.toMatch(/mcpTools|maxAttempts|maxTurns/);
    await e.saveWorkflow("plain", (await e.workflows())[0]!.workflow!);
    expect(readFileSync(file("plain"), "utf8")).toBe(text);
  });

  it("saves an invalid Workflow and reports its problems", async () => {
    const e = await start({ ".telemachus/workflows/review.yaml": TWO_STEPS });
    const wf = (await e.workflows())[0]!.workflow!;
    wf.transitions.push({ from: "polish", to: "nowhere" });
    const saved = await e.saveWorkflow("review", wf);
    expect(saved.valid).toBe(false);
    expect(saved.issues?.some((i) => i.rule === "unknown-step")).toBe(true);
    expect(readFileSync(file("review"), "utf8")).toContain("nowhere");
  });

  it("keeps Step positions chosen on the canvas", async () => {
    const e = await start({ ".telemachus/workflows/review.yaml": TWO_STEPS });
    const wf = (await e.workflows())[0]!.workflow!;
    wf.layout = { draft: { x: 10, y: 20 } };
    await e.saveWorkflow("review", wf);
    expect((await e.workflows())[0]!.workflow!.layout).toEqual({ draft: { x: 10, y: 20 } });
  });

  it("deletes a Workflow's file", async () => {
    const e = await start({ ".telemachus/workflows/review.yaml": TWO_STEPS });
    await e.deleteWorkflow("review");
    expect(existsSync(file("review"))).toBe(false);
    expect(await e.workflows()).toEqual([]);
  });

  it("refuses Workflow ids that could leave the workflows directory", async () => {
    const e = await start();
    await expect(e.saveWorkflow("../evil", {})).rejects.toMatchObject({ code: "unknown-workflow" });
    await expect(e.deleteWorkflow("nope")).rejects.toMatchObject({ code: "unknown-workflow" });
  });
});

describe("hand edits", () => {
  it("publishes the Workflow list when a file is edited or added by hand", async () => {
    const e = await start({ ".telemachus/workflows/review.yaml": TWO_STEPS });
    let latest: WorkflowEntry[] = [];
    e.onWorkflowsChange((l) => (latest = l));
    const until = async (pred: () => boolean) => {
      const end = Date.now() + 8000;
      while (!pred()) {
        if (Date.now() > end) throw new Error("timed out");
        await new Promise((r) => setTimeout(r, 25));
      }
    };
    mkdirSync(dirname(file("x")), { recursive: true });
    writeFileSync(file("review"), TWO_STEPS.replace("Polish the draft.", "Edited in the IDE."));
    await until(() => latest[0]?.workflow?.steps[1]?.instruction === "Edited in the IDE.");
    writeFileSync(file("other"), TWO_STEPS.replace("Review", "Other"));
    await until(() => latest.some((w) => w.id === "other"));
  });
});
