# 09: MCP tools in Steps

**What to build:** A Step declares which MCP tools it may call. When a Run starts, Telemachus starts only the MCP servers its Steps use, resolving secrets from the environment or `.env`. Each Step is offered only its declared tools; calls to anything else are refused. Servers are stopped when the Run ends or pauses for a long time.

**Blocked by:** 03: MCP servers in the Inventory; 04: Run a one-Step Workflow

**Status:** resolved

- [x] Only servers referenced by the Run's Steps are started
- [x] Secrets are resolved from the environment or `.env`; a missing secret is reported before the Run starts
- [x] Each Step is offered exactly its declared tools
- [x] Calls to undeclared tools are refused
- [x] Servers are shut down when the Run completes, fails or is cancelled
- [x] Engine tests use real stdio fixture servers and assert which processes were started

## Comments

Implemented and merged on `integration/telemachus-v1`; code review fixes in `fix/code-review`.
