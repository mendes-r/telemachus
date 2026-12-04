import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { HumanMessage, SystemMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { tool, type StructuredToolInterface } from "@langchain/core/tools";
import { concat } from "@langchain/core/utils/stream";
import { z } from "zod";
import {
  Annotation,
  END,
  MemorySaver,
  START,
  StateGraph,
  interrupt,
  type BaseCheckpointSaver,
} from "@langchain/langgraph";
import { isSpanContextValid, type Span } from "@opentelemetry/api";
import { NEXT_ERROR } from "./attempts.js";
import { costUsd, type Pricing } from "./measurements.js";
import { createFileTools } from "./file-tools.js";
import { createShellTool } from "./shell-tool.js";
import { createRunScriptTool, scriptNames, type ScriptRuntime, type SkillScript } from "./skill-scripts.js";
import type { RunEvent } from "./runs.js";
import { runEvals } from "./scoring.js";
import { fail, setUsage, type Telemetry } from "./telemetry.js";
import { toolOutcome, type ToolOutcome } from "./tool-outcome.js";
import type { Step, Workflow } from "./workflow-schema.js";

export interface SkillDef {
  name: string;
  description: string;
  content: string;
  scripts: SkillScript[];
}

/** The skills a Step's names refer to; where a name has several copies, the first one counts. */
export function findSkills(skills: SkillDef[], names: string[]): SkillDef[] {
  return names.flatMap((n) => skills.find((s) => s.name === n) ?? []);
}

/** Whether any skill the Step declares, Required or Available, has Skill Scripts. */
export const declaresScripts = (skills: SkillDef[], step: Step): boolean =>
  findSkills(skills, [...step.skills.required, ...step.skills.available]).some((k) => k.scripts.length > 0);

export interface StepContext {
  /** Every skill in the Inventory; a Step can only reach the ones it declares. */
  skills?: SkillDef[];
  /** AGENTS.md content given to every Step. */
  workspaceContext: { path: string; content: string }[];
  /** The only MCP tools the Step may call. */
  tools?: StructuredToolInterface[];
  /** Run Inputs; only the first Step receives them. */
  runInputs?: Record<string, string | number | boolean>;
  /** Outputs of direct predecessors and explicitly declared reads; nothing else. */
  upstream?: { step: string; output: string }[];
  /** Why this Step's previous attempt was rejected by its Guard. */
  feedback?: { output: string; errors: string[]; operatorComment?: string };
  /** Span for the Step; model calls and tool calls become children of it. */
  trace?: { telemetry: Telemetry; span: Span };
  /** Built-in file tools the Step is granted; the only built-in tools it is offered. */
  fileTools?: StructuredToolInterface[];
  /** Where Skill Scripts are run from and in. Without it, none can be called. */
  scripts?: ScriptRuntime;
  /** Targets of the Step's outgoing Transitions when there is more than one; `next` must be one of them. */
  branches?: string[];
  /** Where each Turn's tokens are added, so they are known even when the Attempt throws. */
  usage?: { inputTokens: number; outputTokens: number };
}

export interface InterpreterDeps {
  chatModelFactory: (spec: { provider: string; model: string }) => BaseChatModel;
  workspaceContext: StepContext["workspaceContext"];
  skills: SkillDef[];
  runInputs: Record<string, string | number | boolean>;
  toolsFor?(step: Step): StructuredToolInterface[];
  pricing: Pricing;
  telemetry: Telemetry;
  runSpan: Span;
  runId: string;
  /** Absolute path of the Run's worktree; file tools are confined to it. */
  worktreeDir: string;
  /** Path of the Workspace; Skill Scripts run from its skill folders. */
  workspaceDir: string;
  /** Path of the POSIX shell used by Steps that grant the shell Tool or have Skill Scripts. */
  shellPath?: string;
  emit(event: RunEvent): void;
  /** Holds, while an Attempt is running, what announces its figures: for whoever cuts it short. */
  unmeasured: Set<() => void>;
  /** Where graph state (including retry and pause state) is checkpointed. In memory for now. */
  checkpointer?: BaseCheckpointSaver;
}

/** Validation errors of a JSON Output against the schema its Step declares; empty when valid. */
export function validateOutput(step: Step, output: string): string[] {
  if (step.output.type !== "json") return [];
  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    return ["Output is not valid JSON"];
  }
  const result = z.fromJSONSchema(step.output.schema as Parameters<typeof z.fromJSONSchema>[0]).safeParse(value);
  if (result.success) return [];
  return result.error.issues.map((i) => `${i.path.length ? i.path.join(".") : "(root)"}: ${i.message}`);
}

