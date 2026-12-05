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

**Status:** resolved

- [ ] The adapter runs a text **Step** and a JSON **Step** end to end against the real SDK in a manual or opt-in smoke test that is skipped without a login. CI stays offline.
- [x] A unit test with the client replaced checks the session config: empty mode, custom tools only, no custom instructions, skills, agents or MCP servers, the system message replaced with the **Step**'s prompt, the worktree as the working directory, and auto-mode off.
- [x] Turns are counted from turn-start events. Abort stops the session at the engine's limit.
- [x] Usage maps to the Measure's tokens, and AI credits map to a credits field. Ticket 05 shows it.
- [x] `rate_limit` and `quota` errors map to "limit reached". Other errors fail the **Step** as today.
- [x] Validation flags a `copilot` **Step** when there's no Copilot login or usable `gh` token. The problem names `gh auth login` or the Copilot sign-in, and the **Workflow** can still be saved.
- [x] An **Eval** judge can use `copilot`.
- [x] Model names are Copilot's own ids, from `client.listModels()`.

## Comments

The Copilot SDK is in public preview, so option names may change between releases. Facts above were checked against `@github/copilot-sdk` 1.0.34's type definitions. Re-check them when implementing, especially how auto-mode is turned off.

GitHub documents apps using each user's own Copilot seat. GitHub's product terms on this weren't checked.

The first criterion is unticked: the smoke test is written but has never been run, so nothing here has met the real runtime. It spends the Copilot seat; run it with `TELEMACHUS_COPILOT_SMOKE=1 npx vitest run test/engine/copilot-smoke.test.ts` (`TELEMACHUS_COPILOT_MODEL` picks the model). Check while doing so:

- Whether a stored `copilot login` is picked up. Empty mode disables the keychain and the adapter keeps its state in `~/.telemachus/copilot`, so `gh` auth or `COPILOT_GITHUB_TOKEN` may be the only routes, and the sign-in message may need to change.
- That `isTerminal` on `extract` leaves the session idle, and that `continueOnAutoMode: false` is accepted.
- Whether `inputTokens` in `assistant.usage` includes cache tokens (it is taken as is).

A Turn past the limit is aborted when its `assistant.turn_start` arrives, so that model call may already have been billed. A limit pause records no reset time, because `session.error` carries none. `GH_TOKEN` and `GITHUB_TOKEN` are not used as the login; `gh auth token` and `COPILOT_GITHUB_TOKEN` are.
