# 04: Pinned approval

**What to build:** Spec "Pinned approval", and the automatic selection in "The panel". Read [docs/specs/0003-run-mode-anatomy.md](../../../docs/specs/0003-run-mode-anatomy.md), including Scope, Testing and Out of Scope; GLOSSARY.md fixes the words.

**Blocked by:** 03

**Status:** ready-for-agent

- [ ] Output, comment, Approve and Reject (comment required) pinned above any selection; can't be folded
- [ ] Collapsed panel edge shows a badge; a Run that starts waiting while open doesn't move the selection
- [ ] Opening a waiting Run opens the panel and selects the waiting Step
- [ ] Approval controls leave the bottom bar, which keeps Cancel Run and Discard branch
- [ ] Smoke tests approve and reject from the pinned block
