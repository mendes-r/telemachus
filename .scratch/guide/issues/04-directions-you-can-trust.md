# 04: Directions you can trust

**What to build:** The Guide's know-how covers the whole editor and how to design a Workflow (Steps, Transitions, Guards, loops, skills and tools, Outputs, Evals, Run Inputs), in the glossary's words, naming controls by their on-screen labels. Where something can only be set in the Workflow's YAML file, it says so instead of pointing at a control.

The know-how stays true as the UI changes: a test fails when it names a control the UI no longer has.

**Blocked by:** 01: Talk to the Guide

**Status:** ready-for-agent

- [ ] Every Builder mode control and every Workflow setting is covered, each checked against the UI
- [ ] Settings with no control in the editor are described as YAML-only
- [ ] Control names are marked in the Markdown so a test can tell them from ordinary text
- [ ] The test fails when a quoted control is renamed or removed (shown by trying it)
- [ ] AGENTS.md tells contributors to update the know-how when they change Builder mode
- [ ] `npm run check` passes
