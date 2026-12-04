# 03: Skills and Tools are attached through pickers

**What to build:** Spec sections "Skills", "Tools" and "Pickers", plus the short empty-slot hints from "Adding a Step" and "Words". Read [docs/specs/0002-builder-step-anatomy.md](../../../docs/specs/0002-builder-step-anatomy.md), including Scope, Testing and Out of Scope; GLOSSARY.md fixes the words.

**Blocked by:** 02

**Status:** ready-for-agent

- [ ] Only attached skills and Tools are listed, each list with a [+]
- [ ] Each skill appears once, with a switch Always loaded / On demand; a new one is Always loaded
- [ ] Skills with Skill Scripts are marked "has scripts · trusted code" on row and picker; the opened row lists them and explains the trust; they appear nowhere else
- [ ] One Tools list: MCP tools (with server), file access (Read files or Read and write, path limits), Shell
- [ ] Missing or conflicting skills and missing tools are marked and removable
- [ ] Searchable picker; rows show name and one line, opening shows description, contents, path; conflicts and MCP servers needing setup or failed show a reason; updates live
- [ ] Each empty slot has one short hint
- [ ] Playwright: add a skill and a Tool through the pickers, switch a skill to On demand
