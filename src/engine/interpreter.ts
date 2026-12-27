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
  isGraphInterrupt,
  type LangGraphRunnableConfig,
} from "@langchain/langgraph";
import { isSpanContextValid, type Span } from "@opentelemetry/api";
import type { Cost, Usage } from "./provider-catalog.js";
import { imageCount } from "./answer-image-rules.js";
import { createFileTools } from "./file-tools.js";
import { createShellTool } from "./shell-tool.js";
import type { Confinement } from "./confinement.js";
import { lastingContextOf } from "./bound-shape.js";
import { parallelPathsFrom, type ParallelPath } from "./parallel-paths.js";
import { conflictsText, markersLeft, type PathConflict } from "./path-conflicts.js";
import type { PathWorktrees } from "./path-worktrees.js";
import { RunningPaths, unlessAborted } from "./running-paths.js";
import { missingHandedOn, neededFields, objectSchema, outputHandedOn, routeFor } from "./output-fields.js";
import type { KeptSessions } from "./kept-sessions.js";
import { HeldImages } from "./held-images.js";
import {
  ContextOverflowError,
  NO_IMAGES_HERE,
  WorkflowFailure,
  type HostAdapter,
  type HostUsage,
  type PriorMessage,
  type ToolResult,
  type TranscriptMessage,
  type UserMessage,
} from "./host.js";
import type { ModelSpec } from "./providers.js";
import { runTurns, type TurnTool } from "./turn-loop.js";
import {
  answerText,
  ASKING_PARAGRAPH,
  NO_OPERATOR_LINE,
  type AttemptQuestions,
  type OperatorAnswer,
  type OperatorQuestions,
} from "./operator-questions.js";
import type { RunEvent } from "./runs.js";
import { STOPPED_CALL_TEXT, type RunningCalls } from "./running-calls.js";
import { fail, setTurns, setUsage, type Telemetry } from "./telemetry.js";
import { isMcpTool } from "./tool-names.js";
import { type Step, type Workflow } from "./workflow-schema.js";

export interface SkillDef {
  name: string;
  description: string;
  content: string;
}

export interface StepContext {
  /** The Provider and model the Step's Model Profile stands for in this Run. */
  model: ModelSpec;
  /** Every skill in the Inventory; a Step can only reach the ones it declares. */
  skills?: SkillDef[];
  /** AGENTS.md content given to every Step. */
  workspaceContext: { path: string; content: string }[];
  /** The only MCP tools the Step may call. */
  tools?: StructuredToolInterface[];
  /** Run Inputs; only the first Step receives them. */
  runInputs?: Record<string, string | number | boolean>;
  /**
   * The latest Output of every Step with a Transition into this one, narrowed to what that Transition hands on;
   * nothing else.
   */
  upstream?: { step: string; output: string }[];
  /** The optional fields its Output must fill in, always or for a deciding value, because a Transition hands them on. */
  needed?: ReturnType<typeof neededFields>;
  /** Why this Step's previous attempt was rejected by its Guard. */
  feedback?: Feedback;
  /** For a Joining Step: where the work of its Parallel Paths conflicted. */
  conflicts?: PathConflict[];
  /**
   * Present for a Step in a Context Bound, or with a Kept Context of its own. `prior` is the transcript it continues,
   * empty when it starts a fresh context; `inside` names the Steps whose Outputs are in `prior` already and are not delivered again.
   * Its instruction and skills then arrive as a message that marks the start of the Step, not in the system prompt.
   */
  lasting?: {
    prior: PriorMessage[];
    inside: string[];
    loaded?: Record<string, string>;
    /** A session an earlier visit kept, which this Step continues instead of replaying `prior`. */
    resume?: string;
    /** Whether a later visit in the same context may continue this Step's session. */
    keep?: boolean;
  };
  /** Questions the Operator already answered in earlier attempts of this visit; told to the Step so it need not ask again. */
  answers?: OperatorAnswer[];
  /** The images of the Run's Answers. */
  images?: HeldImages;
  /** Span for the Step; model calls and tool calls become children of it. */
  trace?: { telemetry: Telemetry; span: Span };
  /** Built-in file tools the Step is granted; the only built-in tools it is offered. */
  fileTools?: StructuredToolInterface[];
  /** Aborted when the Run is cancelled, or fails in another Parallel Path: the Step makes no further model or tool calls. */
  signal?: AbortSignal;
  /** Absolute path of the worktree the Step works in: the Run's, or its Parallel Path's own. */
  cwd: string;
  /** The Workflow's Turn limit. */
  maxTurns: Workflow["maxTurns"];
  /** Where the Step's tool calls are noted as they start, and recorded as they end. */
  calls: RunningCalls;
  /** Present only for a Step that may ask: the attempt's `ask_operator` tool. */
  questions?: AttemptQuestions;
}

/** Why a Step's attempt was rejected. */
interface Feedback {
  output: string;
  /** How the Output differs from what the Step declares. */
  errors: string[];
  /** The conflict markers it left, for a Joining Step. */
  markers?: string[];
  operatorComment?: string;
}

/** The adapter that runs the model loop for a Step. */
export type HostFor = (spec: ModelSpec) => HostAdapter;

export interface InterpreterDeps {
  hostFor: HostFor;
  /** By Step id, what each Step's Model Profile stood for when the Run started. */
  models: Record<string, ModelSpec>;
  workspaceContext: StepContext["workspaceContext"];
  skills: SkillDef[];
  /** Reads the Inventory's skills as they are now; a Step in a Context Bound uses it to see a skill changed since an earlier Step. Required, so leaving it out can't silently skip a changed skill. */
  skillsNow(): Promise<SkillDef[]>;
  runInputs: Record<string, string | number | boolean>;
  toolsFor?(step: Step): StructuredToolInterface[];
  costOf(spec: ModelSpec, usage: Usage): Cost;
  telemetry: Telemetry;
  runSpan: Span;
  runId: string;
  /** Absolute path of the Run's worktree; file tools are confined to it, or to that of their Parallel Path. */
  worktreeDir: string;
  /** Makes a worktree for each Parallel Path that could change files. Without it, all share `worktreeDir`. */
  pathWorktrees?: Pick<PathWorktrees, "has" | "start" | "dir" | "host" | "arrived" | "join">;
  /** How a Trial's processes are launched, by the folder they work in. An ordinary Run's are started as they are. */
  launch?: Confinement["wrap"];
  /** Path of the POSIX shell used by Steps that grant the shell tool. */
  shellPath?: string;
  emit(event: RunEvent): void;
  /**
   * Told what a Parallel Path waits for, as it begins to: the graph gives its pauses only once every path has stopped.
   * Told again whenever the graph goes on with it still undecided.
   */
  onPathWaiting?(pause: PauseRequest): void;
  /** Where graph state (including retry and pause state) is checkpointed. In memory for now. */
  checkpointer?: BaseCheckpointSaver;
  /** Aborted when the Run is cancelled. */
  signal?: AbortSignal;
  /** The Run's tool calls under way. */
  calls: RunningCalls;
  /** The Run's Operator Questions. Without it no Step can ask. */
  questions?: OperatorQuestions;
  /** The images of the Run's Answers, which may be added to while it runs. Without it no Answer can hold any. */
  images?: HeldImages;
  /** Where a Context Bound's kept sessions are tracked; without it every Step in a bound replays the transcript. */
  kept?: KeptSessions;
}

