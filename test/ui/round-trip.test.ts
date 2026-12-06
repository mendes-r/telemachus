import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { saveWorkflow } from "../../src/engine/workflows.js";
import {
  EvalSchema,
  FileAccessSchema,
  GuardSchema,
  McpToolRefSchema,
  RunInputSchema,
  StepSchema,
  TransitionSchema,
  WorkflowSchema,
  type Workflow,
} from "../../src/engine/workflow-schema.js";
import * as form from "../../src/ui/editor/form-state.js";
import { PANEL_FIELDS } from "../../src/ui/editor/form-state.js";

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

describe("panels cover the Workflow schema", () => {
  const keys = (s: { shape: Record<string, unknown> }) => Object.keys(s.shape).sort();
  it("lists every Workflow, Step, Transition, Run Input, Eval and file-access field", () => {
    expect([...PANEL_FIELDS.workflow].sort()).toEqual(keys(WorkflowSchema));
    expect([...PANEL_FIELDS.step].sort()).toEqual(keys(StepSchema));
    expect([...PANEL_FIELDS.transition].sort()).toEqual(keys(TransitionSchema));
    expect([...PANEL_FIELDS.input].sort()).toEqual(keys(RunInputSchema));
    expect([...PANEL_FIELDS.files].sort()).toEqual(keys(FileAccessSchema));
    expect([...PANEL_FIELDS.mcpTool].sort()).toEqual(keys(McpToolRefSchema));
    const judge = EvalSchema.options[0];
    expect([...PANEL_FIELDS.eval].sort()).toEqual(keys(judge));
    expect(GuardSchema.options.map((o) => o.shape.type.value).sort()).toEqual([...PANEL_FIELDS.guards].sort());
  });
});

describe("panel edits round-trip through the Workflow file", () => {
  it("saves and reloads a Workflow using every field unchanged", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tm-rt-"));
    dirs.push(dir);
    let w: Workflow = WorkflowSchema.parse({
      name: "Full",
      steps: [
        { id: "a", instruction: "A", model: { name: "m" } },
        { id: "b", instruction: "B", model: { name: "m" } },
      ],
      transitions: [{ from: "a", to: "b" }],
      layout: { a: { x: 0, y: 0 }, b: { x: 300, y: 0 } },
    });
    w = form.addInput(w);
    w = form.patchInput(w, 0, { name: "topic", type: "boolean", description: "Why", required: false });
    w = form.patchStep(w, "b", {
      model: { provider: "ollama", name: "llama" },
      maxAttempts: 7,
      maxTurns: 40,
      onExhausted: "pause",
      shell: true,
    });
    w = form.toggleSkill(w, "b", "required", "lint", true);
    w = form.toggleSkill(w, "b", "available", "deploy", true);
    w = form.toggleMcpTool(w, "b", { server: "git", tool: "log" }, true);
    w = form.setFiles(w, "b", { write: true, paths: ["src/**", "docs/*.md"] });
    w = form.toggleRead(w, "b", "a", true);
    const schema = form.parseJsonSchemaText('{"type":"object","properties":{"x":{"type":"string"}}}');
    if (!schema.ok) throw new Error("bad schema");
    w = form.patchStep(w, "a", { output: { type: "json", schema: schema.schema } });
    w = form.addEval(w, "b");
    w = form.patchEval(w, "b", "eval-1", { rubric: "Kind?", model: { provider: "openai", name: "gpt" } });
    w = form.setGuard(w, "a", "b", { type: "operator-approval" });

    const saved = await saveWorkflow(dir, "full", w);
    expect(saved.valid).toBe(true);
    expect(saved.workflow).toEqual(w);

    const unlimited = await saveWorkflow(dir, "full", form.setUnlimitedTurns(saved.workflow!, "b", true));
    expect(unlimited.workflow?.steps[1]?.maxTurns).toBe("unlimited");
    expect(readFileSync(join(dir, unlimited.file!), "utf8")).toContain("maxTurns: unlimited");

    // Removing optional pieces again reloads unchanged too.
    let plain = form.setGuard(saved.workflow!, "a", "b", undefined);
    plain = form.setFiles(plain, "b", undefined);
    const again = await saveWorkflow(dir, "full", plain);
    expect(again.workflow).toEqual(plain);
  });
});
