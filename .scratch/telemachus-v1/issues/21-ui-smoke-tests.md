# 21: UI smoke tests

**What to build:** A small Playwright suite that drives the real UI against a fixture Workspace and the scripted fake model. It covers the Builder/Run toggle, creating, editing and saving a Workflow in the editor, and starting a Run that pauses for approval and is then approved. The suite stays small; behaviour is tested at the engine seam.

**Blocked by:** 12: Operator-approval Guard; 18: Workflow editor: Step and Transition panels

**Status:** resolved

- [x] The toggle switches between Builder and Run mode
- [x] A Workflow created and edited in the UI is saved to its file and reloads unchanged
- [x] A Run started from the UI pauses at an approval Guard and completes after approval
- [x] The suite runs headless with no API keys

## Comments

Implemented and merged on `integration/telemachus-v1`; code review fixes in `fix/code-review`.
