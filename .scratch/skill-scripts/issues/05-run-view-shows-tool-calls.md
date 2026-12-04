# 05: The Run view shows Tool calls

**What to build:** An Operator sees each Tool call a Step made in the Run view: for Skill Scripts the skill, script, arguments, output and exit code, with refused calls marked as refused. Added during implementation: the spec assumed the Run view already showed Tool calls, but it records `tool-call` events without displaying them (user stories 18 and 19).

**Blocked by:** 01: A Required Skill's script runs in a Step

**Status:** ready-for-agent

- [ ] Each `tool-call` event of a Step is shown in the Run view, live and for a finished Run, with its Tool, arguments and result
- [ ] A `run_script` call shows its skill, script, arguments, output and exit code
- [ ] Refused calls are visibly marked as refused
- [ ] Long results don't swamp the view
