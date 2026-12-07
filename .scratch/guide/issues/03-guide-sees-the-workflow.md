# 03: The Guide sees your Workflow

**What to build:** The Designer asks about what they have open, for example "why can't this run?" or "which skill should this Step have?", and the Guide answers about their Workflow.

With each question it is given the open draft including unsaved edits, the draft's validation problems, and the names and descriptions of the Workspace's skills and MCP tools. It is not given AGENTS.md or any other repository file, and it still has no tools. It explains a problem and how the Designer can solve it; it never solves it for them.

**Blocked by:** 01: Talk to the Guide

**Status:** ready-for-agent

- [ ] An edit made but not saved is reflected in the next question
- [ ] The draft's validation problems are given to the Guide, as the editor shows them
- [ ] Skill and MCP tool names and descriptions are given to it; AGENTS.md, other repository files and `.env` values are not
- [ ] With no Workflow open, or a file that isn't a valid Workflow, the Guide still answers and knows which of the two it is
- [ ] README says that the draft and the skill and MCP tool descriptions are sent to the chosen Provider
- [ ] `npm run check` and `npm run test:e2e` pass
