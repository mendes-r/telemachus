import type { HostAdapter, SessionRequest } from "../../src/engine/index.js";

/** What an adapter asked of the engine about tool calls, in order. */
export type ToolCallReport =
  | { type: "replyCalls"; replyId: string; calls: { name: string; callId: string }[] }
  | { type: "callTool"; name: string; callId?: string; replyId?: string };

/** Wraps a host adapter so a test can see how it mapped its SDK's events onto the engine's `SessionRequest`. */
export function spyOnToolCalls(host: HostAdapter) {
  const reports: ToolCallReport[] = [];
  const spy: HostAdapter = {
    ...host,
    status: host.status?.bind(host),
    close: host.close?.bind(host),
    startSession(request: SessionRequest) {
      return host.startSession({
        ...request,
        callTool(name, args, callId, replyId) {
          reports.push({ type: "callTool", name, callId, replyId });
          return request.callTool(name, args, callId, replyId);
        },
        replyCalls(replyId, calls) {
          reports.push({ type: "replyCalls", replyId, calls: calls.map(({ name, callId }) => ({ name, callId })) });
          request.replyCalls(replyId, calls);
        },
      });
    },
  };
  return { host: spy, inner: host, reports };
}