const EXTRACT_TOOL = "extract";

/** The schema a JSON-output Step's Output must match; with several outgoing Transitions it also requires `next`. */
function outputSchema(step: Step, branches?: string[]) {
  if (step.output.type !== "json") return undefined;
  const base = step.output.schema as { properties?: Record<string, unknown>; required?: string[] };
  if (!branches) return step.output.schema;
  return {
    ...base,
    properties: { ...base.properties, next: { type: "string", enum: branches } },
    required: [...new Set([...(base.required ?? []), "next"])],
  };
}

const chunkText = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (Array.isArray(content))
    return content.map((p) => (typeof p === "string" ? p : ((p as { text?: string }).text ?? ""))).join("");
  return "";
};

/** Step runner: builds the Step's context, runs the model (and its skill-loading tool calls), and returns the Step's Output. */
export async function runStep(step: Step, ctx: StepContext, model: BaseChatModel, emit: (e: RunEvent) => void) {
  const find = (names: string[]) => findSkills(ctx.skills ?? [], names);
  const required = find(step.skills.required);
  const available = find(step.skills.available.filter((n) => !step.skills.required.includes(n)));

  const context = ctx.workspaceContext.map((a) => `## ${a.path}\n${a.content}`).join("\n\n");
  const requiredText = required
    .map((k) => [`## Skill: ${k.name}\n${k.content}`, scriptNames(k)].filter(Boolean).join("\n\n"))
    .join("\n\n");
  const availableText = available.map((k) => `- ${k.name}: ${k.description}`).join("\n");
  const system = [
    context && `# Workspace Context\n${context}`,
    requiredText && `# Required Skills\n${requiredText}`,
    availableText &&
      `# Available Skills\nLoad one with the load_skill tool when it would help. No other skills can be loaded.\n${availableText}`,
    `# Your instruction\n${step.instruction}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  for (const k of required) emit({ type: "skill-loaded", step: step.id, skill: k.name, how: "required" });

  const messages: BaseMessage[] = [new SystemMessage(system)];
  if (ctx.runInputs && Object.keys(ctx.runInputs).length > 0) {
    messages.push(
      new HumanMessage(
        `Run Inputs:\n${Object.entries(ctx.runInputs)
          .map(([k, v]) => `${k}: ${v}`)
          .join("\n")}`,
      ),
    );
  }
  if (ctx.upstream && ctx.upstream.length > 0) {
    messages.push(new HumanMessage(ctx.upstream.map((u) => `Output of Step "${u.step}":\n${u.output}`).join("\n\n")));
  }

  const loadSkill = tool(async () => "", {
    name: "load_skill",
    description: "Load one of this Step's Available Skills by name.",
    schema: z.object({ name: z.string() }),
  });
  const mcpTools = new Map((ctx.tools ?? []).map((t) => [t.name, t]));
  const fileTools = new Map((ctx.fileTools ?? []).map((t) => [t.name, t]));
  // A JSON-output Step answers by calling `extract`, a tool whose arguments are the Output schema,
  // so it can use its declared tools first and its real token usage is reported like any other Step's.
  const loaded = new Set<string>();
  // Only skills already in context bring their Skill Scripts. An Available one is in context from the Turn after the
  // model loads it: until then the model hasn't read how to use them.
  let loadedBefore = new Set<string>();
  const runScript =
    ctx.scripts && declaresScripts(ctx.skills ?? [], step)
      ? createRunScriptTool({
          ...ctx.scripts,
          inContext: () => [...required, ...available.filter((k) => loadedBefore.has(k.name))],
          loadable: () => available.filter((k) => !loaded.has(k.name)),
          loading: () => available.filter((k) => loaded.has(k.name) && !loadedBefore.has(k.name)),
        })
      : undefined;
  const extractTool =
    step.output.type === "json"
      ? tool(async () => "", {
          name: EXTRACT_TOOL,
          description: "Submit this Step's final Output. Call it once, when you are done.",
          schema: outputSchema(step, ctx.branches) as Parameters<typeof tool>[1]["schema"],
        })
      : undefined;
  const offeredTools = [
    ...(available.length > 0 ? [loadSkill] : []),
    ...mcpTools.values(),
    ...fileTools.values(),
    ...(runScript ? [runScript] : []),
    ...(extractTool ? [extractTool] : []),
  ];
  const callable =
    offeredTools.length > 0
      ? (model as BaseChatModel & { bindTools: (t: unknown[]) => BaseChatModel }).bindTools(offeredTools)
      : model;
  if (ctx.feedback?.operatorComment !== undefined)
    messages.push(
      new HumanMessage(
        `The Operator rejected your previous Output with this comment:\n${ctx.feedback.operatorComment}\n\nPrevious Output:\n${ctx.feedback.output}\n\nProduce a new Output that addresses the comment.`,
      ),
    );
  else if (ctx.feedback)
    messages.push(
      new HumanMessage(
        `Your previous Output failed validation against this Step's Output schema:\n${ctx.feedback.errors.map((e) => `- ${e}`).join("\n")}\n\nPrevious Output:\n${ctx.feedback.output}\n\nProduce a corrected Output.`,
      ),
    );
  let output = "";
  let answered = false;
  const usage = ctx.usage ?? { inputTokens: 0, outputTokens: 0 };
  // A Turn is one model call and the tool calls it asked for. The Step has `maxTurns` of them to produce its Output.
  for (let turn = 0; turn < step.maxTurns; turn++) {
    let reply: any;
    let text = "";
    const chat = ctx.trace?.telemetry.chatSpan(ctx.trace.span, step.model);
    try {
      for await (const chunk of await callable.stream(messages)) {
        reply = reply === undefined ? chunk : concat(reply, chunk);
        const delta = chunkText(chunk.content);
        if (!delta) continue;
        text += delta;
        emit({ type: "activity", step: step.id, text: delta });
      }
    } catch (e) {
      if (chat) fail(chat, e);
      throw e;
    } finally {
      const turnUsage = {
        inputTokens: reply?.usage_metadata?.input_tokens ?? 0,
        outputTokens: reply?.usage_metadata?.output_tokens ?? 0,
      };
      usage.inputTokens += turnUsage.inputTokens;
      usage.outputTokens += turnUsage.outputTokens;
      if (chat) {
        setUsage(chat, turnUsage);
        chat.end();
      }
    }
    const calls: { name: string; args: Record<string, unknown>; id?: string }[] = reply?.tool_calls ?? [];
    const extracted = extractTool ? calls.find((c) => c.name === EXTRACT_TOOL) : undefined;
    if (extracted) {
      output = JSON.stringify(extracted.args, null, 2);
      emit({ type: "activity", step: step.id, text: output });
      return { output, usage };
    }
    if (calls.length === 0) {
      if (!extractTool) {
        output = text;
        answered = true;
        break;
      }
      messages.push(
        reply as BaseMessage,
        new HumanMessage(`Submit your final Output by calling the ${EXTRACT_TOOL} tool.`),
      );
      continue;
    }
    messages.push(reply as BaseMessage);
    loadedBefore = new Set(loaded);
    for (const call of calls) {
      // An MCP tool, a built-in file or shell Tool, or run_script.
      const invocable: StructuredToolInterface | undefined =
        mcpTools.get(call.name) ?? fileTools.get(call.name) ?? (call.name === runScript?.name ? runScript : undefined);
      if (invocable) {
        const invoke = async (): Promise<ToolOutcome> => {
          try {
            return toolOutcome(await invocable.invoke(call.args));
          } catch (e) {
            return { result: `Tool error: ${e instanceof Error ? e.message : String(e)}` };
          }
        };
        const outcome = ctx.trace
          ? await ctx.trace.telemetry.toolCall(ctx.trace.span, { name: call.name, id: call.id }, invoke)
          : await invoke();
        emit({ type: "tool-call", step: step.id, tool: call.name, args: call.args, ...outcome });
        messages.push(
          new ToolMessage({ content: outcome.result, tool_call_id: call.id ?? call.name, name: call.name }),
        );
        continue;
      }
      if (call.name !== "load_skill") {
        // Enforcement lives here, not in the prompt: a tool the Step did not declare is never run.
        const result = `Tool "${call.name}" is not available to this Step. Available tools: ${offeredTools.map((t) => t.name).join(", ") || "none"}.`;
        emit({ type: "tool-call", step: step.id, tool: call.name, args: call.args, result, refused: true });
        messages.push(new ToolMessage({ content: result, tool_call_id: call.id ?? call.name, name: call.name }));
        continue;
      }
      const wanted = String(call.args?.name ?? "");
      const skill = available.find((k) => k.name === wanted);
      const execute = async () => {
        let result: string;
        if (!skill) {
          emit({ type: "skill-refused", step: step.id, skill: wanted });
          result = `Skill "${wanted}" is not available in this Step.`;
        } else {
          if (!loaded.has(skill.name)) {
            loaded.add(skill.name);
            emit({ type: "skill-loaded", step: step.id, skill: skill.name, how: "on-demand" });
          }
          result = [skill.content, scriptNames(skill)].filter(Boolean).join("\n\n");
        }
        return result;
      };
      const result = ctx.trace
        ? await ctx.trace.telemetry.toolCall(ctx.trace.span, { name: call.name, id: call.id }, execute)
        : await execute();
      messages.push(new ToolMessage({ content: result, tool_call_id: call.id ?? wanted, name: call.name }));
    }
  }
  // Still calling tools on the last Turn: a text Step has no Output, and a JSON Step never submitted one.
  if (!answered) throw new Error(`Step "${step.id}" used all ${step.maxTurns} Turns without producing its Output`);
  return { output, usage };
}

