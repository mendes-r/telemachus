# 04: The Step panel shows what declaring a skill grants

**What to build:** In Builder mode, the Step panel lists, read-only, the Skill Scripts each declared skill brings, and says that granting a skill means trusting its scripts. The README describes Skill Scripts.

**Blocked by:** 03: The Inventory shows Skill Scripts and their problems

**Status:** resolved

- [x] Each declared Required or Available Skill lists its Skill Scripts, read-only
- [x] A warning says scripts are trusted code that file path limits don't apply to
- [x] Skills without scripts look as they do today
- [x] The README describes Skill Scripts where it describes what a Step can do

## Comments

Implemented on `ticket/skill-scripts-04`.

- The list shows under a skill only where it is ticked (Required or Available). The warning appears once, below both skill lists, when a declared skill has a Skill Script.
- The README held only the banner, so there was no place describing what a Step can do; a short "What a Step can do" section was added.
- Checked in a real browser (Chromium) over a throwaway Workspace. Only the picker logic has a test; the spec adds no UI tests.
