# 05: Show a Case's criteria again, labelled "What a good result is"

**What to build:** A **Benchmark Case**'s criteria stay on the Case, and the Designer can see them where they look:
- **Cases table and list:** each Case shows a one-line summary of how it is graded. For a judge it is the first line of what a good result is; for a command Grader, the command; for an Output-field Grader, the field. The summary is truncated, with the full text as a tooltip.
- **Settings band:** says "Each Benchmark Case keeps its own criteria: open a Case to read or change them."
- **Run view:** a frozen Reference Run shows the criteria it was frozen with, read-only, under "Frozen as Benchmark Case …". It says the Case's criteria are changed in Benchmark mode, and links there.
- **Judge text box:** labelled **What a good result is**, with the hint "The judge grades against this", wherever criteria are written (start sheet, Freeze dialog, Case panel). The stored field keeps its name.
- **Guide's know-how:** describes all of this and says **What a good result is**.

**Blocked by:** None (can start immediately). It edits some of the same Benchmark mode text as 02, so merge after 02 if they run in parallel.

**Status:** ready-for-agent

- [ ] UI render test: the Cases table and list show the one-line criteria for each Grader kind
- [ ] UI render test: the Settings band shows the line about where criteria live
- [ ] UI render test: a frozen Reference Run shows its criteria read-only, with the link to Benchmark mode
- [ ] UI render test: the judge box is labelled What a good result is, with its hint, in the start sheet, Freeze dialog and Case panel
- [ ] No user-visible text says "rubric"
- [ ] The Guide's know-how is updated, and its test passes
- [ ] `npm run check` and `npm run test:e2e` pass
