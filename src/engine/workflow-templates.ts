import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { parse } from "yaml";
import { z } from "zod";
import { EngineError } from "./runs.js";
import { WorkflowSchema, type Workflow } from "./workflow-schema.js";

/** A ready-made Workflow shipped with Telemachus, as the editor lists it. The citation stays in the file. */
export interface WorkflowTemplate {
  id: string;
  name: string;
  /** When to use it. */
  description: string;
  workflow: Workflow;
}

/** The shipped Workflow Templates, in the order they are offered. */
const SHIPPED_IDS = ["sequential-pipeline", "review-loop", "router"] as const;

const FileSchema = z.object({ description: z.string(), source: z.string(), workflow: WorkflowSchema });

/** The build copies `shipped/` to the top of `dist`, and this code may end up there or one folder below. */
function templateFile(id: string): URL {
  const places = ["./shipped/", "./", "../"].map(
    (dir) => new URL(`${dir}workflow-templates/${id}.yaml`, import.meta.url),
  );
  return places.find((place) => existsSync(place)) ?? places[0]!;
}

export async function listWorkflowTemplates(): Promise<WorkflowTemplate[]> {
  return Promise.all(
    SHIPPED_IDS.map(async (id) => {
      const { description, workflow } = FileSchema.parse(parse(await readFile(templateFile(id), "utf8")));
      return { id, name: workflow.name, description, workflow };
    }),
  );
}

/** A copy of a Workflow Template's Workflow, every Step on `model`. Throws EngineError for an unknown id. */
export async function copyOfWorkflowTemplate(id: string, model: string): Promise<Workflow> {
  const found = (await listWorkflowTemplates()).find((t) => t.id === id);
  if (!found) throw new EngineError("unknown-workflow-template", `No Workflow Template "${id}"`);
  return { ...found.workflow, steps: found.workflow.steps.map((s) => ({ ...s, model })) };
}
