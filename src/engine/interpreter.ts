import type { StructuredToolInterface } from "@langchain/core/tools";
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
import { createFileTools } from "./file-tools.js";
import { createShellTool } from "./shell-tool.js";
import type { Confinement } from "./confinement.js";
import { lastingContextOf } from "./bound-shape.js";
import type { PathsUnderWay } from "./edited-workflow.js";
import { parallelPathsFrom, type ParallelPath } from "./parallel-paths.js";
import { markersLeft, type PathConflict } from "./path-conflicts.js";
import type { PathWorktrees } from "./path-worktrees.js";
import { RunningPaths, unlessAborted } from "./running-paths.js";
import { missingHandedOn, neededFields, outputHandedOn, routeFor } from "./output-fields.js";
import type { KeptSessions } from "./kept-sessions.js";
import { HeldImages } from "./held-images.js";
import {
  ContextOverflowError,
  NO_IMAGES_HERE,
  WorkflowFailure,
  type HostAdapter,
  type TranscriptMessage,
} from "./host.js";
import type { ModelSpec } from "./providers.js";
import type { OperatorAnswer, OperatorQuestions } from "./operator-questions.js";
import { runStep, validateOutput, type Feedback, type LimitHit, type SkillDef, type StepContext } from "./run-step.js";
import type { RunEvent } from "./runs.js";
import { STOPPED_CALL_TEXT, type RunningCalls } from "./running-calls.js";
import { fail, setUsage, type Telemetry } from "./telemetry.js";
import { type Step, type Workflow } from "./workflow-schema.js";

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
  pathWorktrees?: Pick<PathWorktrees, "has" | "start" | "ensure" | "dir" | "host" | "arrived" | "join">;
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

/** The node that makes the worktrees of the Parallel Paths a Step starts, if any, once nothing can send the Run back into it. */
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
    /** The Parallel Paths that have started and not joined: a Run paused in them can go on only while they are so. */
    underWay: Annotation<PathsUnderWay | null>({ reducer: (_, b) => b, default: () => null }),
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
    const severalWaysOut = targets(step.id).length > 1;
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
      if (attempt === 1 && !resumed)
        for (const { path, aside } of conflicts)
          if (aside) deps.emit({ type: "kept-aside", step: step.id, path, ...aside });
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
      if (severalWaysOut && next.length === 0 && errors.length === 0)
        errors.push(`"${step.decidedBy}" has a value that takes no Transition`);
      if (severalWaysOut && next.length > 0) errors.push(...missingHandedOn(workflow, step, output));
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
  const outside: GraphPart = {
    steps: workflow.steps.filter((s) => !allPaths.some((p) => p.steps.includes(s.id))),
    nodeFor(target) {
      const starting = parallel.find((p) => p.paths.some((x) => x.first === target));
      if (!starting) return target;
      return files ? startId(starting.from) : pathId(target);
    },
    dir: () => deps.worktreeDir,
    toolsFor: async (step) => deps.toolsFor?.(step),
  };
  const graph = buildPart(outside, workflow.steps[0].id);
  for (const { from, paths: own, joining } of parallel) {
    if (joining === undefined) continue;
    for (const path of own) {
      const steps = workflow.steps.filter((s) => path.steps.includes(s.id));
      const { first } = path;
      const worktrees = files?.has(first) ? files : undefined;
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
          // One that could not change files when it started may do so now: the Workflow was edited while the Run was paused.
          await worktrees?.ensure(first);
          // Started even if no Step needs one yet, so that a server that doesn't start is known at once.
          await worktrees?.host(first, steps);
          const ended = (await compiled.invoke(state, config)) as typeof State.State;
          await worktrees?.arrived(first);
          return handBack(path, ended);
        }),
      );
      graph.addEdge(id(pathId(first)), id(files ? joinId(from) : joining));
    }
    // Also when no path works in a worktree of its own: that can change while the Run is paused in one of them, and it goes
    // on from the nodes it was at.
    if (files) {
      /** The paths that were started this time, in the order of their Transitions. */
      const started = (state: typeof State.State) =>
        own.map((p) => p.first).filter((first) => state.next?.includes(first));
      graph.addNode(startId(from), async (state: typeof State.State) => {
        const firsts = started(state);
        await files.start(firsts.filter((first) => files.has(first)));
        return { underWay: { from, firsts, joining } };
      });
      graph.addConditionalEdges(
        id(startId(from)),
        (state: typeof State.State) => started(state).map(pathId),
        own.map((p) => pathId(p.first)) as never,
      );
      // A node of its own, so that a Joining Step that runs again doesn't merge again.
      graph.addNode(joinId(from), async (state: typeof State.State) => {
        return { conflicts: { [joining]: await files.join(started(state)) }, underWay: null };
      });
      graph.addEdge(id(joinId(from)), id(joining));
    }
    if (approvals.some((t) => t.from === from)) addGate(graph, from, undefined, outside);
  }
  return graph.compile({ checkpointer: deps.checkpointer ?? new MemorySaver() });
}
