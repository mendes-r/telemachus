# 03: The Inventory shows Skill Scripts and their problems

**What to build:** A Designer sees each skill's Skill Scripts in the Inventory, and learns about unusable or ambiguous ones before a Run.

**Blocked by:** 01: A Required Skill's script runs in a Step

**Status:** resolved

- [x] The Inventory lists each skill's Skill Scripts
- [x] A non-executable file directly in `scripts` is an Inventory problem
- [x] A file in `scripts` resolving outside the skill's folder is an Inventory problem
- [x] Copies of a skill with different script names or contents are a conflict
- [x] Changes under `scripts` refresh the Inventory live
- [x] Engine tests cover each case

## Comments

Implemented and merged on `integration/skill-scripts`.

- Every non-executable file directly in `scripts` is reported, including stray ones.
- On Windows the message still says "not executable", where it means the file has no shebang.
- A broken link directly in `scripts` is an Inventory problem.
- The Inventory screen's list of Skill Scripts has not been viewed in a browser.
