# 03: The engine decides which calls in a reply run

**What to build:** The rule "a reply that calls `extract` runs nothing else" is written three times:
- `chatModelHost`'s `final`;
- Claude Code's `replyOf` / `submitting` / `endingCalls` / `skipped` at `claude-code-host.ts:141-157`;
- Copilot's `skipped` at `copilot-host.ts:262-276`.

The rule "record a refusal for a tool that was not offered" is written twice (`claude-code-host.ts:236-238`, `copilot-host.ts:271-275`). Move both rules into `runTurns` (ticket 02), as [ADR 0008](../../../docs/adr/0008-host-adapters-map-sdk-events-the-engine-decides.md) records:

- `SessionRequest.callTool(name, args, callId, replyId)`: each call names its reply.
- `SessionRequest.replyCalls(replyId, calls)`: the adapter announces a reply's calls once it knows them. The engine skips the other calls of a reply that calls an `endsStep` tool, answering them with `NOT_RUN`, and records a refusal for any tool that was not offered.
- Adapters keep only the mapping of SDK events onto `turnStarted`, `usage`, `text`, `replyEnded`, `replyCalls` and `callTool`.

Claude Code stays best effort for a call that starts before the `extract` block arrives. This is stated once, in the engine.

**Blocked by:** 02

**Status:** resolved

- [x] No adapter decides whether a call runs or records a refusal. `skipped`, `submitting`, `endingCalls` and their Copilot and chat-model counterparts are gone.
- [x] `turn-loop.test.ts` covers, with `FakeHost`: a reply with `extract` and siblings, where the siblings get `NOT_RUN`; a call to a tool that wasn't offered, recorded as refused; and an adapter that never calls `replyCalls`.
- [x] `claude-code-provider.test.ts` and `copilot-provider.test.ts` keep only event-mapping cases: each SDK event maps onto the right `SessionRequest` call, with the right `replyId`. Their sibling-skip and refusal cases are deleted.
- [x] `docs/subscription-providers.md` checked; updated if it describes the old split.
- [x] `npm run check` passes. The smoke tests are not run unless asked.
