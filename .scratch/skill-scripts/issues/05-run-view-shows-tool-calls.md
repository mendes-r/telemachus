# 05: The Run view shows Tool calls

**What to build:** An Operator sees each Tool call a Step made in the Run view: for Skill Scripts the skill, script, arguments, output and exit code, with refused calls marked as refused. Added during implementation: the spec assumed the Run view already showed Tool calls, but it records `tool-call` events without displaying them (user stories 18 and 19).

**Blocked by:** 01: A Required Skill's script runs in a Step

**Status:** resolved

- [x] Each `tool-call` event of a Step is shown in the Run view, live and for a finished Run, with its Tool, arguments and result
- [x] A `run_script` call shows its skill, script, arguments, output and exit code
- [x] Refused calls are visibly marked as refused
- [x] Long results don't swamp the view

## Comments

Implemented and merged on `integration/skill-scripts`.

- Live arrival was not separately watched; live and finished Runs are built from the same Run events.
- The engine flags refusals, file Tool ones included, on the `tool-call` event; Runs recorded before that show them unmarked.
- How a process ended is the `exit` field of the `tool-call` event; in Runs without it, it stays in the output.
