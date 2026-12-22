import type { Span } from "@opentelemetry/api";
import {
  imageRefs,
  LimitReachedError,
  type HostAdapter,
  type HostSession,
  type HostTool,
  type HostUsage,
  type PriorMessage,
  type SessionRequest,
  type TranscriptMessage,
  type UserMessage,
  NOT_RUN,
  type ToolResult,
  type SubscriptionLimit,
} from "./host.js";
import type { ModelSpec } from "./providers.js";
import { fail, setUsage, type Telemetry } from "./telemetry.js";

/** Where a unit's spans go: children of `span`. */
export type Trace = { telemetry: Telemetry; span: Span };

/** A tool the loop offers: what the host is told about it, and Telemachus's code that runs it. */
export interface TurnTool extends HostTool {
  /** A tool with `endsStep` returns the Output it ends the loop with. It is never passed on to the host. */
  run(args: unknown, callId?: string): Promise<ToolResult & { output?: string }>;
}

/** What the loop reports as it goes. The caller turns these into Run events; a judge has none to report. */
export type TurnEvent =
  | { type: "turn"; turn: number }
  | { type: "text"; delta: string }
  /** An empty `delta` says the reasoning is over. */
  | { type: "reasoning"; delta: string }
  | { type: "refused"; tool: string; args: unknown; result: string }
  | { type: "compacted"; tokensBefore?: number; tokensAfter?: number };

export interface TurnsRequest {
  host: HostAdapter;
  /** The model, for the chat spans. */
  model: ModelSpec;
  systemPrompt: string;
  /** What the first `send` carries; empty when the unit has nothing to hand over beyond the system prompt. */
  opening: UserMessage[];
  /** Earlier messages the session starts from; see `SessionRequest.priorMessages`. */
  priorMessages?: PriorMessage[];
  /**
   * A kept session to continue instead of replaying `priorMessages`. If the host can't resume it, the unit starts
   * again from `priorMessages`.
   */
  resume?: string;
  /** Ask the host to keep the session after the unit, for a later `resume`. */
  keep?: boolean;
  /** The only tools the model is offered. A call to any other is refused. */
  tools: TurnTool[];
  /** Tools that answer when called although they are not offered: they record their own refusal. */
  unoffered?: TurnTool[];
  /** `Infinity` for unlimited. */
  turnLimit: number;
  cwd: string;
  /** Aborted when the Run is cancelled: no further model or tool calls. */
  signal?: AbortSignal;
  /** Chat spans are opened under `span`. */
  trace?: Trace;
  emit?(event: TurnEvent): void;
}

export interface TurnsResult {
  /** Absent when the unit used all its Turns without one, or was interrupted by `limit`. */
  output?: string;
  /** Raw usage: callers get cost from the Provider catalog. */
  usage: Required<HostUsage>;
  turns: number;
  /** How big the context was after the last model call: what that call was sent and what it said back. */
  contextTokens: number;
  /** What the session added to the context, when the host can say; see `HostSession.transcript`. */
  transcript?: TranscriptMessage[];
  /** The host's name for the session it kept, when `keep` was asked and the unit has its Output. */
  sessionHandle?: string;
  /** The subscription limit that interrupted the unit. */
  limit?: SubscriptionLimit;
}

const SUBMIT_PROMPT = (tool: string) => `Submit your final Output by calling the ${tool} tool.`;
const OVER: ToolResult = { text: "This Step is over; no more tools can be run.", isError: true, endsStep: true };

/**
 * The Turn loop of a Step or the Guide, and the only implementer of `SessionRequest`: dispatches tool calls,
 * refuses what was not offered, counts Turns against the limit, totals usage and opens chat spans. A host only maps
 * its SDK's events onto it.
 */
