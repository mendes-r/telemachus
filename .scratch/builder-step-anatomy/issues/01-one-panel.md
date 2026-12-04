# 01: One panel that follows the selection

**What to build:** Spec sections "One panel", "Workspace (nothing selected)" and "Transition panel". Dragging Resources from the Inventory onto the canvas is removed (see "Adding a Step"). The existing Step form moves into the panel unchanged; ticket 02 reshapes it. Read [docs/specs/0002-builder-step-anatomy.md](../../../docs/specs/0002-builder-step-anatomy.md), including Scope, Testing and Out of Scope; GLOSSARY.md fixes the words.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] The Workflows, Inventory and Details bands are one panel, about 360px wide
- [x] It opens on selecting a Step or Transition, stays open as the selection changes, and collapses to a thin edge
- [x] With nothing selected: Workflow name, Run Inputs, Add Step, Workspace (AGENTS.md files; Inventory conflicts and problems as a count that opens to the details; updates live)
- [x] The Workflow list, including create, is a switcher beside the Workflow name, top left
- [x] Validation problems and an invalid Workflow file are still reported in the panel
- [x] The Transition panel is one three-way choice: None, Output matches its schema, Operator approval
- [x] Dragging Resources onto the canvas is removed; until ticket 03 the Step form still attaches skills and Tools
- [x] Run mode panels are unchanged

## Comments

- The panel is the existing `Dock` with a single "Details" band, 360px open (`.dock-layout.builder`). It starts collapsed. Selecting a Step or Transition opens it, as does opening a file that isn't a valid Workflow. Run mode's Dock is untouched.
- New: `editor/workflow-switcher.tsx` (wraps `WorkflowList`; `ActionBar` gained a `beside` slot) and `editor/workspace-panel.tsx`. Removed: `inventory.tsx`, `editor/drag.ts`, `addResource`.
- For ticket 03: the old Inventory screen showed skill descriptions, contents and paths, and MCP tool descriptions. Nothing shows them until the pickers do. `git show 8f9884e:src/ui/inventory.tsx` has the old markup.
- For ticket 04: the panel's Add Step button is in `WorkflowEditor.tsx` and calls `doc.addStep`; it does not select the new Step. The canvas button and output-dot drag are still to do, and `canvas.tsx` no longer has any drop handling.
- The collapsed edge is 72px narrower than Run mode's three bands, so the centred graph now shifts 36px across a mode switch (it used to stay put). The smoke test asserts the new offset. Zoom controls and the mode switch do not move.
- In e2e, a level Transition has no height and Playwright won't click it; select it with `press("Enter")`.
