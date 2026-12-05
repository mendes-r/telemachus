import { LimitReachedError, type HostAdapter, type SessionRequest, type ToolResult } from "../../src/engine/index.js";

/** One scripted Turn: what the model says and which of Telemachus's tools it calls, or the subscription limit. */
export interface FakeTurn {
  text?: string;
  calls?: { name: string; args?: unknown }[];
  usage?: { inputTokens: number; outputTokens: number };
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

  async startSession(request: SessionRequest) {
    const session: FakeSession = { request, sent: [], results: [], closed: false };
    this.sessions.push(session);
    return {
      send: async (messages: string[]) => {
        session.sent.push(messages);
        for (;;) {
          if (!request.turnStarted()) return "";
          const turn = this.script.shift();
          if (!turn) throw new Error("FakeHost: script exhausted");
          this.turns++;
          if (turn.text) request.text(turn.text);
          if (turn.usage) request.usage(turn.usage);
          request.replyEnded();
          if (turn.limit) throw new LimitReachedError(turn.limit.reason, turn.limit.resetsAt);
          if (!turn.calls?.length) return turn.text ?? "";
          for (const call of turn.calls) {
            const result = await request.callTool(call.name, call.args ?? {});
            session.results.push(result);
            if (result.endsStep) return turn.text ?? "";
          }
        }
      },
      close: async () => void (session.closed = true),
    };
  }

  async close() {
    this.closed = true;
  }
}
