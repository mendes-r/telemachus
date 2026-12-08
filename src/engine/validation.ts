import type { McpServerResource } from "./mcp.js";
import { type Workflow } from "./workflow-schema.js";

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
  | "provider-unusable"
  | "invalid-file"
  | "invalid-context-bound";

/** A problem with a Workflow, tied to the Step, Transition or Run Input it concerns. */
export interface WorkflowProblem {
  rule: ProblemRule;
  /** What is wrong, in Telemachus's words and the Workflow's names. This much may be sent to a model. */
  message: string;
  /**
   * What explains it, taken from `.mcp.json`, `.env` or another program's error output, any of which can hold a
   * secret. The Designer reads it after `message`. It is never sent to a model, so it is never written into `message`.
   */
  detail?: string;
  step?: string;
  transition?: { from: string; to: string };
  input?: string;
}

/** All of a problem, for a person to read. */
export const problemText = ({ message, detail }: { message: string; detail?: string }) =>
  detail ? `${message}: ${detail}` : message;

export interface ValidationResult {
  valid: boolean;
  problems: WorkflowProblem[];
}

/** What a Workflow's references are checked against. Omit to check only the Workflow itself. */
export interface ValidationInventory {
  skills: string[];
  /** Why a Provider can't be used (no key, not signed in, not available), by Provider, from the catalog. */
  providerProblems?: Record<string, { problem: string; detail?: string }>;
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

  const claimed = new Map<string, string>();
  for (const bound of wf.contextBounds ?? []) {
    const wrong = (message: string) => add({ rule: "invalid-context-bound", message });
    const label = `Context Bound "${bound.name ?? bound.id}"`;
    const members = [...new Set(bound.steps)];
    if (members.length < 2) wrong(`${label} must hold at least two Steps`);
    for (const id of members) {
      if (!ids.has(id)) wrong(`${label} names unknown Step "${id}"`);
      const other = claimed.get(id);
      if (other !== undefined && other !== bound.id) wrong(`Step "${id}" is in more than one Context Bound`);
      claimed.set(id, bound.id);
    }
    const known = members.filter((id) => ids.has(id));
    // One host's transcript (tool calls, results) can't be replayed faithfully into another.
    const providers = [...new Set(wf.steps.filter((s) => members.includes(s.id)).map((s) => s.model.provider))];
    if (providers.length > 1)
      wrong(`${label} mixes Providers (${providers.join(", ")}): every Step in a bound must use the same Provider`);
    if (known.length >= 2 && known.length === members.length) {
      // Connected when Transitions between its own Steps join them all, in either direction.
      const seen = new Set([known[0]!]);
      for (let grew = true; grew;) {
        grew = false;
        for (const t of wf.transitions)
          if (known.includes(t.from) && known.includes(t.to) && seen.has(t.from) !== seen.has(t.to)) {
            seen.add(t.from).add(t.to);
            grew = true;
          }
      }
      if (seen.size < known.length)
        wrong(`${label} is not connected: its Steps must be joined by Transitions between them`);
    }
  }

  if (inventory) {
    const skills = new Set(inventory.skills);
    const servers = new Map(inventory.mcpServers.map((s) => [s.name, s]));
    for (const step of wf.steps) {
      const stepProblem = inventory.providerProblems?.[step.model.provider];
      if (stepProblem)
        add({
          rule: "provider-unusable",
          step: step.id,
          message: `Step "${step.id}" uses Provider "${step.model.provider}": ${stepProblem.problem}`,
          detail: stepProblem.detail,
        });
      for (const e of step.evals) {
        // The Step's own message already says it for the same Provider.
        if (e.model.provider === step.model.provider) continue;
        const problem = inventory.providerProblems?.[e.model.provider];
        if (problem)
          add({
            rule: "provider-unusable",
            step: step.id,
            message: `Eval "${e.id}" of Step "${step.id}" uses Provider "${e.model.provider}": ${problem.problem}`,
            detail: problem.detail,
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
            message: `Step "${step.id}" uses MCP server "${server}", which needs setup`,
            detail: found.reason,
          });
        else if (found.status !== "available")
          add({
            rule: "mcp-server-unavailable",
            step: step.id,
            message: `Step "${step.id}" uses MCP server "${server}", which is ${found.status}`,
            detail: found.reason,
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

/** A non-blocking note on a Step: the Workflow can still run. */
export interface WorkflowWarning {
  step: string;
  message: string;
}

export const MODEL_CHANGE_WARNING =
  "Different model from the previous Step in this Context Bound: it re-reads the whole context.";

/** What is worth knowing about a Workflow that does not stop it running. Pure, and fine on a Workflow with problems. */
export function workflowWarnings(wf: Workflow): WorkflowWarning[] {
  const warnings: WorkflowWarning[] = [];
  const model = (id: string) => wf.steps.find((s) => s.id === id)?.model;
  for (const bound of wf.contextBounds ?? [])
    for (const step of bound.steps) {
      const own = model(step);
      const changed = wf.transitions.some((t) => {
        const before = t.to === step && t.from !== step && bound.steps.includes(t.from) ? model(t.from) : undefined;
        return !!own && !!before && (before.provider !== own.provider || before.name !== own.name);
      });
      if (changed && !warnings.some((w) => w.step === step)) warnings.push({ step, message: MODEL_CHANGE_WARNING });
    }
  return warnings;
}
