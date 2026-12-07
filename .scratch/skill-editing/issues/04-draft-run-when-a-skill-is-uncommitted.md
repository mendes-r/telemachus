# 04: A Run is a Draft when a skill it uses is uncommitted

**What to build:** Runs read skills from the working copy, but a Workflow Version records only the Workflow file. So a Run with an edited, uncommitted skill would be compared with Runs that used the old skill. After this change, a Run is also a Draft Run when the SKILL.md of any skill its Steps declare (Required or Available) has uncommitted changes or was never committed. Other files in a skill's folder and undeclared skills don't count.

**Blocked by:** 01

**Status:** resolved

- [x] Starting a Run checks the SKILL.md of every declared skill. If any is uncommitted or untracked, the Run is a Draft with no Workflow Version and is left out of performance comparisons.
- [x] A Run whose declared skills are all committed, and whose Workflow file is committed, still gets its Workflow Version.
- [x] The GLOSSARY **Draft Run** entry covers uncommitted skills a Step declares.
- [x] The Draft badge's tooltip says whether the Workflow file or a skill was uncommitted.
- [x] The know-how line about committing the Workflow before comparing Runs also mentions the skills its Steps use.
- [x] Tests cover: a committed skill (not a Draft), an edited skill (Draft), a new untracked skill (Draft), an edited undeclared skill (not a Draft) and an edited extra file in a declared skill's folder (not a Draft). `npm run check` passes.

**Order:** 01 first. Then 02 and 04 can run in parallel, and 03 comes after 02.
