# Subscription Providers: verifying and distributing them

[ADR 0006](adr/0006-subscription-providers-run-only-the-model.md) says why `claude-code` and `copilot` exist and how they are locked down. This page covers what the tests could not: how to check the adapters against the real services, and what must be settled before Telemachus is handed to anyone else.

Both adapters were built and tested against fakes of the SDKs, checked against the SDKs' type definitions. Nothing has run against a real Claude Code or Copilot session yet.

## What a Subscription Provider reads from the environment

The same merged environment as every other Provider ([ADR 0014](adr/0014-model-profiles-in-the-workspace-connections-per-machine.md)): the shell, then this machine's Connections (`~/.telemachus/settings.json`), then the Workspace's `.env`. So `GH_HOST` for a Copilot business or enterprise login can be set in any of the three, and both the Copilot runtime and the `gh auth token` call get it.

Each adapter still strips the variables that would bill an API key, send requests elsewhere or change the model (`OVERRIDES` in `src/engine/claude-code-host.ts` and `src/engine/copilot-host.ts`), wherever they were set. `COPILOT_GITHUB_TOKEN` is handed to the runtime as the login instead. Everything else passes through, so a Workspace's `.env` can now change what the host process sees: a proxy, `CLAUDE_CONFIG_DIR`, `CLAUDE_CODE_OAUTH_TOKEN`, `NODE_OPTIONS`. Read the `.env` of a repository you did not write before starting Telemachus in it.

A saved Connection applies at once. The Copilot runtime reads `GH_HOST` only as it starts, so it is restarted the next time it is needed with no session open; a Run in progress keeps the old host until its sessions close. The shell and `.env` are read once, when Telemachus starts. Not verified against a real Copilot enterprise host.

## Smoke tests: what to watch

The smoke tests are off by default and use your own subscription, so run them yourself, on a machine where you are signed in:

```
TELEMACHUS_CLAUDE_SMOKE=1 npx vitest run claude-code-smoke
TELEMACHUS_COPILOT_SMOKE=1 npx vitest run copilot-smoke
```

Each runs a text **Step** and a JSON **Step**, and a **Step** that asks the **Operator** and is answered after 5 minutes (so the whole Run takes over 5 minutes). A pass is not enough; these are the things the fakes cannot tell us, and each one is a place the adapter may be wrong.

### Claude Code

| Watch for                                    | Why it might fail                                                                                                                                                                                                                                                       | If it does                                              |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Your login is accepted                       | The sign-in check accepts only a subscription login, using account fields (`subscriptionType`, `apiKeySource`, `tokenSource`) whose values were read from the bundled program, not from the type definitions, which give plain strings. A real login could be rejected. | `src/engine/claude-code-host.ts`, `isSignedIn`.         |
| The Step's tools are listed and callable     | The tools' JSON Schemas are set directly on the in-process MCP server. Long `mcp__tm__<server>__<tool>` names are untested.                                                                                                                                             | A Step that never calls its tools.                      |
| `extract` ends the Step                      | A hook with `continue: false` is meant to stop the loop after `extract` and still yield a result.                                                                                                                                                                       | A JSON Step that runs on after submitting its Output.   |
| Turns are counted once per model call        | Turns are counted per distinct message id, since one call can produce several messages.                                                                                                                                                                                 | The Turn count differs from the number of model calls.  |
| Tokens and the estimated cost look plausible | `modelUsage.inputTokens` is assumed to exclude cache tokens. An aborted session reports no result, so its estimated cost is 0.                                                                                                                                          | Tokens off by the cache amount.                         |
| The rate-limit reset time is right           | `resetsAt` is taken as epoch seconds; the SDK doesn't document the unit.                                                                                                                                                                                                | A pause that says it resets in 1970 or in 50,000 years. |
| Nothing leaks in from your machine           | Your Claude Code settings, CLAUDE.md, hooks and MCP servers should not load. Run once with a CLAUDE.md that says something odd and confirm the Step never mentions it.                                                                                                  | `lockdown()` in the same file.                          |

| A long wait for an **Operator** answer survives | A **Step** that asks (`ask_operator`) holds a tool call open for as long as the **Operator** takes. The adapter sets `disableAutoBackground` on its in-process server and no timeout, but the option is missing from the SDK's type definitions, and `MCP_TOOL_TIMEOUT` in your environment would still apply. | A **Step** that fails or carries on without the answer. `toolServer` in `src/engine/claude-code-host.ts`. |

### Copilot

