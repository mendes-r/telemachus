# 20: Live Inventory refresh

**What to build:** When AGENTS.md files, skills or MCP configs change on disk (for example edited in the Designer's IDE), the Inventory updates in the UI without restarting Telemachus. Conflicts and "needs setup" states update too.

**Blocked by:** 02: Skills in the Inventory; 03: MCP servers in the Inventory

**Status:** resolved

- [x] Adding, changing or removing a Resource file updates the Inventory in the open UI
- [x] Conflicts and "needs setup" states are recomputed
- [x] Runs already in progress keep the Resources they started with
- [x] Engine tests change fixture files and observe Inventory updates

## Comments

Implemented and merged on `integration/telemachus-v1`; code review fixes in `fix/code-review`.
