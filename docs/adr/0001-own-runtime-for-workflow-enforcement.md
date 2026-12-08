# Workflows run in Telemachus's own LangGraph runtime, not in IDE agents

Instructions written in Markdown are advisory: a model can ignore or hallucinate past them. To make the order of a Workflow deterministic, Telemachus executes Runs itself as LangGraph graphs, where only the declared Transitions exist and each Step sees only the Resources it binds.

LangGraph is used only as the durable state machine underneath: a graph that holds just the declared Transitions, with checkpoints and interrupts, so a Run can pause for the Operator or a subscription limit, survive a restart and resume where it stopped. It is TypeScript like the rest of the product and tied to no model or host. The enforcement itself (the Turn loop, tool refusal, path limits, skill loading) is Telemachus's own code ([ADR 0008](0008-host-adapters-map-sdk-events-the-engine-decides.md)). LangGraph's agent and multi-agent features are not used: no model directs another or chooses the next Step, so a Step is not a sub-agent.

## Considered Options

- **Host hooks** (Claude Code, Copilot, Cursor): strong enforcement, but every host has its own incompatible hook convention. That fragmentation broke earlier attempts.
- **MCP gatekeeper**: portable, but the model can simply not call it unless host permissions force it to.
- **A hand-rolled state machine**: no dependency, but checkpointing, interrupts and resume would be ours to write and prove.
- **A durable-workflow engine** (Temporal and the like): the same guarantees, but a server to run, too heavy for a local app started from the Workspace.
- **An orchestrator agent delegating to sub-agents**, as agent frameworks offer: a model would still choose the order and decide when a stage is done.

## Consequences

Users pay per token with their own provider keys, or through a Claude Code or Copilot subscription that runs only the model ([ADR 0006](0006-subscription-providers-run-only-the-model.md)). Telemachus must provide the file and shell capabilities a host agent would normally supply.