| Watch for                                                                 | Why it might fail                                                                                                                                                      | If it does                                                                                                                                         |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| A stored `copilot login` is picked up                                     | Empty mode disables the keychain, so only `COPILOT_GITHUB_TOKEN`, `gh auth token` or the runtime's own stored login are used. A plain `copilot login` may not be seen. | Sign-in reports "not signed in" while you are. Try `gh auth login`.                                                                                |
| `extract` ends the Step                                                   | The terminal-tool flag is meant to end in `session.idle`.                                                                                                              | A JSON Step that hangs or runs on.                                                                                                                 |
| `continueOnAutoMode: false` is accepted                                   | Auto-mode must be off so Copilot never switches model on a rate limit.                                                                                                 | A session error at start, or a Step that reports a model you did not choose.                                                                       |
| Tokens look plausible                                                     | Whether `inputTokens` includes cache tokens is unconfirmed.                                                                                                            | Tokens off by the cache amount.                                                                                                                    |
| Credits are recorded, and the count of premium requests matches the Turns | The Turn past the limit is aborted when its `assistant.turn_start` arrives, so that call may already be billed.                                                        | More premium requests than Turns.                                                                                                                  |
| A long wait for an **Operator** answer survives                           | No limit is documented for tools Telemachus defines, and the session idle timeout is off unless set. A tool call open for 5 minutes might still be dropped.            | A **Step** that errors or continues without the answer. Look at the session options in `src/engine/copilot-host.ts` for a timeout or idle setting. |
| `npm install` reports the `koffi` install script                          | The SDK's native dependency has an install script that npm didn't approve.                                                                                             | A runtime that fails to start. Run `npm install-scripts ls`, then approve `koffi` if you trust it.                                                 |

### Both

- Cancel a running Step part-way and check the session really stops, not just the Run.
- Check that a Step's file tools cannot leave the Run's worktree through a subscription Provider, as they cannot through an API one.

Record what you find in the ticket for the adapter, and tick its smoke-test criterion once it passes.

## Reasoning summaries on Copilot

A session asks for a concise summary of the model's reasoning (`reasoningSummary: "concise"`), so the **Run panel** can show it. It never sets the reasoning effort. Showing reasoning must not change how much a model thinks or costs, so an API Provider is asked for nothing: what it streams unasked is shown. Reasoning is read and then gone: it is never written to the Run's record, a checkpoint or a trace, and the page holds what it received until it is reloaded or the **Operator** leaves the **Run**.

The SDK doesn't say which models can summarise. So only a model that Copilot lists as having configurable reasoning (`capabilities.supports.reasoningEffort`) is asked. If it refuses the option before its first reply, the same Turn runs again in a new session without it, and that model isn't asked again until Telemachus restarts.

What GitHub's documentation said about credits on 2026-12-22:

