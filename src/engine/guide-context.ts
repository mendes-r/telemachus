/** What the Guide is told, with each question, about what the Designer is working on. */
import { stringify } from "yaml";
import { z } from "zod";
import type { McpServerResource } from "./mcp.js";
import type { SkillResource } from "./resources.js";

/** The Workflow open in the editor, as the browser holds it. The draft may be unsaved, so it can't be read from disk. */
export const OpenWorkflowSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("none") }),
  z.object({ state: z.literal("invalid-file"), id: z.string(), problems: z.array(z.string()) }),
  z.object({
    state: z.literal("open"),
    id: z.string(),
    /** Not checked against the Workflow schema: a half-made edit is what the Designer may be asking about. */
    draft: z.record(z.string(), z.unknown()),
    unsaved: z.boolean(),
    /** Whether the file as it is now has been checked: not yet, yes, or the check failed. */
    check: z.enum(["pending", "done", "failed"]),
    /** The problems the editor lists. A `detail` can hold a secret, so only whether there is one is used. */
    problems: z.array(z.object({ rule: z.string(), message: z.string(), detail: z.string().optional() })),
  }),
]);

export type OpenWorkflow = z.infer<typeof OpenWorkflowSchema>;

const list = (items: string[]) => items.map((item) => `- ${item}`).join("\n");

/** A problem as the model may read it: without its `detail` (see `WorkflowProblem`). */
const forModel = ({ message, detail }: { message: string; detail?: string }) =>
  detail ? `${message} (the editor says why)` : message;

function describeOpen(open: OpenWorkflow): string {
  if (open.state === "none") return "No Workflow is open.";
  if (open.state === "invalid-file")
    return `The Workflow "${open.id}" is open, but its file is not a valid Workflow, so the editor can't show or edit it: it has to be fixed in the file. The problems the editor lists:
${list(open.problems)}`;
  // Where the canvas draws each Step says nothing about the Workflow.
  const { layout: _layout, ...draft } = open.draft;
  return `The Workflow "${open.id}" is open. This is its draft as the editor holds it now:

\`\`\`yaml
${stringify(draft)}\`\`\`

${describeProblems(open)}`;
}

function describeProblems({ check, problems, unsaved }: Extract<OpenWorkflow, { state: "open" }>): string {
  // No list then: what the editor still shows may be from before the last Save.
  if (check === "pending")
    return "The Workflow has not yet been checked for problems, so you don't know whether it has any. A later question may find the check finished.";
  if (check === "failed")
    return "The editor couldn't check this Workflow for problems, so you don't know whether it has any.";
  const found = problems.length
    ? `The problems the editor lists:\n${list(problems.map(forModel))}`
    : "The editor lists no problems.";
  const caveat = unsaved
    ? "\n\nThe draft has unsaved edits. The problems were found in the file as last saved, so they don't reflect those edits until the Designer saves."
    : "";
  return found + caveat;
}

/** The Workspace's skills and MCP servers. Only names and descriptions of what is here reach the model. */
export interface GuideResources {
  skills: Pick<SkillResource, "name" | "description">[];
  mcpServers: Pick<McpServerResource, "name" | "status" | "tools">[];
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const named = (name: string, description: string) => (description.trim() ? `${name}: ${oneLine(description)}` : name);
/** Identical copies of a skill in two places are one entry. */
const listOrNone = (items: string[]) => (items.length ? list([...new Set(items)]) : "- none");

function describeResources({ skills, mcpServers }: GuideResources): string {
  const tools = mcpServers.flatMap((server) =>
    server.status === "available"
      ? server.tools.map((tool) => named(`tool "${tool.name}" of MCP server "${server.name}"`, tool.description))
      : // Not its reason, which can quote its configuration.
        [`MCP server "${server.name}": its tools are unknown (${server.status})`],
  );
  return `Skills:
${listOrNone(skills.map((s) => named(s.name, s.description)))}

MCP tools:
${listOrNone(tools)}`;
}

export function guideContext(open: OpenWorkflow, resources: GuideResources): string {
  return `## What the Designer has open

${describeOpen(open)}

## Skills and MCP tools in the Designer's Workspace

${describeResources(resources)}`;
}
