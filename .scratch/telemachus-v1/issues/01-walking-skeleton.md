# 01: Walking skeleton

**What to build:** A Designer runs `npx telemachus` from the root of a Workspace. A local server starts and the UI opens in the browser on localhost. The UI has the Builder/Run toggle (Builder mode: Inventory and a Workflow editor placeholder; Run mode: Run view and Performance placeholders). The Inventory lists every AGENTS.md in the Workspace and where each was found. This is the thinnest path through every layer: the engine opened on a Workspace, the local server as a thin adapter, and the UI. It also sets up the test harness every later ticket uses: a helper that creates fixture Workspaces as temporary git repos on disk, and a scripted fake chat model that can be injected into the engine.

See spec: docs/specs/0001-telemachus-v1.md. ADRs 0001–0004.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] `npx telemachus` started from a Workspace root serves the UI on localhost and prints the URL
- [x] The engine is a single module opened on a Workspace directory, with a chat model factory injected; the server contains no business logic
- [x] The Builder/Run toggle switches between the two groups of screens and changes only the view
- [x] The Inventory shows every AGENTS.md in the Workspace (root and nested) with where each was found, as the Workspace Context
- [x] Telemachus writes nothing outside `.telemachus` in the Workspace
- [x] A test helper creates fixture Workspaces (temporary git repos with given files), and a scripted fake chat model is available to tests
- [x] Engine tests cover AGENTS.md discovery through the engine's public surface only

## Comments

Implemented and merged on `integration/telemachus-v1`; code review fixes in `fix/code-review`.
