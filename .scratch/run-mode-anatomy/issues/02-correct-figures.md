# 02: Correct figures

**What to build:** Spec "Engine: Figures" and "Rejected Outputs". Read [docs/specs/0003-run-mode-anatomy.md](../../../docs/specs/0003-run-mode-anatomy.md), including Scope, Testing and Out of Scope; GLOSSARY.md fixes the words.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] A Step's figures are the sum over its Visits, counting each Attempt once; the Run total is the sum of its Steps
- [ ] Worked out from recorded events, so older records read correctly
- [ ] Run view and Performance agree; no double counting after a rejection
- [ ] Rejected Outputs are recoverable per Attempt from recorded events
- [ ] Eval means unchanged
- [ ] Engine tests for a looped Step, a rejected then approved Step, and a record written before this change