export async function runTurns(req: TurnsRequest): Promise<TurnsResult> {
  const { turnLimit, signal, trace, emit } = req;
  /** Every tool that can be called, with whether the model was offered it. Offered tools win a name clash. */
  const known = new Map<string, { tool: TurnTool; offered: boolean }>([
    ...(req.unoffered ?? []).map((tool) => [tool.name, { tool, offered: false }] as const),
    ...req.tools.map((tool) => [tool.name, { tool, offered: true }] as const),
  ]);
  const ender = req.tools.find((t) => t.endsStep);
  const usage: Required<HostUsage> = { inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0, credits: 0 };
  let turns = 0;
  let contextTokens = 0;
  let ended: string | undefined;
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

  const refusal = (name: string) =>
    `Tool "${name}" is not available to this Step. Available tools: ${req.tools.map((t) => t.name).join(", ") || "none"}.`;
  /** Per reply, the call that submits the Output; every other call of that reply is not run. */
  const submitting = new Map<string, string>();
  /** Calls the engine started when a reply was announced (refusals, unoffered tools), by call id. */
  const settled = new Map<string, Promise<ToolResult>>();
  const dispatch = async (name: string, args: unknown, callId?: string): Promise<ToolResult> => {
    if (ended !== undefined || exhausted) return OVER;
    const found = known.get(name)?.tool;
    if (found) {
      const { output, ...result } = await found.run(args, callId);
      if (result.endsStep && !result.isError && output !== undefined) ended = output;
      return result;
    }
    // Enforcement lives here, not in the prompt: a tool that was not offered is never run.
    const text = refusal(name);
    emit?.({ type: "refused", tool: name, args, result: text });
    return { text, isError: true };
  };
  const endsStep = (name: string) => known.get(name)?.offered === true && known.get(name)!.tool.endsStep === true;

  /** Reasoning was reported and its reply has not ended yet. */
  let reasoning = false;

  const request: SessionRequest = {
    model: req.model.model,
    systemPrompt: req.systemPrompt,
    ...(req.keep ? { keep: true } : {}),
    tools: req.tools.map(({ name, description, inputSchema, endsStep }) => ({
      name,
      description,
      inputSchema,
      endsStep,
    })),
    cwd: req.cwd,
    signal: signal ? AbortSignal.any([signal, stop.signal]) : stop.signal,
    ...(turnLimit === Infinity ? {} : { turnLimit }),
    replyCalls(replyId, calls) {
      const submit = submitting.get(replyId) ?? calls.find((c) => endsStep(c.name))?.callId;
      if (submit !== undefined) submitting.set(replyId, submit);
      // A call to a tool that was not offered is answered here: some SDKs reject it themselves and never forward it.
      for (const call of calls) {
        if (submit !== undefined || known.get(call.name)?.offered || settled.has(call.callId)) continue;
        const answer = dispatch(call.name, call.args ?? {}, call.callId);
        answer.catch(() => {});
        settled.set(call.callId, answer);
      }
    },
    async callTool(name, args, callId, replyId) {
      // The graph stops waiting for a cancelled Run, but a host's loop would carry on without this check.
      signal?.throwIfAborted();
      const submit = replyId === undefined ? undefined : submitting.get(replyId);
      if (submit !== undefined && callId !== submit) return NOT_RUN;
      return (callId === undefined ? undefined : settled.get(callId)) ?? dispatch(name, args, callId);
    },
    turnStarted() {
      signal?.throwIfAborted();
      if (ended !== undefined || turns >= turnLimit) {
        exhausted ||= ended === undefined;
        stop.abort();
        return false;
      }
      closeChat();
      turns++;
      emit?.({ type: "turn", turn: turns });
      if (trace)
        chat = { span: trace.telemetry.chatSpan(trace.span, req.model), usage: { inputTokens: 0, outputTokens: 0 } };
      return true;
    },
    replyEnded() {
      if (reasoning) emit?.({ type: "reasoning", delta: "" });
      reasoning = false;
      if (chat) chat.replyEnd = Date.now();
    },
    text(delta) {
      emit?.({ type: "text", delta });
    },
    reasoning(delta) {
      if (!delta) return;
      reasoning = true;
      emit?.({ type: "reasoning", delta });
    },
    compacted({ tokensBefore, tokensAfter }) {
      // The context is now smaller than the last model call said, which a later Step inherits.
      if (tokensAfter !== undefined) contextTokens = tokensAfter;
      emit?.({
        type: "compacted",
        ...(tokensBefore !== undefined ? { tokensBefore } : {}),
        ...(tokensAfter !== undefined ? { tokensAfter } : {}),
      });
    },
    usage(spent) {
      usage.estimatedCostUsd += spent.estimatedCostUsd ?? 0;
      usage.credits += spent.credits ?? 0;
      if (spent.inputTokens > 0) contextTokens = spent.inputTokens + spent.outputTokens;
      for (const total of [usage, chat?.usage]) {
        if (!total) continue;
        total.inputTokens += spent.inputTokens;
        total.outputTokens += spent.outputTokens;
      }
    },
  };

  let output: string | undefined;
  let transcript: TranscriptMessage[] | undefined;
  /** The kept session to continue; given up on when it can't be, and the transcript is replayed instead. */
  let resuming = req.resume;
  /** The session's name, for a session that is to be kept. */
  let sessionHandle: string | undefined;
  /** Throws away a session the host kept, or resumed, that nothing will continue. */
  const discard = async (handle: string | undefined) => {
    if (handle) await req.host.discard?.(handle).catch(() => {});
  };
  let limited: TurnsResult["limit"];
  for (;;) {
    let session: HostSession | undefined;
    let usable = false;
    let handle: string | undefined;
    let resumeFailed = false;
    delete request.resume;
    delete request.priorMessages;
    if (resuming) request.resume = resuming;
    else if (req.priorMessages?.length) request.priorMessages = req.priorMessages;
    try {
      session = await req.host.startSession(request);
      let prompts: UserMessage[] = req.opening;
      while (output === undefined) {
        const reply = await session.send(prompts);
        signal?.throwIfAborted();
        if (ended !== undefined) output = ended;
        else if (exhausted) break;
        else if (!ender) output = reply;
        else if (turns >= turnLimit) break;
        else prompts = [SUBMIT_PROMPT(ender.name)];
      }
      closeChat();
      // The transcript is stored with the Run: whatever the host reports, an image's bytes never go into it.
      transcript = session.transcript?.().map((m) => ({ ...m, ...imageRefs(m) }));
      usable = output !== undefined;
    } catch (e) {
      closeChat(e);
      signal?.throwIfAborted();
      // A host may fail its own session when told to stop; the unit's fate is already decided then.
      if (ended !== undefined) {
        output = ended;
        usable = true;
      } else if (e instanceof LimitReachedError) limited = { reason: e.message, resetsAt: e.resetsAt };
      // Nothing was asked of the model yet, so the failure is the resume's: the transcript is the way back.
      else if (resuming && turns === 0) resumeFailed = true;
      else if (!exhausted) throw e;
    } finally {
      handle = session?.handle?.();
      await session?.close().catch(() => {});
      // A kept session stays only for a Step that has its Output; any other, and any resumed one that is done, goes.
      if (usable && request.keep) sessionHandle = handle;
      // (The session that was resumed is the caller's to delete: it may be kept again.)
      else if ((request.keep || request.resume) && handle !== req.resume) await discard(handle);
    }
    if (!resumeFailed) break;
    await discard(resuming);
    resuming = undefined;
  }
  if (limited) return { usage, turns, contextTokens, limit: limited };
  return {
    ...(output !== undefined ? { output } : {}),
    usage,
    turns,
    contextTokens,
    ...(transcript ? { transcript } : {}),
    ...(sessionHandle ? { sessionHandle } : {}),
  };
}
