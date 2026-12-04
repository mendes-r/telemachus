# 03: One panel in Run mode

**What to build:** Spec "Layout", "The panel", "Run, nothing selected" and "Words". Read [docs/specs/0003-run-mode-anatomy.md](../../../docs/specs/0003-run-mode-anatomy.md), including Scope, Testing and Out of Scope; GLOSSARY.md fixes the words.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] The three dock bands are one panel, about 360px wide, collapsing as in Builder mode
- [ ] Workflow switcher top left lists runnable Workflows; invalid ones show the reason and can't be started
- [ ] Runs control: history newest first with status, start time, Version or Draft, Run Inputs; waiting Runs from any Workflow pinned with a badge
- [ ] No Run: Run Inputs and Start Run; New Run returns there with the Run's Inputs filled in
- [ ] Entering Run mode shows the Workflow open in Builder mode with no Run; an open Run survives a mode switch and back
- [ ] Run summary: visible fields, Now line, last Output, and closed sections Run Inputs, Steps taken, Cost and time, Evals, Changes
- [ ] The selection never moves while a Run is live; Steps are keyboard reachable
- [ ] What the old bands showed about Steps and Transitions stays reachable until tickets 06 to 08 reshape it
- [ ] Smoke tests updated: start a Run from the panel, choose a past Run
