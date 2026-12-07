# Host adapters map SDK events; the engine decides which calls run

[ADR 0006](0006-subscription-providers-run-only-the-model.md) put enforcement in Telemachus's code rather than in each host's permissions. In practice each adapter still re-implemented part of it:

- "a reply that calls `extract` runs nothing else" was written three times (the chat-model host, Claude Code, Copilot);
- "record a refusal for a tool that was not offered" was written twice;
- the host status was split over two optional methods (`signInProblem`, `listModels`), which made Claude Code start its probe twice.

So the `HostAdapter` contract shrinks to mapping SDK events. An adapter reports Turns, usage, streamed text and reasoning, and the end of a reply. It tags each tool call with the reply it belongs to (`callTool(name, args, callId, replyId)`) and announces a reply's calls once it knows them (`replyCalls(replyId, calls)`). Status is one `status(): { problem?, models }`, which the engine caches. The engine's Turn loop decides which calls run and records every refusal, the same way on every Provider.

## Considered Options

- **Keep the rules in each adapter**: no contract change, but every new Provider re-implements enforcement, and the three copies have already drifted (Claude Code's is "best effort", Copilot's is exact).
- **The adapter hands the engine a whole reply before anything runs**: exact everywhere, but Claude Code reports a reply block by block and may start a tool before the `extract` block arrives. The adapter can't promise a whole reply.

## Consequences

- On Claude Code, a call that starts before the `extract` block arrives still runs. This is the same limit as before, but it is now stated once, in the engine.
- An adapter that never calls `replyCalls` still works: every call it forwards is judged on its own.
- Adapter tests check only the event mapping. The rules are tested once, against the fake host.