/** What the Operator decides at an approval Guard; it is the value the paused Run resumes with. */
export interface ApprovalDecision {
  approved: boolean;
  comment?: string;
}

/** What a Run paused at an approval Guard reports to whoever resumes it. */
export interface ApprovalRequest {
  kind: "approval";
  step: string;
  /** The target of the Transition the Guard is on. */
  to: string;
  output: string;
}

const gateId = (from: string, to: string) => `${from}~approve~${to}`;

/**
 * Graph interpreter: turns a Workflow into a LangGraph StateGraph on every Run.
 * The graph's edges are exactly the Workflow's Transitions; Steps are never tools the model can call.
 */
export function buildGraph(workflow: Workflow, deps: InterpreterDeps) {
  // Retry state lives in graph state, so a checkpointer carries it across a pause and restart.
  const State = Annotation.Root({
    outputs: Annotation<Record<string, string>>({ reducer: (a, b) => ({ ...a, ...b }), default: () => ({}) }),
    spent: Annotation<Record<string, { inputTokens: number; outputTokens: number; latencyMs: number }>>({
      reducer: (a, b) => ({ ...a, ...b }),
      default: () => ({}),
    }),
    attempts: Annotation<Record<string, number>>({ reducer: (a, b) => ({ ...a, ...b }), default: () => ({}) }),
    /** The latest rejected attempt per Step, handed back to the Step as feedback. */
    feedback: Annotation<Record<string, { output: string; errors: string[]; operatorComment?: string } | null>>({
      reducer: (a, b) => ({ ...a, ...b }),
      default: () => ({}),
    }),
    /** The Step the Run is going back into after a failed Guard. */
    retry: Annotation<string | null>({ reducer: (_, b) => b, default: () => null }),
    /** The Step that ran last: the only direct predecessor of whichever Step runs next. */
    previous: Annotation<string | undefined>({ reducer: (_a, b) => b, default: () => undefined }),
    next: Annotation<string | undefined>({ reducer: (_a, b) => b, default: () => undefined }),
  });
  const graph = new StateGraph(State);
  const targets = (id: string) => workflow.transitions.filter((t) => t.from === id).map((t) => t.to);
  const guarded = new Set(workflow.transitions.filter((t) => t.guard?.type === "output-schema").map((t) => t.from));
  const approvals = workflow.transitions.filter((t) => t.guard?.type === "operator-approval");
  const gated = (from: string, to: string | undefined) => approvals.some((t) => t.from === from && t.to === to);
  /** Where a Step that produced Output goes: its only target, or the one its Output chose. */
  const targetOf = (from: string, next: string | undefined) => (targets(from).length > 1 ? next : targets(from)[0]);
  workflow.steps.forEach((step, i) => {
    const branches = targets(step.id).length > 1 ? targets(step.id) : undefined;
    graph.addNode(step.id, async (state: typeof State.State) => {
      const attempt = (state.attempts[step.id] ?? 0) + 1;
      if (attempt === 1) deps.emit({ type: "step-started", step: step.id });
      const model = deps.chatModelFactory({ provider: step.model.provider, model: step.model.name });
      const upstreamIds = [...new Set([...(state.previous ? [state.previous] : []), ...step.reads])].filter(
        (id) => state.outputs[id] !== undefined,
      );
      const started = performance.now();
      const span = deps.telemetry.stepSpan(deps.runSpan, { runId: deps.runId, id: step.id, attempt });
      // Tokens and time add up across the Attempts of a Visit. The figures so far are announced as each Attempt ends,
      // however it ends.
      const before = state.spent[step.id] ?? { inputTokens: 0, outputTokens: 0, latencyMs: 0 };
      const used = { inputTokens: 0, outputTokens: 0 };
      let spent = before;
      const measure = () => {
        if (!deps.unmeasured.delete(measure)) return; // already announced
        spent = {
          inputTokens: before.inputTokens + used.inputTokens,
          outputTokens: before.outputTokens + used.outputTokens,
          latencyMs: before.latencyMs + Math.round(performance.now() - started),
        };
        deps.emit({
          type: "step-measured",
          step: step.id,
          ...(isSpanContextValid(span.spanContext()) ? { spanId: span.spanContext().spanId } : {}),
          measure: {
            ...spent,
            costUsd: costUsd(deps.pricing[step.model.name], spent.inputTokens, spent.outputTokens),
            attempts: attempt,
          },
        });
      };
      deps.unmeasured.add(measure);
      let result: Awaited<ReturnType<typeof runStep>>;
      try {
        result = await runStep(
          step,
          {
            workspaceContext: deps.workspaceContext,
            skills: deps.skills,
            tools: deps.toolsFor?.(step),
            fileTools: [
              ...(step.files ? createFileTools(deps.worktreeDir, step.files) : []),
              ...(step.shell && deps.shellPath ? [createShellTool(deps.worktreeDir, deps.shellPath)] : []),
            ],
            ...(deps.shellPath
              ? {
                  scripts: {
                    workspaceDir: deps.workspaceDir,
                    worktreeRoot: deps.worktreeDir,
                    shell: deps.shellPath,
                  },
                }
              : {}),
            ...(i === 0 ? { runInputs: deps.runInputs } : {}),
            upstream: upstreamIds.map((id) => ({ step: id, output: state.outputs[id] })),
            ...(state.feedback[step.id] ? { feedback: state.feedback[step.id]! } : {}),
            trace: { telemetry: deps.telemetry, span },
            ...(branches ? { branches } : {}),
            usage: used,
          },
          model,
          deps.emit,
        );
        setUsage(span, result.usage);
      } catch (e) {
        fail(span, e);
        throw e;
      } finally {
        span.end();
        measure();
      }
      const { output } = result;
      const errors = guarded.has(step.id) ? validateOutput(step, output) : [];
      // A Step with several outgoing Transitions must name one of them; a bad `next` is retried like a failed Guard.
      if (branches) {
        let chosen: unknown;
        try {
          chosen = (JSON.parse(output) as { next?: unknown }).next;
        } catch {}
        if (typeof chosen !== "string" || !branches.includes(chosen))
          errors.push(`${NEXT_ERROR}${branches.map((b) => `"${b}"`).join(", ")}, but was ${JSON.stringify(chosen)}`);
      }
      if (errors.length === 0) {
        deps.emit({ type: "step-output", step: step.id, output });
        // Evals score the finished Step; their results are recorded but never read back by routing.
        const scored = await runEvals(step.evals, { instruction: step.instruction, output }, deps.chatModelFactory);
        for (const result of scored) {
          deps.telemetry.evaluation(span, { runId: deps.runId, id: step.id }, result);
          deps.emit({ type: "step-scored", step: step.id, result });
        }
        const next = branches ? (JSON.parse(output) as { next: string }).next : undefined;
        // An approval Guard on the chosen Transition can still send the Run back here, so attempts and totals are kept
        // until it is approved.
        const keep = gated(step.id, targetOf(step.id, next));
        return {
          outputs: { [step.id]: output },
          // A loop can bring the Run back here, so the next visit starts with fresh attempts and totals.
          attempts: { [step.id]: keep ? attempt : 0 },
          spent: { [step.id]: keep ? spent : { inputTokens: 0, outputTokens: 0, latencyMs: 0 } },
          previous: step.id,
          next,
          feedback: { [step.id]: null },
          retry: null,
        };
      }
      deps.emit({ type: "attempt-failed", step: step.id, attempt, maxAttempts: step.maxAttempts, errors, output });
      if (attempt >= step.maxAttempts) {
        const reason = `Step "${step.id}" ran out of attempts (${attempt} of ${step.maxAttempts}): ${errors.join("; ")}`;
        if (step.onExhausted === "fail") throw new Error(reason);
        // Pause for the Operator; the checkpointer holds the state until a resume.
        interrupt({ step: step.id, reason });
      }
      return {
        attempts: { [step.id]: attempt },
        spent: { [step.id]: spent },
        feedback: { [step.id]: { output, errors } },
        retry: step.id,
      };
    });
  });
  const id = (s: string) => s as typeof START;
  // An approval Guard is a node of its own on the Transition, so resuming it re-runs nothing but the decision.
  for (const t of approvals) {
    const source = workflow.steps.find((s) => s.id === t.from)!;
    graph.addNode(gateId(t.from, t.to), async (state: typeof State.State) => {
      const decision = interrupt({
        kind: "approval",
        step: t.from,
        to: t.to,
        output: state.outputs[t.from],
      } satisfies ApprovalRequest) as ApprovalDecision;
      if (decision.approved)
        return {
          attempts: { [t.from]: 0 },
          spent: { [t.from]: { inputTokens: 0, outputTokens: 0, latencyMs: 0 } },
          feedback: { [t.from]: null },
          retry: null,
        };
      // The rejected Output was an attempt; going back into the Step is another one, unless attempts ran out.
      const attempt = state.attempts[t.from] ?? 1;
      if (attempt >= source.maxAttempts) {
        const reason = `Step "${t.from}" ran out of attempts (${attempt} of ${source.maxAttempts}): the Operator rejected its Output`;
        if (source.onExhausted === "fail") throw new Error(reason);
        interrupt({ step: t.from, reason });
      }
      return {
        feedback: { [t.from]: { output: state.outputs[t.from], errors: [], operatorComment: decision.comment ?? "" } },
        retry: t.from,
      };
    });
    graph.addConditionalEdges(
      id(gateId(t.from, t.to)),
      (state: typeof State.State) => (state.retry === t.from ? t.from : t.to),
      [t.from, t.to] as never,
    );
  }
  graph.addEdge(START, id(workflow.steps[0].id));
  for (const step of workflow.steps) {
    const to = targets(step.id);
    const route = (state: typeof State.State) => {
      if (state.retry === step.id) return step.id;
      const target = targetOf(step.id, state.next) ?? END;
      return gated(step.id, target) ? gateId(step.id, target) : target;
    };
    const gates = approvals.filter((t) => t.from === step.id).map((t) => gateId(t.from, t.to));
    graph.addConditionalEdges(id(step.id), route, [step.id, ...(to.length ? to : [END]), ...gates] as never);
  }
  return graph.compile({ checkpointer: deps.checkpointer ?? new MemorySaver() });
}
