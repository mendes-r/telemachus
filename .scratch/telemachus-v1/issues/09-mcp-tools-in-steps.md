# 09: MCP tools in Steps

**What to build:** A Step declares which MCP tools it may call. When a Run starts, Telemachus starts only the MCP servers its Steps use, resolving secrets from the environment or `.env`. Each Step is offered only its declared tools; calls to anything else are refused. Servers are stopped when the Run ends or pauses for a long time.

**Blocked by:** 03: MCP servers in the Inventory; 04: Run a one-Step Workflow

**Status:** ready-for-agent

- [ ] Only servers referenced by the Run's Steps are started
- [ ] Secrets are resolved from the environment or `.env`; a missing secret is reported before the Run starts
- [ ] Each Step is offered exactly its declared tools
- [ ] Calls to undeclared tools are refused
- [ ] Servers are shut down when the Run completes, fails or is cancelled
- [ ] Engine tests use real stdio fixture servers and assert which processes were started
