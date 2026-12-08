# Claude Code and Copilot are Providers that run only the model

Users want Runs to be covered by the Claude or Copilot subscription they already pay for, without a provider API key. So `claude-code` and `copilot` are Providers alongside the API ones, driven through the Claude Agent SDK and the Copilot SDK. A host (the runtime a Subscription Provider drives; a Step names the Provider, never the host) runs only a Step's model loop: every built-in host tool, setting, instruction file, discovered skill and MCP server is switched off, and the Step is given Telemachus's own tools (`load_skill`, file and shell tools, its declared MCP tools, `extract`) as custom tools. Path limits, tool refusal, skill loading and the Turn limit therefore stay in Telemachus's code, identical on every Provider, and LangGraph still decides the order of Steps.

## Considered Options

- **Host built-in tools under host permission rules**: better tools (Claude Code's Edit, Grep, sandboxed Bash), but enforcement would move into two different permission systems, each to be proven correct and kept correct across releases.
- **Replace the API Providers with hosts**: loses Ollama and Azure, the keyed fallback if a host changes its terms or interface, and the scripted-model tests.
- **opencode as one layer over both hosts**: a full agent with its own tools, permissions and config files to lock down, reached over HTTP. Its Claude subscription path was removed after Anthropic's legal requests; any return goes through the same Claude Agent SDK we use directly.

## Consequences

- A subscription Run has no real money cost per Run: Claude's figure is the SDK's estimated API-equivalent USD, Copilot's is AI credits. Cost is reported per unit and never converted or added across units.
- A subscription limit can stop a Run part-way; it pauses for the Operator, who can resume it once the limit resets, re-running the interrupted Step.
- Anthropic's docs do not allow third-party products to offer claude.ai login without approval. Driving the unmodified Claude Code on the user's own machine with their own login is a grey area, accepted for personal use only; settle it with Anthropic before Telemachus is distributed. What to check before then, and how to verify the adapters against the real services, is in [Subscription Providers](../subscription-providers.md).
- Organisation-managed host policy still applies to host-run Steps.

## Partly superseded by ADR 0010

The lockdown that gives every host session no persisted session, deleted on close, no longer holds for a Step in a **Context Bound** whose next Step may continue it: that session is kept, and deleted when the bound ends or the Run does ([ADR 0010](0010-telemachus-owns-the-context-of-a-context-bound.md), [Subscription Providers](../subscription-providers.md#context-bounds-resuming-a-kept-session)). Everything else here, including host built-in tools, settings and discovery staying off, is unchanged.
