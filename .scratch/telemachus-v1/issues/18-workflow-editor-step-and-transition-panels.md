# 18: Workflow editor: Step and Transition panels

**What to build:** Everything a Workflow can declare is editable from the UI.
- **Step panel:** Required and Available Skills (picked from the Inventory), MCP tools, file and shell grants, path patterns, Outputs (text or JSON schema), Outputs read by name, maximum attempts, behaviour when attempts run out, and Evals.
- **Transition panel:** Guards (Output schema, Operator approval).
- **Workflow panel:** Run Inputs.

Pickers offer only what exists in the Inventory.

**Blocked by:** 14: Workflow editor: canvas; 07: Shell tool; 08: Skills in Steps; 09: MCP tools in Steps; 11: Output-schema Guard and retries; 12: Operator-approval Guard; 17: Evals

**Status:** resolved

- [x] Every field in the Workflow schema can be edited from a panel
- [x] Skill and MCP tool pickers list only Inventory Resources, with conflicts and "needs setup" visible
- [x] Guards can be added to and removed from Transitions
- [x] Run Inputs can be declared with name, type and description
- [x] Changes made in panels round-trip through the Workflow file unchanged

## Comments

Implemented and merged on `integration/telemachus-v1`; code review fixes in `fix/code-review`.
