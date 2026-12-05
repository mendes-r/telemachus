# 04: The Copilot Provider

**What to build:** A **Step** or **Eval** with `provider: copilot` runs through the GitHub Copilot SDK (`@github/copilot-sdk`, which ships its own runtime), using the user's Copilot seat. It signs in with the user's Copilot login or their `gh` token (`gho_…`; classic `ghp_` tokens aren't accepted). The adapter plugs into the seam from ticket 02.

The session is locked down so it adds nothing to what the **Step** declared ([ADR 0006](../../../docs/adr/0006-subscription-providers-run-only-the-model.md)):

- The client is in `mode: "empty"`: no ambient features unless opted in.
- `availableTools: ["custom:*"]`: only Telemachus's tools, which are supplied as `tools` with handlers. No built-in or MCP tools from Copilot itself.
- `skipCustomInstructions: true`, `includedBuiltinSkills: []`, `includedBuiltinAgents: []`, no `skillDirectories` or `mcpServers`: no AGENTS.md, skills, subagents or MCP servers picked up.
- `systemMessage: { mode: "replace" }` with the **Step**'s own prompt, so it matches every other **Provider**.
- `workingDirectory`: the **Run**'s worktree.
- Copilot's auto-mode is off. It must never switch to another model on a rate limit, because that would quietly change the **Step**'s model.

Turns:

- Copilot has no Turn limit. Each `assistant.turn_start` event is one **Turn**, and the engine calls `session.abort()` when the **Step** reaches its limit.
- Copilot bills a premium request per model call, so the Turn limit also caps a **Step**'s spend.

Usage and cost:

- Tokens come from `assistant.usage` events.
- Cost is Copilot's AI credits, recorded as credits and never converted to USD.

Subscription limits:

- A `session.error` with `errorType` of `rate_limit` or `quota` is reported to the seam as "limit reached".

**Blocked by:** 02

**Status:** open

- [ ] The adapter runs a text **Step** and a JSON **Step** end to end against the real SDK in a manual or opt-in smoke test that is skipped without a login. CI stays offline.
- [ ] A unit test with the client replaced checks the session config: empty mode, custom tools only, no custom instructions, skills, agents or MCP servers, the system message replaced with the **Step**'s prompt, the worktree as the working directory, and auto-mode off.
- [ ] Turns are counted from turn-start events. Abort stops the session at the engine's limit.
- [ ] Usage maps to the Measure's tokens, and AI credits map to a credits field. Ticket 05 shows it.
- [ ] `rate_limit` and `quota` errors map to "limit reached". Other errors fail the **Step** as today.
- [ ] Validation flags a `copilot` **Step** when there's no Copilot login or usable `gh` token. The problem names `gh auth login` or the Copilot sign-in, and the **Workflow** can still be saved.
- [ ] An **Eval** judge can use `copilot`.
- [ ] Model names are Copilot's own ids, from `client.listModels()`.

## Comments

The Copilot SDK is in public preview, so option names may change between releases. Facts above were checked against `@github/copilot-sdk` 1.0.34's type definitions. Re-check them when implementing, especially how auto-mode is turned off.

GitHub documents apps using each user's own Copilot seat. GitHub's product terms on this weren't checked.
