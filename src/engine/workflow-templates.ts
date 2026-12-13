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

async function readTemplate(id: string): Promise<WorkflowTemplate> {
  const { description, workflow } = FileSchema.parse(parse(await readFile(templateFile(id), "utf8")));
  return { id, name: workflow.name, description, workflow };
}

export async function listWorkflowTemplates(): Promise<WorkflowTemplate[]> {
  return Promise.all(SHIPPED_IDS.map(readTemplate));
}

/** A copy of a Workflow Template's Workflow, every Step on `model`. Throws EngineError for an unknown id. */
export async function copyOfWorkflowTemplate(id: string, model: string): Promise<Workflow> {
  const known = SHIPPED_IDS.find((shipped) => shipped === id);
  if (!known) throw new EngineError("unknown-workflow-template", `No Workflow Template "${id}"`);
  const { workflow } = await readTemplate(known);
  return { ...workflow, steps: workflow.steps.map((s) => ({ ...s, model })) };
}
