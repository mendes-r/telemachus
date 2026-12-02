# 11: Output-schema Guard and retries

**What to build:** A Transition can carry an Output-schema Guard: the next Step starts only if the previous Step's Output validates against its declared schema. When the Guard fails, the Run goes back into the same Step with the validation errors as feedback, up to the Step's maximum attempts (default 3). When attempts run out, the Run fails or pauses for the Operator, as the Workflow declares. The Run view shows each attempt and why it failed.

**Blocked by:** 05: Sequences and Output visibility

**Status:** resolved

- [x] An invalid Output doesn't reach the next Step
- [x] The retried Step receives the validation errors as feedback
- [x] Maximum attempts is configurable per Step and defaults to 3
- [x] When attempts run out, the Run fails or pauses as configured
- [x] The Run view shows attempts and failure reasons per Step
- [x] Engine tests script a model that fails then succeeds, and one that never succeeds

## Comments

Implemented and merged on `integration/telemachus-v1`; code review fixes in `fix/code-review`.
