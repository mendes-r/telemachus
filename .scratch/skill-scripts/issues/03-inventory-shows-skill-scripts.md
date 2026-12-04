# 03: The Inventory shows Skill Scripts and their problems

**What to build:** A Designer sees each skill's Skill Scripts in the Inventory, and learns about unusable or ambiguous ones before a Run.

**Blocked by:** 01: A Required Skill's script runs in a Step

**Status:** ready-for-agent

- [ ] The Inventory lists each skill's Skill Scripts
- [ ] A non-executable file directly in `scripts` is an Inventory problem
- [ ] A file in `scripts` resolving outside the skill's folder is an Inventory problem
- [ ] Copies of a skill with different script names or contents are a conflict
- [ ] Changes under `scripts` refresh the Inventory live
- [ ] Engine tests cover each case
