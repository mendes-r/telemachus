import {
  LimitReachedError,
  type HostAdapter,
  type HostUsage,
  type SessionRequest,
  type ToolResult,
} from "../../src/engine/index.js";
import type { HostSession, TranscriptMessage } from "../../src/engine/host.js";

/** One scripted Turn: what the model says and which of Telemachus's tools it calls, or the subscription limit. */
export interface FakeTurn {
  /** Reasoning the model streams before its reply. */
  reasoning?: string;
  text?: string;
  calls?: { name: string; args?: unknown }[];
  /** The adapter never announces this reply's calls with `replyCalls`: each call is judged on its own. */
  unannounced?: boolean;
  usage?: HostUsage;
  /** The subscription limit is reached during this Turn, after its text and usage. */
  limit?: { reason: string; resetsAt?: string };
}

export interface FakeSession {
  request: SessionRequest;
  /** The messages of each `send`, in order. */
  sent: string[][];
  results: ToolResult[];
  closed: boolean;
}

/**
 * A host adapter that runs a scripted sequence of Turns the way a subscription host runs its own loop: it calls
 * Telemachus's tools by name and carries on until a reply calls none, a tool ends the Step, or the engine says stop.
 */
export class FakeHost implements HostAdapter {
  sessions: FakeSession[] = [];
  /** Turns actually run. */
  turns = 0;
  closed = false;

  constructor(public script: FakeTurn[]) {}

  async startSession(request: SessionRequest): Promise<HostSession> {
    const session: FakeSession = { request, sent: [], results: [], closed: false };
    this.sessions.push(session);
    const said: TranscriptMessage[] = [];
    return {
      transcript: () => said,
      send: async (messages: string[]) => {
        session.sent.push(messages);
        said.push(...messages.map((text) => ({ role: "user" as const, text })));
        for (;;) {
          if (!request.turnStarted()) return "";
          const turn = this.script.shift();
          if (!turn) throw new Error("FakeHost: script exhausted");
          this.turns++;
          if (turn.reasoning) request.reasoning(turn.reasoning);
          if (turn.text) request.text(turn.text);
          if (turn.text) said.push({ role: "assistant", text: turn.text });
          if (turn.usage) request.usage(turn.usage);
          request.replyEnded();
          if (turn.limit) throw new LimitReachedError(turn.limit.reason, turn.limit.resetsAt);
          if (!turn.calls?.length) return turn.text ?? "";
          const replyId = `r${this.turns}`;
          const ids = turn.calls.map((_, i) => `${replyId}c${i}`);
          if (!turn.unannounced)
            request.replyCalls(
              replyId,
              turn.calls.map((c, i) => ({ name: c.name, callId: ids[i], args: c.args ?? {} })),
            );
          let ended = false;
          for (const [i, call] of turn.calls.entries()) {
            const result = await request.callTool(call.name, call.args ?? {}, ids[i], replyId);
            session.results.push(result);
            ended ||= !!result.endsStep;
          }
          if (ended) return turn.text ?? "";
        }
      },
      close: async () => void (session.closed = true),
    };
  }

  async close() {
    this.closed = true;
  }
}
