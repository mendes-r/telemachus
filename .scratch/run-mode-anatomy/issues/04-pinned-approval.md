# 04: Pinned approval

**What to build:** Spec "Pinned approval", and the automatic selection in "The panel". Read [docs/specs/0003-run-mode-anatomy.md](../../../docs/specs/0003-run-mode-anatomy.md), including Scope, Testing and Out of Scope; GLOSSARY.md fixes the words.

**Blocked by:** 03

**Status:** resolved

- [x] Output, comment, Approve and Reject (comment required) pinned above any selection; can't be folded
- [x] Collapsed panel edge shows a badge; a Run that starts waiting while open doesn't move the selection
- [x] Opening a waiting Run opens the panel and selects the waiting Step
- [x] Approval controls leave the bottom bar, which keeps Cancel Run and Discard branch
- [x] Smoke tests approve and reject from the pinned block

## Comments

- `ui/run/pending-approval.tsx` is the pinned block (reusing `.dock-panel .pinned`) and renders `approval-controls.tsx`. A refused decision is shown there.
- The typed comment is held in `run-mode.tsx`, so collapsing the panel keeps it.
- "Opening" means choosing from **Runs**: `open-run` takes `waitingAt`. Starting a Run never passes it.
- Cancel Run now also shows while an approval is waiting.
- The e2e fixture models answer by what is asked, so specs can start any number of Runs. A test should not leave a Run waiting: the approval counts are shared.
