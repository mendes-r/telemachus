import type { StructuredToolInterface } from "@langchain/core/tools";
import { toJsonSchema } from "@langchain/core/utils/json_schema";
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
import { costUsd, type Pricing } from "./measurements.js";
import { createFileTools } from "./file-tools.js";
import { createShellTool } from "./shell-tool.js";
import {
  LimitReachedError,
  type HostAdapter,
  type HostSession,
  type HostTool,
  type HostUsage,
  type SessionRequest,
  type ToolResult,
} from "./host.js";
import type { QuestionOutcome, RunEvent } from "./runs.js";
import { runEvals } from "./scoring.js";
import { fail, setTurns, setUsage, type Telemetry } from "./telemetry.js";
import { isSubscription, type Step, type Workflow } from "./workflow-schema.js";

/** Told to every Step that cannot ask an Operator Question (ADR 0007), so an instruction to ask someone yields stated assumptions. */
export const NO_OPERATOR_LINE =
  "No Operator is available during this Step. Don't ask questions: decide, and state your assumptions in your Output.";

/** A question a Step put to the Operator and the answer it got. */
export interface OperatorAnswer {
  question: string;
  answer: string;
}

export interface SkillDef {
  name: string;
  description: string;
  content: string;
}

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
  /** Questions the Operator already answered in earlier attempts of this visit; told to the Step so it need not ask again. */
  answers?: OperatorAnswer[];
  /** Span for the Step; model calls and tool calls become children of it. */
  trace?: { telemetry: Telemetry; span: Span };
  /** Built-in file tools the Step is granted; the only built-in tools it is offered. */
  fileTools?: StructuredToolInterface[];
  /** Aborted when the Run is cancelled: the Step makes no further model or tool calls. */
  signal?: AbortSignal;
  /** Absolute path of the Run's worktree. */
  cwd: string;
  /** Targets of the Step's outgoing Transitions when there is more than one; `next` must be one of them. */
  branches?: string[];
  /** Present only for a Step that may ask: puts a question to the Operator and resolves with the answer. */
  askOperator?(question: string): Promise<AskReply>;
}

/** What an `ask_operator` call comes back with: the Operator's answer, or why there is none. */
export interface AskReply {
  text: string;
  outcome: Exclude<QuestionOutcome, "cancelled">;
}

/** The result of `ask_operator` while the Operator is not answering. */
export const NO_OPERATOR_TEXT =
  "No Operator is available right now. Decide for yourself, and state in your Output what you assumed.";
/** The result of a further `ask_operator` call in an attempt that has already been told no Operator is available. */
export const NOT_ANSWERING_REFUSED_TEXT =
  "Operator Questions are closed for the rest of this attempt. Decide for yourself, and state in your Output what you assumed.";

/** The adapter that runs the model loop for a Step or an Eval judge. */
export type HostFor = (spec: { provider: string; model: string }) => HostAdapter;

