# 01: A Step or a Context Bound keeps its context between Visits

**What to build:** With `keepsContext: true` on a Step in the Workflow file, each new Visit to it continues from its earlier ones, and no other Step sees them. On a Context Bound, entering it again from outside continues its context.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] A Step that has it is sent its earlier Visits; the Step it loops with is not, and without the setting nothing changes
- [ ] A bound that has it continues when entered from outside, at any of its Steps
- [ ] A return Visit gets the instruction again and only Outputs produced since it last read them; identical feedback given twice arrives twice
- [ ] Run Inputs and unchanged Required Skills are not sent again
- [ ] An attempt the Operator rejected never reaches a later Visit, and the earlier Visits survive the rejection
- [ ] The context survives a pause and a restart of the engine
- [ ] Claude Code resumes its own session on a return Visit, and nothing stays kept after the Run
- [ ] Inherited input tokens are measured, and the Visit's start names the context it continues
- [ ] Validation refuses the setting on a Step in a bound; saving and loading keep it, and leave it out when off
- [ ] An API Provider's overflow names the Step whose Kept Context outgrew the model