/** How a structured Output differs from the fields its Step declares; empty when it matches. */
export function validateOutput(step: Pick<Step, "output">, output: string): string[] {
  if (step.output.fields.length === 0) return [];
  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    return ["Output is not valid JSON"];
  }
  const schema = objectSchema(step.output.fields) as Parameters<typeof z.fromJSONSchema>[0];
  const result = z.fromJSONSchema(schema).safeParse(value);
  if (result.success) return [];
  return result.error.issues.map((i) => `${i.path.length ? i.path.join(".") : "(root)"}: ${i.message}`);
}

const EXTRACT_TOOL = "extract";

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
  /** How big the context was when the Step's last model call ended. */
  contextTokens: number;
  /** What the Step added to its lasting context, when its host can say. */
  transcript?: TranscriptMessage[];
  /** The session the host kept for the next visit in the lasting context, when `lasting.keep` was set. */
  sessionHandle?: string;
  /** For a Step with a lasting context: every skill now in it, by name, with the content loaded. */
  loadedSkills?: Record<string, string>;
  limit?: LimitHit;
}> {
  const inventory = new Map<string, SkillDef>();
  for (const s of ctx.skills ?? []) if (!inventory.has(s.name)) inventory.set(s.name, s);
  const find = (names: string[]) => names.flatMap((n) => inventory.get(n) ?? []);
  const lasting = ctx.lasting;
  const required = find(step.skills.required);
  // A skill an earlier visit loaded is in the lasting context already, unless it has changed since.
  const inContext = (k: SkillDef) => lasting?.loaded?.[k.name] === k.content;
  const toLoad = required.filter((k) => !inContext(k));
  const alreadyLoaded = required.filter(inContext);
  const available = find(step.skills.available.filter((n) => !step.skills.required.includes(n)));

  const context = ctx.workspaceContext.map((a) => `## ${a.path}\n${a.content}`).join("\n\n");
  const requiredText = toLoad.map((k) => `## Skill: ${k.name}\n${k.content}`).join("\n\n");
  const availableText = available.map((k) => `- ${k.name}: ${k.description}`).join("\n");
  const requiredSection =
    (requiredText || alreadyLoaded.length > 0) &&
    [
      "# Required Skills",
      requiredText,
      alreadyLoaded.length > 0 &&
        `Already loaded earlier in this context, unchanged: ${alreadyLoaded.map((k) => k.name).join(", ")}.`,
    ]
      .filter(Boolean)
      .join("\n");
  const availableSection =
    availableText &&
    `# Available Skills\nLoad one with the load_skill tool when it would help. No other skills can be loaded.\n${availableText}`;
  const instructionSection = `# Your instruction\n${step.instruction}`;
  const upstream = (ctx.upstream ?? []).filter((u) => !lasting?.inside.includes(u.step));
  const upstreamText = upstream.map((u) => `Output of Step "${u.step}":\n${u.output}`).join("\n\n");
  // In a lasting context the system prompt holds only what is the same for every Step (held once, not per Step); what is
  // the Step's own arrives as a message marking where it starts.
  const system = (
    lasting
      ? [
          context && `# Workspace Context\n${context}`,
          ctx.questions && ASKING_PARAGRAPH,
          !ctx.questions && NO_OPERATOR_LINE,
        ]
      : [
          context && `# Workspace Context\n${context}`,
          requiredSection,
          availableSection,
          ctx.questions && ASKING_PARAGRAPH,
          instructionSection,
          !ctx.questions && NO_OPERATOR_LINE,
        ]
  )
    .filter(Boolean)
    .join("\n\n");
  for (const k of toLoad) emit({ type: "skill-loaded", step: step.id, skill: k.name, how: "required" });

  const opening: UserMessage[] = [];
  if (lasting)
    opening.push(
      [`# Start of Step "${step.id}"`, requiredSection, availableSection, instructionSection, upstreamText]
        .filter(Boolean)
        .join("\n\n"),
    );
  if (ctx.runInputs && Object.keys(ctx.runInputs).length > 0) {
    opening.push(
      `Run Inputs:\n${Object.entries(ctx.runInputs)
        .map(([k, v]) => `${k}: ${v}`)
        .join("\n")}`,
    );
  }
  if (!lasting && upstreamText) opening.push(upstreamText);
  const conflicts = conflictsText(ctx.conflicts ?? []);
  if (conflicts) opening.push(conflicts);
  if (ctx.answers && ctx.answers.length > 0) {
    const told = ctx.answers.map((a) => {
      const text = `Question: ${a.question}\nAnswer: ${answerText(a)}`;
      return ctx.images?.give(text, a.images) ?? { text, images: [] };
    });
    const images = told.flatMap((t) => t.images);
    const texts = told.map((t) => (t.images.length > 0 ? `${t.text}\n[${imageCount(t.images.length)} below]` : t.text));
    const text = `Earlier in this Step, you asked the Operator and were told:\n${texts.join("\n\n")}`;
    opening.push(images.length > 0 ? { text, images } : text);
  }
  let feedbackMessage: string | undefined;
  if (ctx.feedback?.operatorComment !== undefined)
    opening.push(
      (feedbackMessage = `The Operator rejected your previous Output with this comment:\n${ctx.feedback.operatorComment}\n\nPrevious Output:\n${ctx.feedback.output}\n\nProduce a new Output that addresses the comment.`),
    );
  else if (ctx.feedback) {
    const { output, errors, markers = [] } = ctx.feedback;
    const list = (items: string[]) => items.map((e) => `- ${e}`).join("\n");
    opening.push(
      (feedbackMessage = [
        errors.length > 0 && `Your previous Output did not match the Output this Step declares:\n${list(errors)}`,
        markers.length > 0 &&
          `Your previous Output was not accepted, because conflicts are not settled:\n${list(markers)}\nEdit these files so that no marker is left.`,
        `Previous Output:\n${output}`,
        markers.length > 0 ? "Then produce your Output again." : "Produce a corrected Output.",
      ]
        .filter(Boolean)
        .join("\n\n")),
    );
  }

  const traced = <T>(name: string, id: string | undefined, fn: (span?: Span) => Promise<T>) =>
    ctx.trace ? ctx.trace.telemetry.toolCall(ctx.trace.span, { name, id }, fn) : fn();

  /** A declared MCP, file or shell tool: its call is traced and recorded. */
  const declared = (t: StructuredToolInterface): TurnTool => ({
    name: t.name,
    description: t.description,
    inputSchema: jsonSchemaOf(t.schema),
    async run(args, callId) {
      const end = ctx.calls.start({ step: step.id, tool: t.name, args });
      let isError = false;
      const text = await traced(t.name, callId, async () => {
        try {
          return String(await t.invoke(args as never));
        } catch (e) {
          isError = true;
          return `Tool error: ${e instanceof Error ? e.message : String(e)}`;
        }
      });
      // The file and shell tools answer a refusal or an error as text; only the record calls those failed.
      end(text, isError || saysItFailed(t.name, text));
      return { text, ...(isError ? { isError } : {}) };
    },
  });

  const loaded = new Set<string>();
  const nowInContext: Record<string, string> = { ...lasting?.loaded };
  for (const k of toLoad) nowInContext[k.name] = k.content;
  const loadSkill: TurnTool = {
    name: "load_skill",
    description: "Load one of this Step's Available Skills by name.",
    inputSchema: jsonSchemaOf(z.object({ name: z.string() })),
    run(args, callId) {
      const wanted = String((args as { name?: unknown } | undefined)?.name ?? "");
      const skill = available.find((k) => k.name === wanted);
      return traced("load_skill", callId, async (): Promise<ToolResult> => {
        // A Required Skill is in the system prompt from the start, so asking for it again is not a refusal.
        if (required.some((k) => k.name === wanted))
          return { text: `Skill "${wanted}" is already loaded: it is in your instructions above.` };
        if (!skill) {
          emit({ type: "skill-refused", step: step.id, skill: wanted });
          return { text: `Skill "${wanted}" is not available in this Step.`, isError: true };
        }
        if (!loaded.has(skill.name) && inContext(skill))
          return { text: `Skill "${wanted}" is already loaded earlier in this context and has not changed.` };
        if (!loaded.has(skill.name)) {
          loaded.add(skill.name);
          nowInContext[skill.name] = skill.content;
          emit({ type: "skill-loaded", step: step.id, skill: skill.name, how: "on-demand" });
        }
        return { text: skill.content };
      });
    },
  };

  // A Step with Output fields answers by calling `extract`, a tool whose arguments are those fields,
  // so it can use its declared tools first and its real token usage is reported like any other Step's.
  const extractTool: TurnTool | undefined =
    step.output.fields.length > 0
      ? {
          name: EXTRACT_TOOL,
          description: [
            "Submit this Step's final Output. Call it once, when you are done.",
            ...(ctx.needed ?? []).map(
              (n) => `${n.condition ? `When ${n.condition}, also` : "Also"} fill in ${n.fields.join(", ")}.`,
            ),
          ].join(" "),
          inputSchema: objectSchema(step.output.fields),
          endsStep: true,
          async run(args) {
            const output = JSON.stringify(args, null, 2);
            emit({ type: "activity", step: step.id, text: output });
            return { text: "Output received.", endsStep: true, output };
          },
        }
      : undefined;

  const offered = [
    ...(available.length > 0 ? [loadSkill] : []),
    ...[...(ctx.tools ?? []), ...(ctx.fileTools ?? [])].map(declared),
    ...(ctx.questions ? [ctx.questions.tool] : []),
    ...(extractTool ? [extractTool] : []),
  ];
  const byName = new Map(offered.map((t) => [t.name, t]));
  // `load_skill` answers even when not offered, so asking for a skill is always recorded as a refused skill.
  if (!byName.has(loadSkill.name)) byName.set(loadSkill.name, loadSkill);

  // A Turn is one model call and the tool calls it asked for. The Step has `maxTurns` of them to produce its Output.
  const run = await runTurns({
    host,
    model: ctx.model,
    systemPrompt: system,
    opening,
    priorMessages: lasting?.prior,
    ...(lasting?.resume ? { resume: lasting.resume } : {}),
    ...(lasting?.keep ? { keep: true } : {}),
    tools: offered,
    // `load_skill` answers even when not offered, so asking for a skill is always recorded as a refused skill.
    unoffered: [loadSkill],
    turnLimit: ctx.maxTurns === "unlimited" ? Infinity : ctx.maxTurns,
    cwd: ctx.cwd,
    signal: ctx.signal,
    trace: ctx.trace,
    emit(event) {
      if (event.type === "turn") {
        emit({ type: "turn", step: step.id, turn: event.turn });
        if (ctx.trace) setTurns(ctx.trace.span, event.turn);
      } else if (event.type === "turn-ended") emit({ type: "turn-ended", step: step.id });
      else if (event.type === "text") emit({ type: "activity", step: step.id, text: event.delta });
      else if (event.type === "reasoning") emit({ type: "reasoning", step: step.id, text: event.delta });
      else if (event.type === "compacted" || event.type === "image-left-out") {
        const { type, ...rest } = event;
        emit({ type, step: step.id, ...rest } as RunEvent);
      } else {
        const at = new Date().toISOString();
        emit({
          type: "tool-call",
          step: step.id,
          tool: event.tool,
          args: event.args,
          result: event.result,
          refused: true,
          startedAt: at,
          at,
        });
      }
    },
  });
  const { usage, turns, limit, transcript, contextTokens, sessionHandle } = run;
  if (limit) return { output: "", usage, turns, contextTokens, limit };
  // Still calling tools on the last Turn: a text Step has no Output, and a JSON Step never submitted one.
  if (run.output === undefined)
    throw new WorkflowFailure(`Step "${step.id}" used all ${ctx.maxTurns} Turns without producing its Output`);
  // The feedback names the failed attempt's Output, so it is not kept: later Steps never see a rejected attempt. It is
  // found by its text, not by where it sits among the opening prompts.
  const kept =
    transcript && feedbackMessage !== undefined
      ? transcript.filter((m) => !(m.role === "user" && m.text === feedbackMessage))
      : transcript;
  return {
    output: run.output,
    usage,
    turns,
    contextTokens,
    ...(kept ? { transcript: kept } : {}),
    ...(sessionHandle ? { sessionHandle } : {}),
    ...(lasting ? { loadedSkills: nowInContext } : {}),
  };
}

