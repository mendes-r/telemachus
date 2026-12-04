# 01: Resume keeps the Run's Workflow

**What to build:** Spec "Engine: Resume keeps the Run's Workflow" and ADR 0007. Read [docs/specs/0003-run-mode-anatomy.md](../../../docs/specs/0003-run-mode-anatomy.md), including Scope, Testing and Out of Scope; GLOSSARY.md fixes the words.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Approve and reject use the Run's Workflow Version or Draft snapshot, not the current file
- [ ] If it can't be read back, the decision is refused with the reason (shown to the Operator); the Run stays paused and can be cancelled
- [ ] Engine tests for a committed Version, a Draft Run and the refusal
- [ ] Existing Run records still open
