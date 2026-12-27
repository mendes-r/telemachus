/**
 * The Step runner: what a Step is told and offered, and the one attempt at its Output its host makes with that. Which Step
 * runs when, and what becomes of its Output, is the graph's (interpreter.ts).
 */
import type { StructuredToolInterface } from "@langchain/core/tools";
import { toJsonSchema } from "@langchain/core/utils/json_schema";
import { z } from "zod";
import type { Span } from "@opentelemetry/api";
import { imageCount } from "./answer-image-rules.js";
import { conflictsText, type PathConflict } from "./path-conflicts.js";
import { objectSchema, type neededFields } from "./output-fields.js";
import type { HeldImages } from "./held-images.js";
import {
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
} from "./operator-questions.js";
import type { RunEvent } from "./runs.js";
import type { RunningCalls } from "./running-calls.js";
import { setTurns, type Telemetry } from "./telemetry.js";
import { isMcpTool } from "./tool-names.js";
import type { Step, Workflow } from "./workflow-schema.js";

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
export interface Feedback {
  output: string;
  /** How the Output differs from what the Step declares. */
  errors: string[];
  /** The conflict markers it left, for a Joining Step. */
  markers?: string[];
  operatorComment?: string;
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
