import type { McpServerResource } from "./mcp.js";
import { isSubscription, type Workflow } from "./workflow-schema.js";

export type ProblemRule =
  | "duplicate-step"
  | "missing-instruction"
  | "unknown-step"
  | "duplicate-transition"
  | "guard-without-schema"
  | "unreachable-step"
  | "loop-without-exit"
  | "branch-without-next"
  | "invalid-read"
  | "invalid-input"
  | "unknown-skill"
  | "unknown-mcp-server"
  | "mcp-needs-setup"
  | "mcp-server-unavailable"
  | "unknown-mcp-tool"
  | "unavailable-provider"
  | "provider-signed-out"
  | "invalid-file";

/** A problem with a Workflow, tied to the Step, Transition or Run Input it concerns. */
export interface WorkflowProblem {
  rule: ProblemRule;
  message: string;
  step?: string;
  transition?: { from: string; to: string };
  input?: string;
}

export interface ValidationResult {
  valid: boolean;
  problems: WorkflowProblem[];
}

/** What a Workflow's references are checked against. Omit to check only the Workflow itself. */
export interface ValidationInventory {
  skills: string[];
  /** Subscription Providers that have a host adapter. */
  hosts?: string[];
  /** Why a subscription Provider's login can't be used, by Provider. */
  signInProblems?: Record<string, string>;
  /** `tools` is undefined when the server was not started: its tools are then checked when a Run starts it. */
  mcpServers: (Omit<McpServerResource, "tools"> & { tools?: McpServerResource["tools"] })[];
}

const INPUT_NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/** Checks everything about a Workflow that can be known before it runs. Pure: never starts anything. */
export function validateWorkflow(wf: Workflow, inventory?: ValidationInventory): WorkflowProblem[] {
  const problems: WorkflowProblem[] = [];
  const add = (p: WorkflowProblem) => problems.push(p);

  const seenInputs = new Set<string>();
  for (const input of wf.inputs) {
    if (!INPUT_NAME.test(input.name))
      add({
        rule: "invalid-input",
        input: input.name,
        message: `Input "${input.name}" must start with a letter or underscore and use only letters, digits, "_" and "-"`,
      });
    if (seenInputs.has(input.name))
      add({ rule: "invalid-input", input: input.name, message: `Duplicate input "${input.name}"` });
    seenInputs.add(input.name);
  }

  const ids = new Set<string>();
  for (const step of wf.steps) {
    if (ids.has(step.id)) add({ rule: "duplicate-step", step: step.id, message: `Duplicate step id "${step.id}"` });
    ids.add(step.id);
    if (step.instruction.trim() === "")
      add({
        rule: "missing-instruction",
        step: step.id,
        message: `Step "${step.id}" has no instruction: write what it should do`,
      });
  }

  const out = new Map<string, string[]>();
  for (const t of wf.transitions) {
    const transition = { from: t.from, to: t.to };
    for (const side of ["from", "to"] as const)
      if (!ids.has(t[side]))
        add({
          rule: "unknown-step",
          transition,
          message: `Unknown step "${t[side]}" in Transition ${t.from} -> ${t.to}`,
        });
    const source = wf.steps.find((s) => s.id === t.from);
    if (t.guard?.type === "output-schema" && source && source.output.type !== "json")
      add({
        rule: "guard-without-schema",
        transition,
        message: `Step "${t.from}" must declare a json Output schema for an output-schema Guard (Transition ${t.from} -> ${t.to})`,
      });
    const targets = out.get(t.from) ?? [];
    if (targets.includes(t.to))
      add({ rule: "duplicate-transition", transition, message: `Duplicate Transition from "${t.from}" to "${t.to}"` });
    out.set(t.from, [...targets, t.to]);
  }

  const reach = (from: string) => {
    const seen = new Set<string>();
    const todo = [from];
    for (let id = todo.pop(); id !== undefined; id = todo.pop())
      for (const n of out.get(id) ?? []) {
        if (seen.has(n)) continue;
        seen.add(n);
        todo.push(n);
      }
    return seen;
  };
  const fromFirst = reach(wf.steps[0]!.id);
  fromFirst.add(wf.steps[0]!.id);
  for (const step of wf.steps) {
    if (!fromFirst.has(step.id))
      add({
        rule: "unreachable-step",
        step: step.id,
        message: `Step "${step.id}" is not reachable by Transitions from the first Step`,
      });
    else if (![step.id, ...reach(step.id)].some((id) => (out.get(id) ?? []).length === 0))
      add({
        rule: "loop-without-exit",
        step: step.id,
        message: `Step "${step.id}" is in a loop with no exit: no path leads to a Step that ends the Run`,
      });
    if ((out.get(step.id) ?? []).length > 1) {
      const props =
        step.output.type === "json"
          ? (step.output.schema as { properties?: Record<string, unknown> }).properties
          : undefined;
      if (!props || !("next" in props))
        add({
          rule: "branch-without-next",
          step: step.id,
          message: `Step "${step.id}" has several outgoing Transitions, so its Output must be JSON whose schema includes "next"`,
        });
    }
    for (const r of step.reads) {
      if (!ids.has(r))
        add({ rule: "invalid-read", step: step.id, message: `Step "${step.id}" reads unknown step "${r}"` });
      else if (r === step.id || !reach(r).has(step.id))
        add({
          rule: "invalid-read",
          step: step.id,
          message: `Step "${step.id}" reads "${r}", which does not run before it`,
        });
    }
  }

  if (inventory) {
    const skills = new Set(inventory.skills);
    const servers = new Map(inventory.mcpServers.map((s) => [s.name, s]));
    const hosts = new Set(inventory.hosts);
    for (const step of wf.steps) {
      for (const provider of new Set([step.model.provider, ...step.evals.map((e) => e.model.provider)])) {
        if (!isSubscription(provider)) continue;
        const problem = inventory.signInProblems?.[provider];
        if (!hosts.has(provider))
          add({
            rule: "unavailable-provider",
            step: step.id,
            message: `Step "${step.id}" uses Provider "${provider}", which is not available yet`,
          });
        else if (problem)
          add({
            rule: "provider-signed-out",
            step: step.id,
            message: `Step "${step.id}" uses Provider "${provider}": ${problem}`,
          });
      }
      for (const name of [...step.skills.required, ...step.skills.available])
        if (!skills.has(name))
          add({
            rule: "unknown-skill",
            step: step.id,
            message: `Step "${step.id}" uses skill "${name}", which is not in the Inventory`,
          });
      for (const { server, tool } of step.mcpTools) {
        const found = servers.get(server);
        if (!found)
          add({
            rule: "unknown-mcp-server",
            step: step.id,
            message: `Step "${step.id}" uses MCP server "${server}", which is not defined in this Workspace`,
          });
        else if (found.status === "needs-setup")
          add({
            rule: "mcp-needs-setup",
            step: step.id,
            message: `Step "${step.id}" uses MCP server "${server}", which needs setup${found.reason ? `: ${found.reason}` : ""}`,
          });
        else if (found.status !== "available")
          add({
            rule: "mcp-server-unavailable",
            step: step.id,
            message: `Step "${step.id}" uses MCP server "${server}", which is ${found.status}${found.reason ? `: ${found.reason}` : ""}`,
          });
        else if (found.tools && !found.tools.some((t) => t.name === tool))
          add({
            rule: "unknown-mcp-tool",
            step: step.id,
            message: `Step "${step.id}" uses MCP tool "${tool}", which server "${server}" does not offer`,
          });
      }
    }
  }
  return problems;
}
