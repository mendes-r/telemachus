# 02: An Available Skill's script runs once the skill is loaded

**What to build:** A Step's Available Skill brings its Skill Scripts only after the model loads it. Before that, a call is refused; after loading, the model is told the script names and the call succeeds.

**Blocked by:** 01: A Required Skill's script runs in a Step

**Status:** resolved

- [x] `run_script` is offered to a Step whose only scripted skill is Available
- [x] A call before the skill is loaded is refused and recorded as refused
- [x] The loaded skill's content is followed by its script names, and the call then runs
- [x] A resumed Run offers Skill Scripts the same way
- [x] The missing-shell check covers Available Skills with scripts
- [x] Engine tests script a model that calls before and after loading

## Comments

Implemented and merged on `integration/skill-scripts`.

- A refusal says which unloaded skill to load with `load_skill`, without naming its scripts.
- A Run needs a POSIX shell if any Step's Required or Available Skill has a Skill Script, even if that Available Skill is never loaded.
- The added engine test covers refusal before loading and the call after; the resumed Run and the missing-shell check have no dedicated test for Available Skills.