- Tokens are what is billed, output tokens ("what the model generates") included, at a price per model ([Models and pricing](https://docs.github.com/en/copilot/reference/copilot-billing/models-and-pricing)). That page mentions neither reasoning nor summaries.
- `reasoningTokens` is "Output tokens used for reasoning/chain-of-thought (subset of `outputTokens`)" ([Streaming events](https://docs.github.com/en/copilot/how-tos/copilot-sdk/features/streaming-events)). So reasoning is counted as output.
- In Copilot CLI, setting `reasoningSummary` to `none` suppresses summaries "without disabling reasoning" ([CLI configuration](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-config-dir-reference)).

Not verified:

- Whether a summary adds output tokens, and so credits, to the reasoning it summarises. No GitHub page we found says. To find out, compare the credits of the same **Step** with and without the option. If summaries cost more, leave the option out.
- That a model without a summary behaves as assumed. OpenAI says that [models differ in the summary settings they support](https://platform.openai.com/docs/guides/reasoning), but the SDK doesn't document what Copilot does with one a model lacks. A refusal is recognised by an error that names the reasoning summary, which has only been tested against a fake.
- That Copilot streams the summary as `assistant.reasoning_delta`.

## Open decisions

One small design question is still open, in a ticket:

- [07: Copilot quota errors that waiting won't fix](../.scratch/subscription-providers/issues/07-copilot-quota-errors-that-waiting-wont-fix.md)

## Before Telemachus is distributed

Anthropic's documentation doesn't allow third-party products to offer claude.ai login without approval. Telemachus drives the unmodified Claude Code on the user's own machine with their own login, and never handles the login itself. That is a grey area, and [ADR 0006](adr/0006-subscription-providers-run-only-the-model.md) accepts it for personal use only.

Before anyone else is given Telemachus:

1. Ask Anthropic whether this use is allowed, and keep the answer with the ADR.
2. Check GitHub's product terms for using a user's own Copilot seat through the Copilot SDK. GitHub documents apps using each user's own seat, but the terms were not checked.
3. Decide what Telemachus says if either answer is no. The `claude-code` and `copilot` Providers can be switched off without affecting the API ones, which stay the keyed fallback.
4. Remember that organisation-managed Claude Code policy still applies to host-run **Steps**.

## Context Bounds: resuming a kept session

Inside a **Context Bound**, when a Step uses the same Provider and model as the Step before it, the engine resumes the session that Step left instead of replaying the stored transcript ([ADR 0010](adr/0010-telemachus-owns-the-context-of-a-context-bound.md)). The Step's start-of-Step message is sent into that session. The transcript stays the source of truth: a model change, a session that can't be resumed, or a resume that fails before the model is called replays it instead, and the Run continues.

A Step with a **Kept Context** ([ADR 0023](adr/0023-a-kept-context-outlives-the-visit.md)) resumes its own session on its next Visit by the same rules. So does a Context Bound that has one, when the Run comes back to it from outside: its session then stays kept after its last Step too.

- The engine decides; a host only reports a session handle and deletes on request ([ADR 0008](adr/0008-host-adapters-map-sdk-events-the-engine-decides.md)).
- Only a Step that a later Step of its bound, or a later Visit to a Kept Context, may continue asks its host to keep the session (Claude Code: `persistSession`, then `resume`; Copilot: its files stay in Telemachus's memory after close, then `resumeSession`). Every other Step, and the last Step of a bound without a Kept Context, still uses a session that isn't persisted and is deleted on close (ADR 0006).
- A kept session is deleted when the last Step of a bound without a Kept Context closes, when a Step can't continue it (model change, a rejected Output, a Step entered from outside a bound without a Kept Context), and when the Run finishes, fails, is cancelled or pauses. A Run resumed after a pause replays, because the sessions went with the pause. A session left by a crash or a closed engine is not tracked.
- On Claude Code, a session that may hold an image of an **Answer** is neither kept nor resumed: see [Images in Answers](#images-in-answers).
- A model change has the same effect as before: it replays and re-reads the whole context.
- A long bound can outgrow the model's context window. Claude Code (`compact_boundary`) and Copilot (`session.compaction_complete`, when it succeeds) compact their own context and report it through `SessionRequest.compacted`; the engine records a `compacted` event against the Step, the Run panel shows it, and the context size stored for the bound's next Step is the size after compaction. An API Provider can't compact: its host throws `ContextOverflowError` when the API says the request is too large, and the Run fails with a reason naming the bound and the Step, or the Step whose own Kept Context it is.

To confirm against the real services (only fakes have run; the opt-in smoke tests were not run):

- Claude Code: that `resume` with `persistSession` on continues the session with the same `session_id` (the engine copes with a new id), that a resumed session keeps the Step's new MCP tools and system prompt as given, and that `deleteSession` removes the session file.
- Copilot: that `resumeSession` accepts the same config as `createSession` (including `customTools` and `systemMessage: replace`), that a session disconnected without deleting can be resumed later, and that a missing session rejects.
- Whether a resumed session really avoids re-billing the earlier context (cache reads) compared with replaying.

## Images in Answers

An **Answer** can hold images on every Provider. They are never saved ([ADR 0007](adr/0007-operator-questions-are-a-blocking-tool-with-no-authority.md)).

| Provider                                        | How the model is given them                                          | When **Attach images** is off                                                         |
| ----------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `claude-code`                                   | In the tool's result                                                 | Never: every model Claude Code offers can see                                         |
| `copilot`                                       | In the tool's result                                                 | When Copilot lists the model as unable to see (`capabilities.supports.vision: false`) |
| `anthropic`, `openai`, `azure-openai`, `ollama` | In a user message right after the tool results, which hold text only | Never: no API says it beforehand, so it is tried                                      |

If Copilot's list can't be had within 5 seconds, the image is tried too. A later **Step** of a **Context Bound** with a model that can't see is given the text alone, and the feed says so.

### When a Provider refuses an image

The call is made again without the images, with a note in place of each, and the feed says that the image was not read. The Turn counts once.

- **What counts as a refusal** is in `src/engine/refused-image.ts`: a message, error code or place in the request that names an image, or a request that is too large (HTTP 413) while the context holds one. A login, limit or load error never counts, whatever its text says. A refusal in words not listed there fails the Run with the Provider's own error. Add the words when you meet one.
- **Claude Code** takes the image out and calls again by itself for some refusals (`api_error: "media_removed"`). The SDK's type definitions don't mention that field.
- **Copilot** does so too (`session.warning` with `warningType: "image_error"`), but sends the image again on the next Turn, where it is refused again. So each later Turn of that session makes one refused call more, those of a later **Step** that resumes it included, and the feed says so for each **Step**. We found no statement of whether refused calls are billed.
- For every other refusal the engine starts a new session from the transcript, which reads the context again. A resumed session is given up in the same way, and later **Steps** of the **Context Bound** continue the new one.

### What reaches the disk

Claude Code and Copilot are programs of their own, so what they write matters. On 2026-12-22 both (Agent SDK 0.3.337 with Claude Code 2.1.337, Copilot SDK 1.0.34) were run on macOS with no network, against a local server standing in for the model, and their folders were searched for the image's bytes:

- **Claude Code** writes an image to disk in a session it keeps (`persistSession: true`): in the session's transcript and as a file under its `tool-results`. The bundled program also has an image store in its temporary directory for images in user messages, which `deleteSession` does not clear; that was read, not seen. A session it does not keep wrote no image, answered or refused.
- **Copilot** writes every image to disk **in every session**, kept or not: as base64 in `events.jsonl` under its base directory. It is there from the tool's result until `deleteSession`, so a crash would leave it. The SDK has no option to turn that off. So Telemachus gives the runtime a file system of its own (`sessionFs`, in `src/engine/session-files.ts`) that exists only in memory. With it no image reached the base, home or temporary folder, and a kept session could still be resumed.

Five images of 5 MB in one **Answer** reached the stand-in model on both. Both programs made them smaller first.

The host says whether the sessions it keeps stay off the disk (`keepsInMemory` in `src/engine/host.ts`). Copilot does, so a **Step** of a **Context Bound** resumes a session that holds an image like any other. Claude Code does not, so the engine never sets `keep` or `resume` there for a session that may hold one: a **Step** that may ask, the one after it, and every later one for which the context holds an image, replay the transcript instead, which reads the context again. That is so even if no image is given, because a session can't stop being kept part-way. A **Step** whose model is known not to see images is not affected.

**LangSmith:** if your shell turns LangChain's tracing on (`LANGSMITH_TRACING`), every call of an API Provider is sent there. A call whose context holds an image is left out, text included. The calls before it are traced as before.

What Telemachus can't prevent:

- The Provider receives the images, like everything else a **Step** reads, and keeps them as its own terms say. With `ollama` they go to your Ollama server.
- A variable of your own environment that makes Claude Code log its requests, or that makes Copilot's runtime trace its messages (`COPILOT_OTEL_ENABLED` with content capture on), would record them too.
- Memory can be swapped to disk by the operating system.

### Not verified

- Nothing was run against a real Claude, Copilot, OpenAI, Azure or Ollama service. The words of a refusal come from their documentation, client libraries and the bundled programs, or are assumed. Ollama's in particular are assumed, and an Ollama model that can't see may ignore the image without an error, which nobody is told.
- Whether a signed-in Copilot session writes anything more than the runs above did: they used a custom model provider, with no login.
- Copilot models have limits of their own on the number and size of images (`capabilities.limits.vision`). What the runtime does above them was not tested.
- `sessionFs` on Windows and Linux.
- That a real Copilot session resumed after an image was given still holds that image. The run with the stand-in resumed a kept session; the rest was tested against a fake.

To confirm with the smoke tests' setup: that a **Step** describes an image it was given both in a tool result and in a replayed context, that five images of 5 MB get through, and that nothing new appears under `~/.claude/projects`, `~/.telemachus/copilot` or the temporary directory afterwards. After an update of either SDK, check what reaches the disk again.

## Installing without the SDKs

Both SDKs are optional dependencies, and each ships a large native runtime (about 412 MB for Claude and 193 MB for Copilot on macOS arm64). A normal `npm install` still installs them. To leave them out of a checkout you only run, not build:

```
npm install --omit=optional
```

That flag also skips the native binaries of the build tools (esbuild, for one), so in a development checkout remove just the two SDKs instead: `npm uninstall @anthropic-ai/claude-agent-sdk @github/copilot-sdk`, and keep that change out of the commit.

A **Workflow** that uses `claude-code` or `copilot` then fails validation with the exact `npm install` command to run. **Workflows** that use only API Providers are unaffected. The SDKs are loaded the first time a subscription Provider is used, and never bundled into `dist`.

## The Provider and model pickers

- A Provider and model are picked when a Model Profile is made or changed, in the settings view; Steps and the Guide then pick a Model Profile.
- The app reads the Provider list once when it opens and again when the window regains focus, so signing in or adding a key elsewhere shows up.
- The server caches the list (and each subscription sign-in check) for about 30 seconds. The Refresh button, and _Check again_ under Connections, ask for `/api/providers?fresh=1`, which skips that cache, and update everything that shows a Provider.
- An API Provider's model list that can't be fetched within 5 seconds leaves the name as free text, with a short status line. The Provider stays usable. A Subscription Provider reports its sign-in and its models in one check (`status()`); if that check fails or takes too long, the Provider is shown as not usable, and if it only fails to list models, the name is typed.
- Switching to a Provider with no list (`azure-openai`, or a failed call) clears the name, and validation flags it until one is typed.
- A Provider a Model Profile already names but that can't be used stays selectable, labelled "current, unavailable" with the reason.
- Not verified: the real Anthropic, OpenAI and Ollama list calls (tests use fakes; no keys were used).
