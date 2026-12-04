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
- The engine does not flag file Tool refusals on the event, so the UI infers them from a "Refused:" prefix on the result.
- A Skill Script's exit code is parsed from the last line of the result.
