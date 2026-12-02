# Workflows run in Telemachus's own LangGraph runtime, not in IDE agents

Instructions written in Markdown are advisory: a model can ignore or hallucinate past them. To make the order of a Workflow deterministic, Telemachus executes Runs itself as LangGraph graphs, where only the declared Transitions exist and each Step sees only the Resources it binds.

## Considered Options

- **Host hooks** (Claude Code, Copilot, Cursor): strong enforcement, but every host has its own incompatible hook convention. That fragmentation broke earlier attempts.
- **MCP gatekeeper**: portable, but the model can simply not call it unless host permissions force it to.

## Consequences

Users pay per token with their own provider keys; IDE subscriptions don't cover Runs. Telemachus must provide the file and shell capabilities a host agent would normally supply.
