# 07: Step anatomy in a Run

**What to build:** Spec "Run, Step selected" item 3 and "Engine: Skill details". Read [docs/specs/0003-run-mode-anatomy.md](../../../docs/specs/0003-run-mode-anatomy.md), including Scope, Testing and Out of Scope; GLOSSARY.md fixes the words.

**Blocked by:** 06

**Status:** ready-for-agent

- [ ] Skills marked loaded, not loaded or refused; Tools with call count and refusals
- [ ] A new Run records description and Skill Script names of each skill its Steps declare
- [ ] Run mode takes 'has scripts' from the record; older Runs show no marker and say 'skill details not recorded'
- [ ] Without a Run, and in Builder mode, the marker comes from the Inventory
- [ ] Engine test: recorded details don't change when the skill does