export interface InterpreterDeps {
  hostFor: HostFor;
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
  /** Path of the POSIX shell used by Steps that grant the shell tool. */
  shellPath?: string;
  emit(event: RunEvent): void;
  /** Where graph state (including retry and pause state) is checkpointed. In memory for now. */
  checkpointer?: BaseCheckpointSaver;
  /** Aborted when the Run is cancelled. */
  signal?: AbortSignal;
  /** Puts a Step's question to the Operator, waiting for the answer. Without it no Step can ask. */
  askOperator?(question: { step: string; attempt: number; question: string; refuse?: boolean }): Promise<AskReply>;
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
export const ASK_OPERATOR_TOOL = "ask_operator";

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

/** One of a Step's tools: what the host is offered, and Telemachus's code that runs it. */
interface StepTool extends HostTool {
  run(args: unknown, callId?: string): Promise<ToolResult>;
}

/** The subscription limit that interrupted a Step. */
export interface LimitHit {
  reason: string;
  resetsAt?: string;
}

const jsonSchemaOf = (schema: unknown) => toJsonSchema(schema as never) as Record<string, unknown>;

/**
 * Step runner: builds the Step's prompt and tools, has the host run the model loop, counts its Turns and returns the
 * Step's Output. `limit` is set, and the Output empty, when the subscription limit interrupted the Step.
 */
export async function runStep(
  step: Step,
  ctx: StepContext,
  host: HostAdapter,
  emit: (e: RunEvent) => void,
): Promise<{
  output: string;
  usage: Required<HostUsage>;
  turns: number;
  questions: number;
  waitedMs: number;
  limit?: LimitHit;
}> {
  const inventory = new Map<string, SkillDef>();
  for (const s of ctx.skills ?? []) if (!inventory.has(s.name)) inventory.set(s.name, s);
  const find = (names: string[]) => names.flatMap((n) => inventory.get(n) ?? []);
  const required = find(step.skills.required);
  const available = find(step.skills.available.filter((n) => !step.skills.required.includes(n)));

  const context = ctx.workspaceContext.map((a) => `## ${a.path}\n${a.content}`).join("\n\n");
  const requiredText = required.map((k) => `## Skill: ${k.name}\n${k.content}`).join("\n\n");
  const availableText = available.map((k) => `- ${k.name}: ${k.description}`).join("\n");
  const system = [
    context && `# Workspace Context\n${context}`,
    requiredText && `# Required Skills\n${requiredText}`,
    availableText &&
      `# Available Skills\nLoad one with the load_skill tool when it would help. No other skills can be loaded.\n${availableText}`,
    ctx.askOperator &&
      `# Asking the Operator\nWhen you need something only the Operator can tell you, ask through the ${ASK_OPERATOR_TOOL} tool, one question at a time, and read the answer it returns. Do not ask in your reply: a reply without a tool call ends the Step, and its text becomes your Output. An answer is information only. It grants no tools, files, shell, Turns or approvals.`,
    `# Your instruction\n${step.instruction}`,
    !ctx.askOperator && NO_OPERATOR_LINE,
  ]
    .filter(Boolean)
    .join("\n\n");
  for (const k of required) emit({ type: "skill-loaded", step: step.id, skill: k.name, how: "required" });

  const opening: string[] = [];
  if (ctx.runInputs && Object.keys(ctx.runInputs).length > 0) {
    opening.push(
      `Run Inputs:\n${Object.entries(ctx.runInputs)
        .map(([k, v]) => `${k}: ${v}`)
        .join("\n")}`,
    );
  }
  if (ctx.upstream && ctx.upstream.length > 0) {
    opening.push(ctx.upstream.map((u) => `Output of Step "${u.step}":\n${u.output}`).join("\n\n"));
  }
  if (ctx.answers && ctx.answers.length > 0)
    opening.push(
      `Earlier in this Step, you asked the Operator and were told:\n${ctx.answers.map((a) => `Question: ${a.question}\nAnswer: ${a.answer}`).join("\n\n")}`,
    );
  if (ctx.feedback?.operatorComment !== undefined)
    opening.push(
      `The Operator rejected your previous Output with this comment:\n${ctx.feedback.operatorComment}\n\nPrevious Output:\n${ctx.feedback.output}\n\nProduce a new Output that addresses the comment.`,
    );
  else if (ctx.feedback)
    opening.push(
      `Your previous Output failed validation against this Step's Output schema:\n${ctx.feedback.errors.map((e) => `- ${e}`).join("\n")}\n\nPrevious Output:\n${ctx.feedback.output}\n\nProduce a corrected Output.`,
    );

  const traced = <T>(name: string, id: string | undefined, fn: (span?: Span) => Promise<T>) =>
    ctx.trace ? ctx.trace.telemetry.toolCall(ctx.trace.span, { name, id }, fn) : fn();

  /**
   * Operator Questions asked, and the time spent waiting for their answers. Every ask counts, refused ones too:
   * the number is the Operator Questions the Step asked. Waits that overlap (parallel tool calls) count once.
   */
  const asking = { questions: 0, waitedMs: 0, waiting: 0, since: 0 };

  /** A declared MCP, file or shell tool: its call is traced and recorded. */
  const declared = (t: StructuredToolInterface): StepTool => ({
    name: t.name,
    description: t.description,
    inputSchema: jsonSchemaOf(t.schema),
    async run(args, callId) {
      let isError = false;
      const text = await traced(t.name, callId, async () => {
        try {
          return String(await t.invoke(args as never));
        } catch (e) {
          isError = true;
          return `Tool error: ${e instanceof Error ? e.message : String(e)}`;
        }
      });
      emit({ type: "tool-call", step: step.id, tool: t.name, args, result: text });
      return { text, ...(isError ? { isError } : {}) };
    },
  });

  const loaded = new Set<string>();
  const loadSkill: StepTool = {
    name: "load_skill",
    description: "Load one of this Step's Available Skills by name.",
    inputSchema: jsonSchemaOf(z.object({ name: z.string() })),
    run(args, callId) {
      const wanted = String((args as { name?: unknown } | undefined)?.name ?? "");
      const skill = available.find((k) => k.name === wanted);
      return traced("load_skill", callId, async (): Promise<ToolResult> => {
        if (!skill) {
          emit({ type: "skill-refused", step: step.id, skill: wanted });
          return { text: `Skill "${wanted}" is not available in this Step.`, isError: true };
        }
        if (!loaded.has(skill.name)) {
          loaded.add(skill.name);
          emit({ type: "skill-loaded", step: step.id, skill: skill.name, how: "on-demand" });
        }
        return { text: skill.content };
      });
    },
  };

  const askTool: StepTool | undefined = ctx.askOperator && {
    name: ASK_OPERATOR_TOOL,
    description:
      "Ask the Operator a question and wait for the answer, which is returned as this tool's result. Takes no Turn while waiting.",
    inputSchema: jsonSchemaOf(z.object({ question: z.string() })),
    run(args, callId) {
      const question = String((args as { question?: unknown } | undefined)?.question ?? "").trim();
      return traced(ASK_OPERATOR_TOOL, callId, async (span): Promise<ToolResult> => {
        if (!question) {
          const text = "Say what you want to ask the Operator in `question`.";
          emit({ type: "tool-call", step: step.id, tool: ASK_OPERATOR_TOOL, args, result: text, refused: true });
          return { text, isError: true };
        }
        const waitStarted = performance.now();
        if (asking.waiting++ === 0) asking.since = waitStarted;
        let outcome = "cancelled";
        asking.questions++;
        try {
          const reply = await ctx.askOperator!(question);
          outcome = reply.outcome;
          const refused = reply.outcome === "refused";
          emit({
            type: "tool-call",
            step: step.id,
            tool: ASK_OPERATOR_TOOL,
            args,
            result: reply.text,
            ...(refused ? { refused: true } : {}),
          });
          return refused ? { text: reply.text, isError: true } : { text: reply.text };
        } finally {
          // Only the outcome and the time go to the trace, never the question or the answer.
          const waited = Math.round(performance.now() - waitStarted);
          if (--asking.waiting === 0) asking.waitedMs += Math.round(performance.now() - asking.since);
          span?.setAttribute("telemachus.question.outcome", outcome);
          span?.setAttribute("telemachus.question.wait_ms", waited);
        }
      });
    },
  };

  let extracted: string | undefined;
  // A JSON-output Step answers by calling `extract`, a tool whose arguments are the Output schema,
  // so it can use its declared tools first and its real token usage is reported like any other Step's.
  const extractTool: StepTool | undefined =
    step.output.type === "json"
      ? {
          name: EXTRACT_TOOL,
          description: "Submit this Step's final Output. Call it once, when you are done.",
          inputSchema: outputSchema(step, ctx.branches) as Record<string, unknown>,
          endsStep: true,
          async run(args) {
            extracted = JSON.stringify(args, null, 2);
            emit({ type: "activity", step: step.id, text: extracted });
            return { text: "Output received.", endsStep: true };
          },
        }
      : undefined;

  const offered = [
    ...(available.length > 0 ? [loadSkill] : []),
    ...[...(ctx.tools ?? []), ...(ctx.fileTools ?? [])].map(declared),
    ...(askTool ? [askTool] : []),
    ...(extractTool ? [extractTool] : []),
  ];
  const byName = new Map(offered.map((t) => [t.name, t]));
  // `load_skill` answers even when not offered, so asking for a skill is always recorded as a refused skill.
  if (!byName.has(loadSkill.name)) byName.set(loadSkill.name, loadSkill);

  const usage: Required<HostUsage> = { inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0, credits: 0 };
  // A Turn is one model call and the tool calls it asked for. The Step has `maxTurns` of them to produce its Output.
  const turnLimit = step.maxTurns === "unlimited" ? Infinity : step.maxTurns;
  let turns = 0;
  /** The host asked for a Turn past the limit. */
  let exhausted = false;
  const stop = new AbortController();
  // The current Turn's chat span. It stays open for usage reported after the reply ended.
  let chat: { span: Span; usage: HostUsage; replyEnd?: number } | undefined;
  const closeChat = (error?: unknown) => {
    if (!chat) return;
    if (error) fail(chat.span, error);
    setUsage(chat.span, chat.usage);
    chat.span.end(chat.replyEnd);
    chat = undefined;
  };

  const request: SessionRequest = {
    model: step.model.name,
    systemPrompt: system,
    tools: offered.map(({ name, description, inputSchema, endsStep }) => ({
      name,
      description,
      inputSchema,
      endsStep,
    })),
    cwd: ctx.cwd,
    signal: ctx.signal ? AbortSignal.any([ctx.signal, stop.signal]) : stop.signal,
    ...(turnLimit === Infinity ? {} : { turnLimit }),
    async callTool(name, args, callId) {
      // The graph stops waiting for a cancelled Run, but a host's loop would carry on without this check.
      ctx.signal?.throwIfAborted();
      if (extracted !== undefined || exhausted)
        return { text: "This Step is over; no more tools can be run.", isError: true, endsStep: true };
      const found = byName.get(name);
      if (found) return found.run(args, callId);
      // Enforcement lives here, not in the prompt: a tool the Step did not declare is never run.
      const text = `Tool "${name}" is not available to this Step. Available tools: ${offered.map((t) => t.name).join(", ") || "none"}.`;
      emit({ type: "tool-call", step: step.id, tool: name, args, result: text, refused: true });
      return { text, isError: true };
    },
    turnStarted() {
      ctx.signal?.throwIfAborted();
      if (extracted !== undefined || turns >= turnLimit) {
        exhausted ||= extracted === undefined;
        stop.abort();
        return false;
      }
      closeChat();
      turns++;
      emit({ type: "turn", step: step.id, turn: turns });
      if (ctx.trace) {
        setTurns(ctx.trace.span, turns);
        const span = ctx.trace.telemetry.chatSpan(ctx.trace.span, step.model);
        chat = { span, usage: { inputTokens: 0, outputTokens: 0 } };
      }
      return true;
    },
    replyEnded() {
      if (chat) chat.replyEnd = Date.now();
    },
    text(delta) {
      emit({ type: "activity", step: step.id, text: delta });
    },
    usage(spent) {
      usage.estimatedCostUsd += spent.estimatedCostUsd ?? 0;
      usage.credits += spent.credits ?? 0;
      for (const total of [usage, chat?.usage]) {
        if (!total) continue;
        total.inputTokens += spent.inputTokens;
        total.outputTokens += spent.outputTokens;
      }
    },
  };

  let output: string | undefined;
  let session: HostSession | undefined;
  try {
    session = await host.startSession(request);
    let prompts = opening;
    while (output === undefined) {
      const reply = await session.send(prompts);
      ctx.signal?.throwIfAborted();
      if (extracted !== undefined) output = extracted;
      else if (exhausted) break;
      else if (!extractTool) output = reply;
      else if (turns >= turnLimit) break;
      else prompts = [`Submit your final Output by calling the ${EXTRACT_TOOL} tool.`];
    }
    closeChat();
  } catch (e) {
    closeChat(e);
    ctx.signal?.throwIfAborted();
    // A host may fail its own session when told to stop; the Step's fate is already decided then.
    if (extracted !== undefined) output = extracted;
    else if (e instanceof LimitReachedError)
      return { output: "", usage, turns, ...asking, limit: { reason: e.message, resetsAt: e.resetsAt } };
    else if (!exhausted) throw e;
  } finally {
    await session?.close().catch(() => {});
  }
  // Still calling tools on the last Turn: a text Step has no Output, and a JSON Step never submitted one.
  if (output === undefined)
    throw new Error(`Step "${step.id}" used all ${step.maxTurns} Turns without producing its Output`);
  return { output, usage, turns, ...asking };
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
  output: string;
}

const noSpend = () => ({
  inputTokens: 0,
  outputTokens: 0,
  latencyMs: 0,
  turns: 0,
  estimatedCostUsd: 0,
  credits: 0,
  questions: 0,
  waitedMs: 0,
});

/** What a Run paused by a subscription limit reports to whoever resumes it. */
export interface LimitRequest extends LimitHit {
  kind: "limit";
  step: string;
}

/** The node a Step goes to when the subscription limit interrupts it. */
const limitId = (step: string) => `${step}~limit`;

const gateId = (from: string, to: string) => `${from}~approve~${to}`;

/**
 * Graph interpreter: turns a Workflow into a LangGraph StateGraph on every Run.
 * The graph's edges are exactly the Workflow's Transitions; Steps are never tools the model can call.
 */
export function buildGraph(workflow: Workflow, deps: InterpreterDeps) {
  // Retry state lives in graph state, so a checkpointer carries it across a pause and restart.
  const State = Annotation.Root({
    outputs: Annotation<Record<string, string>>({ reducer: (a, b) => ({ ...a, ...b }), default: () => ({}) }),
    spent: Annotation<Record<string, ReturnType<typeof noSpend>>>({
      reducer: (a, b) => ({ ...a, ...b }),
      default: () => ({}),
    }),
    attempts: Annotation<Record<string, number>>({ reducer: (a, b) => ({ ...a, ...b }), default: () => ({}) }),
    /** The latest rejected attempt per Step, handed back to the Step as feedback. */
    feedback: Annotation<Record<string, { output: string; errors: string[]; operatorComment?: string } | null>>({
      reducer: (a, b) => ({ ...a, ...b }),
      default: () => ({}),
    }),
    /** What the Operator answered a Step's questions during this visit; cleared when the visit ends. */
    answers: Annotation<Record<string, OperatorAnswer[]>>({
      reducer: (a, b) => ({ ...a, ...b }),
      default: () => ({}),
    }),
    /** The Step the Run is going back into after a failed Guard. */
    retry: Annotation<string | null>({ reducer: (_, b) => b, default: () => null }),
    /** The Step that ran last: the only direct predecessor of whichever Step runs next. */
    previous: Annotation<string | undefined>({ reducer: (_a, b) => b, default: () => undefined }),
    next: Annotation<string | undefined>({ reducer: (_a, b) => b, default: () => undefined }),
    /** The subscription limit that interrupted a Step; it stays set until the resumed Step has run again. */
    limit: Annotation<(LimitHit & { step: string }) | null>({ reducer: (_, b) => b, default: () => null }),
  });
  const graph = new StateGraph(State);
  const targets = (id: string) => workflow.transitions.filter((t) => t.from === id).map((t) => t.to);
  const guarded = new Set(workflow.transitions.filter((t) => t.guard?.type === "output-schema").map((t) => t.from));
  const approvals = workflow.transitions.filter((t) => t.guard?.type === "operator-approval");
  const needsApproval = (from: string) => approvals.some((t) => t.from === from);
  workflow.steps.forEach((step, i) => {
    const branches = targets(step.id).length > 1 ? targets(step.id) : undefined;
    graph.addNode(step.id, async (state: typeof State.State) => {
      const attempt = (state.attempts[step.id] ?? 0) + 1;
      let told = false; // this attempt has been told no Operator is available
      // An attempt the subscription limit interrupted is run again, not counted, and its Step already started.
      const resumed = state.limit?.step === step.id;
      if (attempt === 1 && !resumed) deps.emit({ type: "step-started", step: step.id });
      const host = deps.hostFor({ provider: step.model.provider, model: step.model.name });
      const upstreamIds = [...new Set([...(state.previous ? [state.previous] : []), ...step.reads])].filter(
        (id) => state.outputs[id] !== undefined,
      );
      // Answers given in this attempt are kept in state only when the attempt ends in a way that runs the Step again.
      const answers = [...(state.answers?.[step.id] ?? [])];
      const started = performance.now();
      const span = deps.telemetry.stepSpan(deps.runSpan, { runId: deps.runId, id: step.id, attempt });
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
            ...(i === 0 ? { runInputs: deps.runInputs } : {}),
            ...(answers.length > 0 ? { answers: [...answers] } : {}),
            upstream: upstreamIds.map((id) => ({ step: id, output: state.outputs[id] })),
            ...(state.feedback[step.id] ? { feedback: state.feedback[step.id]! } : {}),
            trace: { telemetry: deps.telemetry, span },
            signal: deps.signal,
            cwd: deps.worktreeDir,
            ...(branches ? { branches } : {}),
            ...(step.questions && deps.askOperator
              ? {
                  // Once an attempt has been told no Operator is available, asking again is refused, so a Step with
                  // unlimited Turns can't loop on instant replies. A new attempt starts afresh.
                  askOperator: async (question: string) => {
                    const reply = await deps.askOperator!({ step: step.id, attempt, question, refuse: told });
                    if (reply.outcome === "no-operator") told = true;
                    // Only what the Operator really answered is handed on to later attempts.
                    if (reply.outcome === "answered") answers.push({ question, answer: reply.text });
                    return reply;
                  },
                }
              : {}),
          },
          host,
          deps.emit,
        );
        setUsage(span, result.usage);
      } catch (e) {
        fail(span, e);
        throw e;
      } finally {
        span.end();
      }
      const { output, usage, turns, limit, questions, waitedMs } = result;
      // Tokens, Turns and time add up across attempts; the Step's Measure is announced when its last attempt ends.
      const before = state.spent[step.id] ?? noSpend();
      const spent = {
        inputTokens: before.inputTokens + usage.inputTokens,
        outputTokens: before.outputTokens + usage.outputTokens,
        // Time spent waiting for the Operator is not the Step being slow.
        latencyMs: before.latencyMs + Math.max(0, Math.round(performance.now() - started) - waitedMs),
        // A Run paused before Turns were measured has none in its checkpoint.
        turns: (before.turns ?? 0) + turns,
        estimatedCostUsd: (before.estimatedCostUsd ?? 0) + usage.estimatedCostUsd,
        credits: (before.credits ?? 0) + usage.credits,
        questions: (before.questions ?? 0) + questions,
        waitedMs: (before.waitedMs ?? 0) + waitedMs,
      };
      const measure = (attempts = attempt) =>
        deps.emit({
          type: "step-measured",
          step: step.id,
          ...(isSpanContextValid(span.spanContext()) ? { spanId: span.spanContext().spanId } : {}),
          measure: {
            ...spent,
            // A subscription Provider charges no money per token, whatever its model is called.
            costUsd: isSubscription(step.model.provider)
              ? 0
              : costUsd(deps.pricing[step.model.name], spent.inputTokens, spent.outputTokens),
            attempts,
          },
          ...(limit ? { partial: true } : {}),
        });
      if (limit) {
        // Measured now in case the Run is never resumed. Attempts and feedback stay as they were.
        measure(attempt - 1);
        // The pause is a node of its own: interrupting here would lose what this attempt spent.
        return {
          spent: { [step.id]: spent },
          limit: { step: step.id, ...limit },
          retry: null,
          answers: { [step.id]: answers },
        };
      }
      const errors = guarded.has(step.id) ? validateOutput(step, output) : [];
      // A Step with several outgoing Transitions must name one of them; a bad `next` is retried like a failed Guard.
      if (branches) {
        let chosen: unknown;
        try {
          chosen = (JSON.parse(output) as { next?: unknown }).next;
        } catch {}
        if (typeof chosen !== "string" || !branches.includes(chosen))
          errors.push(
            `"next" must be one of ${branches.map((b) => `"${b}"`).join(", ")}, but was ${JSON.stringify(chosen)}`,
          );
      }
      if (errors.length === 0) {
        deps.emit({ type: "step-output", step: step.id, output });
        // Evals score the finished Step; their results are recorded but never read back by routing.
        // What their judges spend is part of the Step's Measure, so the Measure is announced after them.
        const { results: scored, spend: judged } = await runEvals(
          step.evals,
          { instruction: step.instruction, output },
          deps.hostFor,
          { cwd: deps.worktreeDir, signal: deps.signal },
        );
        spent.inputTokens += judged.usage.inputTokens;
        spent.outputTokens += judged.usage.outputTokens;
        spent.estimatedCostUsd += judged.usage.estimatedCostUsd;
        spent.credits += judged.usage.credits;
        spent.turns += judged.turns;
        measure();
        for (const result of scored) {
          deps.telemetry.evaluation(span, { runId: deps.runId, id: step.id }, result);
          deps.emit({ type: "step-scored", step: step.id, result });
        }
        // An approval Guard can still send the Run back here, so attempts and totals are kept until it is approved.
        const keep = needsApproval(step.id);
        return {
          outputs: { [step.id]: output },
          // A loop can bring the Run back here, so the next visit starts with fresh attempts and totals.
          attempts: { [step.id]: keep ? attempt : 0 },
          spent: { [step.id]: keep ? spent : noSpend() },
          previous: step.id,
          next: branches ? (JSON.parse(output) as { next: string }).next : undefined,
          feedback: { [step.id]: null },
          // An approval rejection can still bring the Run back into this visit, so its answers stay until approval.
          answers: { [step.id]: keep ? answers : [] },
          retry: null,
          limit: null,
        };
      }
      deps.emit({ type: "attempt-failed", step: step.id, attempt, maxAttempts: step.maxAttempts, errors, output });
      if (attempt >= step.maxAttempts) {
        measure();
        const reason = `Step "${step.id}" ran out of attempts (${attempt} of ${step.maxAttempts}): ${errors.join("; ")}`;
        if (step.onExhausted === "fail") throw new Error(reason);
        // Pause for the Operator; the checkpointer holds the state until a resume.
        interrupt({ step: step.id, reason });
      }
      return {
        attempts: { [step.id]: attempt },
        spent: { [step.id]: spent },
        feedback: { [step.id]: { output, errors } },
        answers: { [step.id]: answers },
        retry: step.id,
        limit: null,
      };
    });
  });
  const id = (s: string) => s as typeof START;
  // Where a limit-interrupted Step waits for the Operator; resuming goes straight back into the Step.
  for (const step of workflow.steps) {
    graph.addNode(limitId(step.id), async (state: typeof State.State) => {
      interrupt({ kind: "limit", ...state.limit! } satisfies LimitRequest);
      return {};
    });
    graph.addEdge(id(limitId(step.id)), id(step.id));
  }
  // An approval Guard is a node of its own on the Transition, so resuming it re-runs nothing but the decision.
  for (const t of approvals) {
    const source = workflow.steps.find((s) => s.id === t.from)!;
    graph.addNode(gateId(t.from, t.to), async (state: typeof State.State) => {
      const decision = interrupt({
        kind: "approval",
        step: t.from,
        output: state.outputs[t.from],
      } satisfies ApprovalRequest) as ApprovalDecision;
      if (decision.approved)
        return {
          attempts: { [t.from]: 0 },
          spent: { [t.from]: noSpend() },
          feedback: { [t.from]: null },
          answers: { [t.from]: [] },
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
      if (state.limit?.step === step.id) return limitId(step.id);
      if (state.retry === step.id) return step.id;
      const target = to.length === 0 ? END : to.length === 1 ? to[0] : (state.next as string);
      return approvals.some((t) => t.from === step.id && t.to === target) ? gateId(step.id, target) : target;
    };
    const gates = approvals.filter((t) => t.from === step.id).map((t) => gateId(t.from, t.to));
    graph.addConditionalEdges(id(step.id), route, [
      step.id,
      limitId(step.id),
      ...(to.length ? to : [END]),
      ...gates,
    ] as never);
  }
  return graph.compile({ checkpointer: deps.checkpointer ?? new MemorySaver() });
}
