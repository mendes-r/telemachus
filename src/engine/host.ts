/**
 * The seam every model loop goes through. Telemachus owns the system prompt, the tools, Turn counting, the Output and
 * the measurements. A host adapter only runs the model loop: it starts a session, sends messages, reports Turns, usage
 * and streamed text and reasoning, and stops when asked.
 */
export interface HostTool {
  name: string;
  description: string;
  /** JSON Schema of the arguments. */
  inputSchema: Record<string, unknown>;
  /** A call to this tool ends the Step (`extract`): the host should stop its loop after it. */
  endsStep?: boolean;
}

/** An image of an Answer, as everything that is written down names it. */
export interface ImageRef {
  id: string;
  /** Its media type, read from its content: PNG, JPEG, GIF or WebP. */
  type: string;
  /** In bytes. */
  size: number;
}

/**
 * An image as a model is given it. It is never written to disk: a host must not keep it in a file, a log or a session
 * that outlives `close`, and names it in its transcript by its `ImageRef`. The engine sets `keep` or `resume` for a
 * session that may hold one only for a host that says `keepsInMemory`.
 */
export interface HostImage extends ImageRef {
  /** Its bytes, as base64. */
  data: string;
}

/** What `send` delivers: a text, or one with the images it speaks of. */
export type UserMessage = string | { text: string; images: HostImage[] };

export const userMessage = (message: UserMessage): { text: string; images: HostImage[] } =>
  typeof message === "string" ? { text: message, images: [] } : message;

/** A text and its images as a transcript holds them: the images by name only. */
export const imageRefs = ({ text, images }: { text: string; images?: readonly ImageRef[] }) => ({
  text,
  ...(images?.length ? { images: images.map(({ id, type, size }): ImageRef => ({ id, type, size })) } : {}),
});

export interface ToolResult {
  text: string;
  /** Images that belong to the text: an Answer's. Only a host whose `whyNoImages` finds nothing in the way gets any. */
  images?: HostImage[];
  /** The call was refused or the tool failed; `text` says why. */
  isError?: boolean;
  /** The Step is over: stop the loop and let `send` resolve. */
  endsStep?: boolean;
}

export interface HostUsage {
  /** Every input token, cache reads and writes included. */
  inputTokens: number;
  outputTokens: number;
  /** What the host estimates these tokens would have cost over the API. Not money charged. */
  estimatedCostUsd?: number;
  /** Copilot AI credits spent. Absent when the host doesn't say. */
  credits?: number;
}

/**
 * One message of a Context Bound's transcript, in a form that doesn't belong to any host: a Context Bound's transcript is made of
 * these, stored with the Run and handed to a later session as `priorMessages`. The system prompt is never part of it.
 */
export interface TranscriptMessage {
  role: "user" | "assistant" | "tool";
  text: string;
  /** The tool calls of an `assistant` message. */
  toolCalls?: { id: string; name: string; args: unknown }[];
  /** The call a `tool` message answers. */
  toolCallId?: string;
  /** The tool a `tool` message answers. */
  name?: string;
  /** The images a `user` or `tool` message held. */
  images?: ImageRef[];
}

/** A `TranscriptMessage` as a session starts from it, with the images it holds. */
export interface PriorMessage extends TranscriptMessage {
  images?: HostImage[];
}

