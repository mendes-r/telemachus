# 03: The Claude Code Provider

**What to build:** A **Step** or **Eval** with `provider: claude-code` runs through the Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`, which ships its own runtime), using the user's Claude Code login. No `ANTHROPIC_API_KEY` is needed. The adapter plugs into the seam from ticket 02.

The session is locked down so it adds nothing to what the **Step** declared ([ADR 0006](../../../docs/adr/0006-subscription-providers-run-only-the-model.md)):

- `tools: []`: no built-in tools.
- `settingSources: []`: no user, project or local settings, CLAUDE.md or hooks.
- `strictMcpConfig: true` and `skills: []`: no discovered MCP servers or skills.
- `systemPrompt`: the **Step**'s own prompt as a string, which replaces Claude Code's.
- `cwd`: the **Run**'s worktree.
- Telemachus's tools are offered through an in-process SDK MCP server (`createSdkMcpServer`), allowed with `allowedTools` and `permissionMode: "dontAsk"`, so nothing prompts and nothing else runs.
- `maxTurns` is passed only as a backstop when the **Step** has a number. The engine's own count is what fails the **Step**.

Usage and cost:

- Tokens come from `modelUsage`.
- The cost figure is the SDK's `total_cost_usd`, recorded as an *estimated* cost, not as real USD.

Subscription limits:

- An assistant error of `rate_limit` or `billing_error` is reported to the seam as "limit reached".
- The reset time comes from the latest rate-limit event's `resets_at`.

**Blocked by:** 02

**Status:** resolved

- [ ] The adapter runs a text **Step** and a JSON **Step** end to end against the real SDK in a manual or opt-in smoke test that is skipped without a login. CI stays offline.
- [x] A unit test with the SDK's `query` replaced checks the options sent: no built-in tools, no setting sources, strict MCP, no skills, the **Step**'s prompt as the system prompt, the worktree as `cwd`, and only Telemachus's tools allowed.
- [x] Turns are reported per assistant message. Abort stops the SDK query when the engine's limit is reached.
- [x] Usage maps to the Measure's tokens, and `total_cost_usd` maps to an estimated-cost field that is separate from `costUsd`. Ticket 05 shows it.
- [x] `rate_limit` and `billing_error` map to "limit reached", with `resets_at` when known. Other errors fail the **Step** as today.
- [x] Validation flags a `claude-code` **Step** when Claude Code isn't signed in. The problem tells the user to run `claude` and sign in, and the **Workflow** can still be saved.
- [x] An **Eval** judge can use `claude-code`.
- [x] Model names are Claude Code's own ids.

## Comments

Anthropic's docs don't allow third-party products to offer claude.ai login without approval. Driving the unmodified Claude Code on the user's own machine with their own login is the grey area accepted in ADR 0006, for personal use only.

Organisation-managed Claude Code policy and `~/.claude.json` are still read by the SDK. On a personal machine that is expected to be nothing.

Facts above were checked against `@anthropic-ai/claude-agent-sdk` 0.3.337's type definitions. Re-check option names when implementing.

**Smoke test not run.** `test/engine/claude-code-smoke.test.ts` is written but has never been run, because it spends the subscription, so its criterion stays unticked. Run it with `TELEMACHUS_CLAUDE_SMOKE=1 npx vitest run claude-code-smoke`.

Until then these are only checked against the SDK's types and a fake `query`, not against Claude Code itself:

- The real runtime lists and calls the tools of the in-process MCP server, whose request handlers pass JSON Schema through unchanged. A tool name longer than the API's limit, once prefixed with `mcp__tm__`, is also untried.
- A PostToolUse hook returning `continue: false` ends the loop after `extract` and still yields a `result` message.
- `initializationResult()` answers without a model call, and what its account looks like when signed out.
- The unit of `resetsAt` (read as epoch seconds). The ticket's `resets_at` is `resetsAt` on the rate-limit event.
- `modelUsage.inputTokens` excludes cache tokens (they are added on).
- A string system prompt with `autoMemoryEnabled: false` leaves nothing of Claude Code's own in the context.

A session the engine aborts part-way (Turn limit, cancel) has no `result`, so its estimated cost is unknown and counts as 0.
