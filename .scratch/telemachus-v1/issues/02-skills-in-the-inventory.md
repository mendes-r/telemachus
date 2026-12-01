# 02: Skills in the Inventory

**What to build:** The Inventory shows every skill in the Workspace, found in every known skills location (for example `.github/skills`, `.claude/skills`, `.agents/skills`), each with where it was found, its name, description and contents. When the same skill name is defined differently in two locations, the Inventory flags the conflict instead of picking one. Skill files are only read, never modified. Each location is handled by a small, read-only Resource reader that produces the shared Resource shape.

**Blocked by:** 01: Walking skeleton

**Status:** ready-for-agent

- [ ] Skills in each known location appear in the Inventory, grouped under skills
- [ ] Each skill shows where it was found, its name, description and contents
- [ ] Identical skills in two locations aren't reported as a conflict; different definitions with the same name are
- [ ] Malformed skill files appear as an Inventory problem rather than crashing the scan
- [ ] Adding a new location requires only a new reader
- [ ] Engine tests use fixture Workspaces with skills in several locations, including conflicts and malformed files
