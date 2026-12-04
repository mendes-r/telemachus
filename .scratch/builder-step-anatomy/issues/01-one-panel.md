# 01: One panel that follows the selection

**What to build:** Spec sections "One panel", "Workspace (nothing selected)" and "Transition panel". Dragging Resources from the Inventory onto the canvas is removed (see "Adding a Step"). The existing Step form moves into the panel unchanged; ticket 02 reshapes it. Read [docs/specs/0002-builder-step-anatomy.md](../../../docs/specs/0002-builder-step-anatomy.md), including Scope, Testing and Out of Scope; GLOSSARY.md fixes the words.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] The Workflows, Inventory and Details bands are one panel, about 360px wide
- [ ] It opens on selecting a Step or Transition, stays open as the selection changes, and collapses to a thin edge
- [ ] With nothing selected: Workflow name, Run Inputs, Add Step, Workspace (AGENTS.md files; Inventory conflicts and problems as a count that opens to the details; updates live)
- [ ] The Workflow list, including create, is a switcher beside the Workflow name, top left
- [ ] Validation problems and an invalid Workflow file are still reported in the panel
- [ ] The Transition panel is one three-way choice: None, Output matches its schema, Operator approval
- [ ] Dragging Resources onto the canvas is removed; until ticket 03 the Step form still attaches skills and Tools
- [ ] Run mode panels are unchanged
