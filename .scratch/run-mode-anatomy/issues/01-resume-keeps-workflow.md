# 01: Resume keeps the Run's Workflow

**What to build:** Spec "Engine: Resume keeps the Run's Workflow" and ADR 0007. Read [docs/specs/0003-run-mode-anatomy.md](../../../docs/specs/0003-run-mode-anatomy.md), including Scope, Testing and Out of Scope; GLOSSARY.md fixes the words.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Approve and reject use the Run's Workflow Version or Draft snapshot, not the current file
- [x] If it can't be read back, the decision is refused with the reason (shown to the Operator); the Run stays paused and can be cancelled
- [x] Engine tests for a committed Version, a Draft Run and the refusal
- [x] Existing Run records still open

## Comments

- `engine/run-workflow.ts` reads a Run's Workflow back for both its graph and `approve`/`reject`. Draft snapshots are re-parsed, so older ones get schema defaults.
- A refusal is the `cannot-resume` error (409). It is also raised when a skill the Workflow uses has gone, which would otherwise be dropped silently.
- A deleted or invalid current Workflow file no longer blocks a decision.
- The bottom bar now offers Cancel Run while an approval is pending; before, a refused Run could not be cancelled from the app.
