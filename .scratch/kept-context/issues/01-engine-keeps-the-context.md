# 01: A Step or a Context Bound keeps its context between Visits

**What to build:** With `keepsContext: true` on a Step in the Workflow file, each new Visit to it continues from its earlier ones, and no other Step sees them. On a Context Bound, entering it again from outside continues its context.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] A Step that has it is sent its earlier Visits; the Step it loops with is not, and without the setting nothing changes
- [x] A bound that has it continues when entered from outside, at any of its Steps
- [x] A return Visit gets the instruction again and only Outputs produced since it last read them; identical feedback given twice arrives twice
- [x] Run Inputs and unchanged Required Skills are not sent again
- [x] An attempt the Operator rejected never reaches a later Visit, and the earlier Visits survive the rejection
- [x] The context survives a pause and a restart of the engine
- [x] Claude Code resumes its own session on a return Visit, and nothing stays kept after the Run
- [x] Inherited input tokens are measured, and the Visit's start names the context it continues
- [x] Validation refuses the setting on a Step in a bound; saving and loading keep it, and leave it out when off
- [x] An API Provider's overflow names the Step whose Kept Context outgrew the model
- [x] A "Keep context between Visits" switch turns it on and off for a Step and for a bound, and a Step in a bound points to its bound instead (moved here from 02: a test requires every Workflow field to have a control)
- [x] Joining a bound turns the Step's own setting off, and each piece of a split bound keeps the bound's
- [x] "Starts a fresh context" is not shown on a Transition into a bound that has it
- [x] The Guide's know-how covers the switch