/** Whether the answer of a built-in file or shell tool says the call did not work. MCP tools throw instead. */
const saysItFailed = (tool: string, text: string) =>
  tool === "run_command" ? !/(^|\n)Exit code: 0$/.test(text) : !isMcpTool(tool) && /^(Refused|Error): /.test(text);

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
  /** Where approving takes the Run: several Steps when the Output starts Parallel Paths, which one approval lets go. */
  to: string[];
}

const noSpend = () => ({
  inputTokens: 0,
  inheritedInputTokens: 0,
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

/** What a Run paused because a Step ran out of attempts reports to whoever resumes it. */
export interface ExhaustedRequest {
  kind: "exhausted";
  step: string;
  reason: string;
}

/** What the graph stops with when the Run must wait on the Operator. */
export type PauseRequest = ApprovalRequest | LimitRequest | ExhaustedRequest;

/** The node a Step goes to when it runs out of attempts. */
const exhaustedId = (step: string) => `${step}~exhausted`;

/** The node a Step goes to when the subscription limit interrupts it. */
const limitId = (step: string) => `${step}~limit`;

const gateId = (from: string, to: string) => `${from}~approve~${to}`;

/** The node where an Output that starts several Parallel Paths waits for its one approval. */
const pathsGateId = (from: string) => `${from}~approve`;

/** The node of the Parallel Path that begins at a Step. */
const pathId = (first: string) => `${first}~path`;

/** The node that makes the worktrees of the Parallel Paths a Step starts, once nothing can send the Run back into it. */
const startId = (from: string) => `${from}~start-paths`;

/** The node that brings together what the Parallel Paths a Step started changed. */
const joinId = (from: string) => `${from}~join-paths`;

/** One graph's share of the Workflow: a Parallel Path, or all that lies outside them. */
interface GraphPart {
  steps: Step[];
  /** The node that a Transition to a Step leads to. */
  nodeFor(target: string): string;
  /** For a Parallel Path: aborted when its Steps must stop because the Run failed elsewhere. */
  stopped?: AbortSignal;
  /** Absolute path of the worktree its Steps work in. */
  dir(): string;
  /** The MCP tools of one of its Steps. */
  toolsFor(step: Step): Promise<StructuredToolInterface[] | undefined>;
}

/** The entries of `record` with one of these keys. */
const only = <T>(record: Record<string, T> | undefined, keys: readonly string[]): Record<string, T> =>
  Object.fromEntries(Object.entries(record ?? {}).filter(([key]) => keys.includes(key)));

/**
 * Graph interpreter: turns a Workflow into a LangGraph StateGraph on every Run.
 * The graph's edges are exactly the Workflow's Transitions; Steps are never tools the model can call.
 * Each Parallel Path is a graph of its own inside one node, so that it goes at its own pace (ADR 0024). The Joining Step
 * waits for those that were started because LangGraph finishes every node it started before it starts another.
 */
export function buildGraph(workflow: Workflow, deps: InterpreterDeps) {
  // Retry state lives in graph state, so a checkpointer carries it across a pause and restart.
  const State = Annotation.Root({
    outputs: Annotation<Record<string, string>>({ reducer: (a, b) => ({ ...a, ...b }), default: () => ({}) }),
    /** How many Outputs each Step has produced: what says whether one is new to a Step that read an earlier one. */
    produced: Annotation<Record<string, number>>({ reducer: (a, b) => ({ ...a, ...b }), default: () => ({}) }),
    spent: Annotation<Record<string, ReturnType<typeof noSpend>>>({
      reducer: (a, b) => ({ ...a, ...b }),
      default: () => ({}),
    }),
    attempts: Annotation<Record<string, number>>({ reducer: (a, b) => ({ ...a, ...b }), default: () => ({}) }),
    /** The attempts of this visit that no longer count against the limit: the Operator let the Step go on. */
    forgiven: Annotation<Record<string, number>>({ reducer: (a, b) => ({ ...a, ...b }), default: () => ({}) }),
    /** Why the Step that ran out of attempts did; set until the resumed Step has run again. */
    exhausted: Annotation<ExhaustedRequest | null>({ reducer: (_, b) => b, default: () => null }),
    /** The latest rejected attempt per Step, handed back to the Step as feedback. */
    feedback: Annotation<Record<string, Feedback | null>>({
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
    /** Per lasting context (a Context Bound's, or a Step's own), the part each visit added, in the order they ran. */
    contexts: Annotation<
      Record<
        string,
        {
          step: string;
          messages: TranscriptMessage[];
          tokens?: number;
          skills?: Record<string, string>;
          /** Which of its Step's Outputs (see `produced`) the visit ended with. */
          output?: number;
          /** By Step, which of its Outputs the visit was given, or had been given before it. */
          read?: Record<string, number>;
        }[]
      >
    >({
      reducer: (a, b) => ({ ...a, ...b }),
      default: () => ({}),
    }),
    /** The Step that ran last: what says whether the next one continues its Context Bound. */
    previous: Annotation<string | undefined>({ reducer: (_a, b) => b, default: () => undefined }),
    /** The Steps that the Step that ran last leads to: several when it starts Parallel Paths. */
    next: Annotation<string[] | undefined>({ reducer: (_a, b) => b, default: () => undefined }),
    /**
     * By Joining Step, how many Outputs (see `produced`) each Step of its Parallel Paths had produced when they were
     * last started: only a later one is of this round.
     */
    producedBefore: Annotation<Record<string, Record<string, number>>>({
      reducer: (a, b) => ({ ...a, ...b }),
      default: () => ({}),
    }),
    /** By Joining Step, where its Parallel Paths conflicted; kept until the Joining Step's Output is accepted. */
    conflicts: Annotation<Record<string, PathConflict[]>>({
      reducer: (a, b) => ({ ...a, ...b }),
      default: () => ({}),
    }),
    /** The subscription limit that interrupted a Step; it stays set until the resumed Step has run again. */
    limit: Annotation<(LimitHit & { step: string }) | null>({ reducer: (_, b) => b, default: () => null }),
  });
  const parallel = workflow.steps.flatMap((s) => parallelPathsFrom(workflow, s.id) ?? []);
  const allPaths = parallel.flatMap((p) => p.paths);
  const paths = new RunningPaths(() => {
    // The other Steps are stopped as when the Run is cancelled: what they have open ends first.
    deps.questions?.cancel();
    deps.calls.cancel(STOPPED_CALL_TEXT);
  });
  const targets = (id: string) => workflow.transitions.filter((t) => t.from === id).map((t) => t.to);
  const approvals = workflow.transitions.filter((t) => t.guard?.type === "operator-approval");
  /** One approval covers all that an Output leads to, whichever of its Transitions asks for it. */
  const needsApproval = (from: string, next: string[]) => approvals.some((t) => t.from === from && next.includes(t.to));
  const sources = (id: string) => workflow.transitions.filter((t) => t.to === id).map((t) => t.from);
  /**
   * Whether a Step's Output is there for another to read. Of its Parallel Paths, the Joining Step reads only what they
   * gave since they were last started; any other Step reads the latest Output, whenever it was given.
   */
  const delivered = (state: typeof State.State, from: string, to: string) => {
    if (state.outputs[from] === undefined) return false;
    const inPath = parallel.some((p) => p.joining === to && p.paths.some((x) => x.steps.includes(from)));
    return !inPath || (state.produced[from] ?? 0) > (state.producedBefore?.[to]?.[from] ?? 0);
  };
  const addStep = (graph: ReturnType<typeof newGraph>, step: Step, { stopped, dir, toolsFor }: GraphPart) => {
    const signal = stopped && deps.signal ? AbortSignal.any([deps.signal, stopped]) : (stopped ?? deps.signal);
    const branches = targets(step.id).length > 1;
    graph.addNode(step.id, async (state: typeof State.State) => {
      stopped?.throwIfAborted();
      const cwd = dir();
      const tools = await toolsFor(step);
      const conflicts = state.conflicts?.[step.id] ?? [];
      const attempt = (state.attempts[step.id] ?? 0) + 1;
      // An attempt the subscription limit interrupted is run again, not counted, and its Step already started.
      const resumed = state.limit?.step === step.id;
      const { provider, model } = deps.models[step.id]!;
      const spec = { provider, model };
      const host = deps.hostFor(spec);
      const upstreamIds = sources(step.id).filter((id) => delivered(state, id, step.id));
      // A Step reached from a Step of its own bound continues that bound's transcript. Any other way in starts afresh,
      // unless the bound, or the Step on its own, has a Kept Context.
      const lasting = lastingContextOf(workflow, step.id);
      const parts = (lasting && state.contexts?.[lasting.id]) || [];
      const continuing =
        !!lasting &&
        parts.length > 0 &&
        (lasting.kept || (state.previous !== undefined && lasting.steps.includes(state.previous)));
      const inherited = continuing ? parts : [];
      // A Kept Context still holds the Outputs this Step was given on its last visit, so only newer ones are delivered.
      const alreadyRead = (lasting?.kept && inherited.findLast((p) => p.step === step.id)?.read) || {};
      // A visit whose host could not say what it did has no part, so its Output is delivered like one from outside.
      // A Step's own Output that was rejected is not: it is in the feedback.
      const holdsOutput = (p: { step: string; output?: number }) =>
        p.output === undefined ||
        p.output === state.produced[p.step] ||
        (p.step === step.id && !!state.feedback[step.id]);
      const read = Object.fromEntries(upstreamIds.map((id) => [id, state.produced[id] ?? 0]));
      if (attempt === 1 && !resumed)
        deps.emit({
          type: "step-started",
          step: step.id,
          ...(inherited.length > 0 ? { continues: inherited.at(-1)!.step } : {}),
        });
      const started = performance.now();
      const span = deps.telemetry.stepSpan(deps.runSpan, { runId: deps.runId, id: step.id, attempt });
      // The answers kept in state from earlier attempts of this visit. Those of this attempt join them when it ends,
      // and are kept in state only when the attempt ends in a way that runs the Step again.
      const earlier = state.answers?.[step.id] ?? [];
      const prior = (deps.images ?? new HeldImages()).restore(inherited.flatMap((p) => p.messages));
      const noImages =
        step.questions && deps.images && (host.whyNoImages ? await host.whyNoImages(model) : NO_IMAGES_HERE);
      const asking =
        step.questions && deps.questions
          ? deps.questions.forAttempt({
              step: step.id,
              attempt,
              earlier,
              ...(noImages ? { noImages } : {}),
              trace: { telemetry: deps.telemetry, span },
            })
          : undefined;
      // The Provider and model decide whether the session the bound kept can be continued (ADR 0010). A Step that
      // starts the bound afresh ends whatever it still kept. The bound's last Step keeps nothing for a later one,
      // unless the context is kept for the next visit.
      // Images are never written to disk. So where the host may write the sessions it keeps there, a Step that holds
      // some, or may be answered with some, has a session of its own that is not kept, and replays.
      const mayHoldImages =
        (!!step.questions && !!deps.images && !noImages) || prior.some((m) => (m.images ?? []).length > 0);
      const mayKeep = !!host.keepsInMemory || !mayHoldImages;
      const kept = lasting ? deps.kept : undefined;
      const taken =
        !lasting || !kept
          ? undefined
          : continuing && mayKeep
            ? await kept.take(lasting.id, spec.provider, spec.model)
            : (await kept.end(lasting.id), undefined);
      const lastOfContext = !!lasting && !lasting.kept && lasting.steps[lasting.steps.length - 1] === step.id;
      let result: Awaited<ReturnType<typeof runStep>>;
      let inTurn = false;
      /** Set once the Step was stopped: a host that goes on regardless says nothing more. */
      let over = false;
      const emit = (event: RunEvent) => {
        if (over) return;
        if (event.type === "turn" || event.type === "turn-ended") inTurn = event.type === "turn";
        deps.emit(event);
      };
      try {
        const skills = lasting ? await deps.skillsNow() : deps.skills;
        result = await unlessAborted(stopped, () =>
          runStep(
            step,
            {
              model: spec,
              workspaceContext: deps.workspaceContext,
              skills,
              tools,
              fileTools: [
                ...(step.files ? createFileTools(cwd, step.files) : []),
                ...(step.shell && deps.shellPath
                  ? [createShellTool(cwd, deps.shellPath, { signal, trial: deps.launch })]
                  : []),
              ],
              // A Step that continues its bound's context already holds the Run Inputs, which its first Step was given.
              ...(step === workflow.steps[0] && !continuing ? { runInputs: deps.runInputs } : {}),
              ...(earlier.length > 0 ? { answers: [...earlier] } : {}),
              ...(deps.images ? { images: deps.images } : {}),
              needed: neededFields(workflow, step),
              upstream: upstreamIds.flatMap((id) => {
                if (alreadyRead[id] !== undefined && alreadyRead[id] === read[id]) return [];
                const output = outputHandedOn(workflow, id, step.id, state.outputs[id]!);
                return output === undefined ? [] : [{ step: id, output }];
              }),
              ...(state.feedback[step.id] ? { feedback: state.feedback[step.id]! } : {}),
              trace: { telemetry: deps.telemetry, span },
              signal,
              ...(conflicts.length > 0 ? { conflicts } : {}),
              cwd,
              maxTurns: workflow.maxTurns,
              calls: deps.calls,
              ...(lasting
                ? {
                    lasting: {
                      prior,
                      inside: inherited.filter(holdsOutput).map((p) => p.step),
                      loaded: Object.assign({}, ...inherited.map((p) => p.skills ?? {})),
                      ...(taken ? { resume: taken } : {}),
                      // A retry's session holds the feedback on a rejected attempt, which the transcript leaves out.
                      ...(kept && !lastOfContext && mayKeep && !state.feedback[step.id] ? { keep: true } : {}),
                    },
                  }
                : {}),
              ...(asking ? { questions: asking } : {}),
            },
            host,
            emit,
          ),
        );
        setUsage(span, result.usage);
      } catch (e) {
        // A Provider that can't compact has nothing to do but stop: say which bound and Step outgrew the model.
        const error =
          e instanceof ContextOverflowError
            ? new WorkflowFailure(
                `${lasting?.label ?? "The context"} outgrew the context window of ${model} at Step "${step.id}", and ${provider} can't compact it: ${e.message}`,
              )
            : e;
        fail(span, error);
        // Another path failed the Run, which stopped this Step.
        const wasStopped = !!stopped?.aborted;
        if (wasStopped && inTurn) emit({ type: "turn-ended", step: step.id });
        over = wasStopped;
        // The Step fails the Run (or the Run was cancelled under it) and is never measured again, so measure it now.
        // What the failing attempt spent is lost with the throw: only its time, and what earlier attempts spent, count.
        const { questions, waitedMs } = asking?.finish() ?? { questions: 0, waitedMs: 0 };
        const before = state.spent[step.id] ?? noSpend();
        const spent = {
          ...before,
          latencyMs: before.latencyMs + Math.max(0, Math.round(performance.now() - started) - waitedMs),
          questions: (before.questions ?? 0) + questions,
          waitedMs: (before.waitedMs ?? 0) + waitedMs,
        };
        deps.emit({
          type: "step-measured",
          step: step.id,
          ...(isSpanContextValid(span.spanContext()) ? { spanId: span.spanContext().spanId } : {}),
          measure: {
            ...spent,
            inheritedInputTokens: spent.inheritedInputTokens ?? 0,
            ownInputTokens: spent.inputTokens - (spent.inheritedInputTokens ?? 0),
            ...deps.costOf(spec, spent),
            attempts: attempt,
            visits: 1,
          },
          ...(wasStopped ? { stopped: true } : { failed: true }),
        });
        await kept?.drop(host, taken);
        throw error;
      } finally {
        span.end();
      }
      const { output, usage, turns, limit } = result;
      const { answers, questions, waitedMs } = asking?.finish() ?? { answers: earlier, questions: 0, waitedMs: 0 };
      // Tokens, Turns and time add up across attempts; the Step's Measure is announced when its last attempt ends.
      const before = state.spent[step.id] ?? noSpend();
      const spent = {
        inputTokens: before.inputTokens + usage.inputTokens,
        // An estimate, not a count: the model is reading the context it inherited on every call of the Step, so the
        // size the previous Step's last call ended at (`tokens`) times this Step's Turns, capped at what the Step was
        // billed. That holds whether the transcript was sent again or a kept session was resumed (the Provider reports
        // the resumed context as input, as cache reads for Claude Code). It is too high when the Provider compacts
        // during the Step, and not exact when the transcript is replayed as rendered text (a subscription host) or
        // after a model change, since the new model counts the same text differently.
        inheritedInputTokens:
          (before.inheritedInputTokens ?? 0) + Math.min(usage.inputTokens, (inherited.at(-1)?.tokens ?? 0) * turns),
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
      const measure = (attempts = attempt, partial = !!limit) =>
        deps.emit({
          type: "step-measured",
          step: step.id,
          ...(isSpanContextValid(span.spanContext()) ? { spanId: span.spanContext().spanId } : {}),
          measure: {
            ...spent,
            ownInputTokens: spent.inputTokens - spent.inheritedInputTokens,
            // The Provider says which unit its spend counts in; the others are zero.
            ...deps.costOf(spec, spent),
            attempts,
            visits: 1,
          },
          ...(partial ? { partial: true } : {}),
        });
      if (limit) {
        // Measured now in case the Run is never resumed. Attempts and feedback stay as they were.
        measure(attempt - 1);
        await kept?.drop(host, taken);
        // The pause is a node of its own: interrupting here would lose what this attempt spent.
        return {
          spent: { [step.id]: spent },
          limit: { step: step.id, ...limit },
          retry: null,
          exhausted: null,
          answers: { [step.id]: answers },
        };
      }
      const errors = validateOutput(step, output);
      // A branching Step's deciding value picks the Transitions. One that takes none is retried like any mismatch.
      const next = [...new Set(routeFor(workflow, step, output))];
      if (branches && next.length === 0 && errors.length === 0)
        errors.push(`"${step.decidedBy}" has a value that takes no Transition`);
      if (branches && next.length > 0) errors.push(...missingHandedOn(workflow, step, output));
      const markers = await markersLeft(cwd, conflicts);
      if (errors.length === 0 && markers.length === 0) {
        deps.emit({ type: "step-output", step: step.id, output });
        measure();
        // An approval Guard can still send the Run back here, so attempts and totals are kept until it is approved.
        // The Output is accepted, so the session holds what the transcript holds: the next Step may continue it.
        if (lasting && kept) {
          // A session that holds what no part says is of no use: the transcript is the source of truth (ADR 0010).
          if (result.sessionHandle && result.transcript)
            await kept.keep(lasting.id, host, spec, result.sessionHandle, taken);
          else {
            await kept.drop(host, taken);
            await kept.drop(host, result.sessionHandle);
          }
        }
        const keep = needsApproval(step.id, next);
        const starts = parallel.find((p) => p.from === step.id);
        return {
          outputs: { [step.id]: output },
          produced: { [step.id]: (state.produced[step.id] ?? 0) + 1 },
          // A loop can bring the Run back here, so the next visit starts with fresh attempts and totals.
          attempts: { [step.id]: keep ? attempt : 0 },
          forgiven: { [step.id]: keep ? (state.forgiven[step.id] ?? 0) : 0 },
          spent: { [step.id]: keep ? spent : noSpend() },
          ...(lasting && result.transcript
            ? {
                contexts: {
                  [lasting.id]: [
                    ...inherited,
                    {
                      step: step.id,
                      messages: result.transcript,
                      tokens: result.contextTokens,
                      skills: result.loadedSkills,
                      output: (state.produced[step.id] ?? 0) + 1,
                      read,
                    },
                  ],
                },
              }
            : {}),
          previous: step.id,
          next,
          ...(starts?.joining
            ? {
                producedBefore: {
                  [starts.joining]: only(
                    state.produced,
                    parallel
                      .filter((p) => p.joining === starts.joining)
                      .flatMap((p) => p.paths.flatMap((x) => x.steps)),
                  ),
                },
              }
            : {}),
          feedback: { [step.id]: null },
          // An approval rejection can still bring the Run back into this visit, so its answers stay until approval.
          answers: { [step.id]: keep ? answers : [] },
          conflicts: { [step.id]: keep ? conflicts : [] },
          retry: null,
          limit: null,
          exhausted: null,
        };
      }
      // The rejected attempt is not in the transcript, so the session that has it is of no use to the next Step.
      await kept?.drop(host, taken);
      await kept?.drop(host, result.sessionHandle);
      const { maxAttempts } = workflow;
      const tried = attempt - (state.forgiven[step.id] ?? 0);
      const problems = [...errors, ...markers];
      deps.emit({ type: "attempt-failed", step: step.id, attempt: tried, maxAttempts, errors: problems, output });
      const again = {
        attempts: { [step.id]: attempt },
        spent: { [step.id]: spent },
        feedback: { [step.id]: { output, errors, ...(markers.length > 0 ? { markers } : {}) } },
        answers: { [step.id]: answers },
        limit: null,
      };
      if (tried < maxAttempts) return { ...again, retry: step.id, exhausted: null };
      // Measured now in case the Run is never resumed; a later measurement includes this one.
      measure(attempt, true);
      const reason = `Step "${step.id}" ran out of attempts (${tried} of ${maxAttempts}): ${problems.join("; ")}`;
      // The pause is a node of its own, as for a limit.
      return { ...again, retry: null, exhausted: { kind: "exhausted" as const, step: step.id, reason } };
    });
  };
  const id = (s: string) => s as typeof START;
  /** The nodes that Transitions to these Steps lead to. */
  const nodesFor = (next: string[], part: GraphPart) => [...new Set(next.map(part.nodeFor))];
  /** Waits for the Operator and returns what they decided. A Parallel Path that begins to wait says so at once. */
  const waitFor = (request: PauseRequest, { stopped }: GraphPart): unknown => {
    try {
      return interrupt(request);
    } catch (e) {
      if (stopped && !stopped.aborted && isGraphInterrupt(e)) deps.onPathWaiting?.(request);
      throw e;
    }
  };
  /** Where a Step waits for the Operator once a limit or its last attempt stopped it, and is gone back into from. */
  const addPauses = (graph: ReturnType<typeof newGraph>, step: Step, part: GraphPart) => {
    graph.addNode(limitId(step.id), async (state: typeof State.State) => {
      waitFor({ kind: "limit", ...state.limit! }, part);
      return {};
    });
    graph.addEdge(id(limitId(step.id)), id(step.id));
    // Resuming gives the Step a fresh set of attempts.
    graph.addNode(exhaustedId(step.id), async (state: typeof State.State) => {
      waitFor(state.exhausted!, part);
      return { forgiven: { [step.id]: state.attempts[step.id] ?? 0 } };
    });
    graph.addEdge(id(exhaustedId(step.id)), id(step.id));
  };
  /**
   * An approval Guard is a node of its own, so resuming it re-runs nothing but the decision. It stands on the Transition
   * to `to`, or, without one, before all the Parallel Paths the Output starts.
   */
  const addGate = (graph: ReturnType<typeof newGraph>, from: string, to: string | undefined, part: GraphPart) => {
    const gate = to === undefined ? pathsGateId(from) : gateId(from, to);
    graph.addNode(gate, async (state: typeof State.State) => {
      const decision = waitFor(
        { kind: "approval", step: from, output: state.outputs[from]!, to: to === undefined ? state.next! : [to] },
        part,
      ) as ApprovalDecision;
      if (decision.approved)
        return {
          attempts: { [from]: 0 },
          forgiven: { [from]: 0 },
          spent: { [from]: noSpend() },
          feedback: { [from]: null },
          answers: { [from]: [] },
          conflicts: { [from]: [] },
          retry: null,
        };
      // The rejected attempt is gone from the shared context too: the Step starts again from what it inherited.
      const rejected = lastingContextOf(workflow, from);
      const kept = (rejected && state.contexts?.[rejected.id]) || [];
      // The last part is an earlier visit's when the rejected one left none.
      const last = kept.at(-1);
      const left = last?.step === from && (last.output === undefined || last.output === state.produced[from]);
      const dropped = rejected && left ? { contexts: { [rejected.id]: kept.slice(0, -1) } } : {};
      // A person decided this, so it does not count: the Step starts again with all its attempts.
      return {
        forgiven: { [from]: state.attempts[from] ?? 0 },
        feedback: { [from]: { output: state.outputs[from], errors: [], operatorComment: decision.comment ?? "" } },
        ...dropped,
        retry: from,
      };
    });
    const onward = to === undefined ? targets(from) : [to];
    graph.addConditionalEdges(
      id(gate),
      (state: typeof State.State) =>
        state.retry === from ? from : nodesFor(to === undefined ? state.next! : [to], part),
      [from, ...new Set(onward.map(part.nodeFor))] as never,
    );
  };
  const addWaysOut = (graph: ReturnType<typeof newGraph>, step: Step, part: GraphPart) => {
    const to = targets(step.id);
    const gates = approvals.filter((t) => t.from === step.id).map((t) => gateId(t.from, t.to));
    if (gates.length > 0 && parallel.some((p) => p.from === step.id)) gates.push(pathsGateId(step.id));
    graph.addConditionalEdges(
      id(step.id),
      (state: typeof State.State) => {
        if (state.limit?.step === step.id) return limitId(step.id);
        if (state.exhausted?.step === step.id) return exhaustedId(step.id);
        if (state.retry === step.id) return step.id;
        const next = state.next ?? [];
        if (next.length === 0) return END;
        if (!needsApproval(step.id, next)) return nodesFor(next, part);
        return next.length > 1 ? pathsGateId(step.id) : gateId(step.id, next[0]!);
      },
      [
        step.id,
        limitId(step.id),
        exhaustedId(step.id),
        ...new Set(to.length ? to.map(part.nodeFor) : [END]),
        ...gates,
      ] as never,
    );
  };
  const newGraph = () => new StateGraph(State);
  const buildPart = (part: GraphPart, start: string) => {
    const graph = newGraph();
    for (const step of part.steps) {
      addStep(graph, step, part);
      addPauses(graph, step, part);
      addWaysOut(graph, step, part);
    }
    for (const t of approvals) if (part.steps.some((s) => s.id === t.from)) addGate(graph, t.from, t.to, part);
    graph.addEdge(START, id(start));
    return graph;
  };
  /**
   * What a path hands back to the Run's state: only what its own Steps changed. The rest of its copy is as old as its
   * start, and would undo what the other paths did meanwhile.
   */
  const handBack = ({ steps }: ParallelPath, state: typeof State.State) => ({
    outputs: only(state.outputs, steps),
    produced: only(state.produced, steps),
    spent: only(state.spent, steps),
    attempts: only(state.attempts, steps),
    forgiven: only(state.forgiven, steps),
    feedback: only(state.feedback, steps),
    answers: only(state.answers, steps),
    contexts: only(
      state.contexts,
      steps.flatMap((step) => lastingContextOf(workflow, step)?.id ?? []),
    ),
    previous: state.previous,
  });

  const files = deps.pathWorktrees;
  /** Those of a Step's paths that work in a worktree of their own. With none, there is nothing to make or merge. */
  const apart = (own: ParallelPath[]) => own.filter((p) => files?.has(p.first));
  const outside: GraphPart = {
    steps: workflow.steps.filter((s) => !allPaths.some((p) => p.steps.includes(s.id))),
    nodeFor(target) {
      const starting = parallel.find((p) => p.paths.some((x) => x.first === target));
      if (!starting) return target;
      return apart(starting.paths).length > 0 ? startId(starting.from) : pathId(target);
    },
    dir: () => deps.worktreeDir,
    toolsFor: async (step) => deps.toolsFor?.(step),
  };
  const graph = buildPart(outside, workflow.steps[0].id);
  for (const { from, paths: own, joining } of parallel) {
    if (joining === undefined) continue;
    const writing = apart(own);
    for (const path of own) {
      const steps = workflow.steps.filter((s) => path.steps.includes(s.id));
      const { first } = path;
      const worktrees = writing.includes(path) ? files : undefined;
      const inside: GraphPart = {
        steps,
        nodeFor: (target) => (target === joining ? END : target),
        stopped: paths.stopped,
        ...(worktrees
          ? {
              dir: () => worktrees.dir(first),
              toolsFor: async (step) => (await worktrees.host(first, steps)).toolsFor(step),
            }
          : { dir: outside.dir, toolsFor: outside.toolsFor }),
      };
      const compiled = buildPart(inside, first).compile();
      graph.addNode(pathId(first), (state: typeof State.State, config: LangGraphRunnableConfig) =>
        paths.run(async () => {
          // Started even if no Step needs one yet, so that a server that doesn't start is known at once.
          await worktrees?.host(first, steps);
          const ended = (await compiled.invoke(state, config)) as typeof State.State;
          await worktrees?.arrived(first);
          return handBack(path, ended);
        }),
      );
      graph.addEdge(id(pathId(first)), id(writing.length > 0 ? joinId(from) : joining));
    }
    if (files && writing.length > 0) {
      /** Of these paths, the ones that were started this time, in the order of their Transitions. */
      const started = (some: ParallelPath[], state: typeof State.State) =>
        some.map((p) => p.first).filter((first) => state.next?.includes(first));
      graph.addNode(startId(from), async (state: typeof State.State) => {
        const firsts = started(writing, state);
        if (firsts.length > 0) await files.start(firsts);
        return {};
      });
      graph.addConditionalEdges(
        id(startId(from)),
        (state: typeof State.State) => started(own, state).map(pathId),
        own.map((p) => pathId(p.first)) as never,
      );
      // A node of its own, so that a Joining Step that runs again doesn't merge again.
      graph.addNode(joinId(from), async (state: typeof State.State) => {
        const firsts = started(writing, state);
        return { conflicts: { [joining]: firsts.length > 0 ? await files.join(firsts) : [] } };
      });
      graph.addEdge(id(joinId(from)), id(joining));
    }
    if (approvals.some((t) => t.from === from)) addGate(graph, from, undefined, outside);
  }
  return graph.compile({ checkpointer: deps.checkpointer ?? new MemorySaver() });
}
