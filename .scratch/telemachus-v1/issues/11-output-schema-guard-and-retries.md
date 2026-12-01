# 11: Output-schema Guard and retries

**What to build:** A Transition can carry an Output-schema Guard: the next Step starts only if the previous Step's Output validates against its declared schema. When the Guard fails, the Run goes back into the same Step with the validation errors as feedback, up to the Step's maximum attempts (default 3). When attempts run out, the Run fails or pauses for the Operator, as the Workflow declares. The Run view shows each attempt and why it failed.

**Blocked by:** 05: Sequences and Output visibility

**Status:** ready-for-agent

- [ ] An invalid Output doesn't reach the next Step
- [ ] The retried Step receives the validation errors as feedback
- [ ] Maximum attempts is configurable per Step and defaults to 3
- [ ] When attempts run out, the Run fails or pauses as configured
- [ ] The Run view shows attempts and failure reasons per Step
- [ ] Engine tests script a model that fails then succeeds, and one that never succeeds