export interface SessionRequest {
  /** The model name as the Workflow gives it. */
  model: string;
  /** Replaces whatever system prompt the host has of its own. */
  systemPrompt: string;
  /**
   * Earlier messages of the Context Bound, which the session starts from: what the model already read, did and said.
   * Sent again as they are, ahead of whatever `send` is given. Absent for a session that starts from nothing.
   */
  priorMessages?: PriorMessage[];
  /**
   * The `handle` of a session an earlier Step kept: continue it instead of starting afresh. It already holds the
   * earlier messages, so `priorMessages` is absent. The session may be gone; `startSession` or the first `send` then
   * fails, and the engine starts again from the transcript.
   */
  resume?: string;
  /**
   * Leave the session where `resume` can find it after `close`. Set only for a Step in a Context Bound that a later
   * Step may continue; every other session is not persisted and is deleted on close (ADR 0006).
   */
  keep?: boolean;
  /** The only tools the model may be offered. Every call goes through `callTool`. */
  tools: HostTool[];
  /** Absolute path of the Run's worktree. */
  cwd: string;
  /** Aborted when the Run is cancelled or the engine refuses another Turn: stop, and let `send` settle. */
  signal: AbortSignal;
  /** The Step's Turn limit, for a host that has a backstop of its own. Absent means unlimited. */
  turnLimit?: number;
  /**
   * Runs one of `tools`. Refuses a tool that was not offered, and any call once the Step is over.
   * Rejects only when the Run is cancelled.
   */
  callTool(name: string, args: unknown, callId?: string, replyId?: string): Promise<ToolResult>;
  /**
   * Announces the tool calls of a reply, once the adapter knows them and before any runs if its SDK allows. May be
   * called again for the same `replyId` with more calls (Claude Code reports a reply block by block); the calls
   * add up. The engine answers every other call of a reply that calls an `endsStep` tool with `NOT_RUN`, and records
   * a refusal for a tool that was not offered, so the adapter never forwards a call it knows is refused. A call that
   * has already started when its siblings are announced still runs. An adapter that never calls this still works:
   * every call is judged on its own.
   */
  replyCalls(replyId: string, calls: { name: string; callId: string; args?: unknown }[]): void;
  /**
   * Call once per model call, as it starts. False means the model call must not happen (or, if the host only learns of
   * it afterwards, that the session must stop now): the Step has used its Turns, or already has its Output.
   */
  turnStarted(): boolean;
  /** The current Turn's model reply is complete, though its tools may still run. Sets when the Turn's chat span ends. */
  replyEnded(): void;
  /** Streamed text of a reply. */
  text(delta: string): void;
  /** Streamed reasoning of a reply, only if the host sends it at no extra cost. Shown live and never kept. */
  reasoning(delta: string): void;
  /** Tokens spent since the last report. Added up, and accepted even after the session was told to stop. */
  usage(usage: HostUsage): void;
  /**
   * The host compacted the context because it outgrew the model's context window: the model now sees a summary
   * of what came before. Call once per compaction, with the context sizes when the host knows them. Only a host that
   * compacts its own context does; one that can't throws `ContextOverflowError` instead.
   */
  compacted(info: { tokensBefore?: number; tokensAfter?: number }): void;
  /**
   * The Provider refused a model call because of an image, and the host's runtime made the call again by itself without
   * it. May be called again each time that happens. A host that is told of the refusal instead throws
   * `ImageRefusedError`, and the engine does the rest.
   */
  imageLeftOut(): void;
}

export interface HostSession {
  /**
   * Sends user messages and runs the host's loop until it stops: a reply with no tool calls, a tool result with
   * `endsStep`, or `turnStarted` returning false. Resolves to the text of the last reply only.
   * `messages` is empty when the Step has nothing to hand over besides the system prompt; a host that needs a prompt
   * sends BEGIN_MESSAGE. A later `send` continues the same session.
   */
  send(messages: UserMessage[]): Promise<string>;
  /**
   * The messages this session added after `priorMessages`, prompts sent, replies and tool results included, in order.
   * Called before `close`. A host that can't say leaves it out; a Context Bound then carries nothing past its Step.
   */
  transcript?(): TranscriptMessage[];
  /**
   * The host's own name for this session, once it has one: what `SessionRequest.resume` takes later. A host that
   * can't resume leaves it out. Called before `close`.
   */
  handle?(): string | undefined;
  /** Ends the session. Whether the host keeps it for a later resume is decided by `SessionRequest.keep`, not here. */
  close(): Promise<void>;
}

