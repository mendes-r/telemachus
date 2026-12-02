# 03: MCP servers in the Inventory

**What to build:** The Inventory shows every MCP server configured in the Workspace, read from every known config location and format (for example `.vscode/mcp.json`, `.mcp.json`, `.cursor/mcp.json`), each with where it was found and the tools it exposes. Servers whose config uses syntax Telemachus can't resolve (such as VS Code input variables) are marked "needs setup" with the reason. The same server name configured differently in two places is flagged as a conflict. Configs are only read, never modified.

**Blocked by:** 01: Walking skeleton

**Status:** resolved

- [x] MCP servers from each known config format appear in the Inventory with where each was found
- [x] Each available server lists its tools (name and description)
- [x] Servers with unresolvable config syntax are marked "needs setup" with a reason, and aren't started
- [x] Conflicting definitions of the same server name are flagged
- [x] A server that fails to start shows as an Inventory problem, not a crash
- [x] Engine tests use small real stdio fixture MCP servers and fixture configs in every supported format

## Comments

Implemented and merged on `integration/telemachus-v1`; code review fixes in `fix/code-review`.
