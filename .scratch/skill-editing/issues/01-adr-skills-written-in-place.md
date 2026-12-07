# 01: Telemachus may write a skill in place

**What to build:** Record the decision that Telemachus may create and edit a skill's SKILL.md where it already lives, in its usual format, and only when the Designer saves it. It still never moves, converts, regenerates, renames or deletes a skill, and removing Telemachus still leaves the Workspace working. This narrows ADR 0002 without replacing it. The glossary should say the same.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] ADR 0009 records the decision, the options considered (stay read-only; own a canonical format; edit in place) and why "edit in place" was chosen.
- [x] ADR 0002 links to ADR 0009 as narrowing it.
- [x] The GLOSSARY entries for **Workspace** and **Resource** say a skill may be created or edited from Telemachus, in place and only when the Designer saves. "Never takes ownership" still holds. No implementation detail goes in the glossary.
- [x] The README is checked: if it says Telemachus only reads skills, it is updated.