/** A model a subscription Provider offers, under the Provider's own id. */
export interface HostModel {
  id: string;
  name: string;
}

/** What a host says about the user's login. */
export interface HostStatus {
  /** Why the login can't be used, naming how to sign in; absent when it can. */
  problem?: string;
  /** What the host's runtime said went wrong, kept apart from `problem` because it is never sent to a model. */
  detail?: string;
  /** The models the signed-in user may pick; none when signed out. */
  models: HostModel[];
}

/**
 * A host runs on the user's own login, in the merged environment every Provider reads (see `connections.ts`). Each
 * adapter strips the variables that would change who is billed, where requests go or which model answers.
 */
export interface HostAdapter {
  /**
   * Who is signed in and what they may pick, asked in one go and without calling a model. The engine caches the answer
   * and owns the timeout and the wording for a check that fails, so this may simply reject.
   */
  status?(): Promise<HostStatus>;
  /**
   * Why `model` can't be given images, in words that follow "Images can't be attached: "; undefined when it can, or
   * when that is only known by trying. Asked each time a Step that may ask starts, so it must be quick and not reject.
   * A host without it is given none.
   */
  whyNoImages?(model: string): Promise<string | undefined>;
  /**
   * The sessions it keeps never reach the disk, so one that may hold an image can be kept and resumed (ADR 0010).
   * Absent when they do, or may.
   */
  keepsInMemory?: true;
  startSession(request: SessionRequest): Promise<HostSession>;
  /** Deletes a session that was kept (or resumed) and is not wanted any more. Never rejects for a session that is gone. */
  discard?(handle: string): Promise<void>;
  /** Stops anything long-lived the adapter keeps. Called when the engine closes. */
  close?(): Promise<void>;
}

/**
 * What the engine answers, without running anything, to the other calls of a reply that also calls an `endsStep`
 * tool.
 */
export const NOT_RUN: ToolResult = { text: "Not run: this reply submits the Step's Output.", isError: true };

/** Why a host that has no `whyNoImages` can't be given images. */
export const NO_IMAGES_HERE = "not available on this Provider yet";

/** What a host that needs a non-empty first prompt sends. */
export const BEGIN_MESSAGE = "Begin.";

/**
 * A Run that fails by the Workflow's own doing, such as a Step that used all its Turns. Any other failure is the
 * Provider's or the machine's, which a Measurement does not hold against the Workflow.
 */
export class WorkflowFailure extends Error {}

/**
 * Thrown by `send` when the context is larger than the model's context window and the host can't compact it.
 * The engine fails the Run with a reason that names the Context Bound and the Step.
 */
export class ContextOverflowError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "ContextOverflowError";
  }
}

/**
 * Thrown by `send` when the Provider refused a model call because of an image it held, and only when it says so: any
 * other failure is thrown as it is. The engine goes on in a new session without the images. The message is ours, so
 * nothing the Provider quotes of the request reaches a record or a trace.
 */
export class ImageRefusedError extends Error {
  constructor(
    /** What the Provider said: thrown instead when the context holds no image to blame. */
    readonly refusal: unknown,
    /** The refused call was already reported with `turnStarted`, so it isn't counted again. */
    readonly turnCounted: boolean,
  ) {
    super("The Provider refused an image");
    this.name = "ImageRefusedError";
  }
}

/** A subscription's limit, as what it interrupted reports it. */
export interface SubscriptionLimit {
  reason: string;
  /** When the limit resets, as an ISO 8601 time, if the host says. */
  resetsAt?: string;
}

/** Thrown by `startSession` or `send` when the subscription's limit is reached: the Run pauses instead of failing. */
export class LimitReachedError extends Error {
  constructor(
    reason: string,
    /** When the limit resets, as an ISO 8601 time, if the host says. */
    readonly resetsAt?: string,
  ) {
    super(reason);
    this.name = "LimitReachedError";
  }
}
