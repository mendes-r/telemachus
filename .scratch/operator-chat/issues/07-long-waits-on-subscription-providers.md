# 07: Long waits on subscription Providers

**What to build:** An **Operator Question** holds a tool call open for as long as the **Operator** takes. Each adapter must neither give up on that call nor move it to the background and carry on without the answer.

What the SDKs' type definitions say (nothing has run against a real session):

- Claude Agent SDK: in-process tool calls are "effectively unbounded by default", unless `MCP_TOOL_TIMEOUT` or a per-server `timeout` is set. A per-server `disableAutoBackground` option exists, undocumented.
- Copilot SDK: no limit is documented for tools Telemachus defines; its `timeout` applies to MCP servers only, and the session idle timeout is off unless set.
- API **Providers**: Telemachus runs the loop and waits. A long wait only lets the prompt cache expire, so the next Turn reads more input tokens.

**Blocked by:** 02

**Status:** resolved

- [x] The Claude Code adapter sets `disableAutoBackground` on its in-process server, and no tool-call timeout of its own.
- [x] The smoke tests gain a **Step** that asks, with an answer sent after 5 minutes, on each subscription **Provider**. The **Step** must receive the answer and finish.
- [x] `docs/subscription-providers.md` lists it under "what to watch", with where to look if it fails.
- [x] The smoke tests are run by the user, on their own subscriptions, and the result is recorded here. Result (reported by the user, 2026-12-06): passed, with no further detail given.

**Note:** The adapter option, its test, the smoke-test **Steps** and the doc entry are done. The user ran the smoke tests and reported they passed.
