# 13: Workflow validation

**What to build:** Telemachus checks every Workflow and reports problems tied to specific Steps or Transitions:
- every referenced skill and MCP tool exists in the Inventory;
- every Step can be reached from the start;
- every loop has an exit;
- every branching Step has an Output schema that includes `next`;
- Run Inputs are well-formed.

An invalid Workflow can still be saved but can't be run. Run mode shows why.

**Blocked by:** 08: Skills in Steps; 09: MCP tools in Steps; 10: Branches and loops

**Status:** resolved

- [x] Each rule produces a problem that names the Step or Transition concerned
- [x] References to missing skills or MCP tools are reported, including servers that need setup
- [x] Unreachable Steps and loops with no exit are reported
- [x] Branching Steps without a `next` in their Output schema are reported
- [x] Invalid Workflows can't be started, and Run mode lists their problems
- [x] Engine tests cover each rule with a fixture Workflow

## Comments

Implemented and merged on `integration/telemachus-v1`; code review fixes in `fix/code-review`.
