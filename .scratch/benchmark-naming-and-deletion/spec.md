# Benchmark naming and deletion: Measurements, deleting them, and finding a Case's criteria again

**Status:** ready-for-agent

## Problem Statement

A **Designer** using Benchmark mode runs into three problems.

1. **Measurements can't be removed.** A **Benchmark Run** that measured a broken **Setup**, or one made while trying things out, stays in the Benchmark Runs band forever. Nothing on that band deletes it. The only way to get rid of old stats is **Delete Benchmark**, which also throws away every **Benchmark Case** and **Calibration Label**.
2. **The criteria vanish after freezing.** When the Designer starts a **Reference Run**, they write what a good result is (the judge's "Rubric"). Once the Run is frozen into a **Benchmark Case**, those criteria are never shown again where the Designer looks for them:
   - The Benchmark's **Settings** band holds only the judges.
   - The Cases table shows only the **Grader** kind.
   - The frozen Run's own view only links to the Case.

   The criteria survive, and can be edited, only inside the Case panel, and nothing points there.
3. **The names mislead.** "Benchmark Run" reads like the suite of Cases, and sits next to "Reference Run", which is a real **Run** of a completely different kind. A Benchmark Run is not a Run at all: it starts **Trials**, and those are the Runs. "Rubric" is jargon for what the UI elsewhere calls "what a good result is".

## Solution

- **Benchmark Run** is renamed **Measurement** everywhere the Designer reads it, and in the code. It matches the existing **Measure** button, and leaves "Run" meaning only something that walks the **Workflow** (an ordinary Run, a Reference Run or a Trial). The suite keeps its name, **Benchmark**. A Reference Run keeps its name until it is frozen, and is a **Benchmark Case** after.
- The **Measurements** band gets **Delete** on each finished Measurement, and **Delete all Measurements** for the open Workflow. Deleting a Measurement also deletes the **Comparisons** that use it, and the confirmation names them. **Benchmark Cases**, their criteria and **Calibration Labels** are always kept.
- A Case's criteria stay on the Case, since each Case can be graded differently. They become visible where the Designer looks:
  - the first line of what a good result is appears in the Cases table and list;
  - **Settings** says where the criteria live;
  - the frozen Reference Run's view shows them read-only.
- The judge's **Rubric** box is relabelled **What a good result is**.
- Deleting a Reference Run from Run history that hasn't been frozen yet warns that it will be lost as a Benchmark Case.
- The Guide's know-how is corrected: **Start as Reference Run** is offered for every Workflow, as the code already does, not only for Workflows without **Run Inputs**.

## User Stories

1. As a Designer, I want the band of past measurements to be called **Measurements**, so that I don't mistake it for my set of Benchmark Cases.
2. As a Designer, I want each entry in that band called a Measurement, so that "Run" only ever means something that walks my Workflow.
3. As a Designer, I want the **Measure** button and the **Measurements** band to share a word, so that I see they belong together.
4. As a Designer, I want the Case panel's list of what measured this Case to say **Measurements**, so that the naming is the same everywhere.
5. As a Designer, I want the Compare sheet and Comparison report to say I am comparing two Measurements, so that I know what is set side by side.
6. As a Designer, I want the empty-state texts of Benchmark mode and the Measure sheet to use **Measurement**, so that the first thing I read teaches me the right word.
7. As a Designer, I want the Builder's note about the newest measurement to say **Measurement**, so that Builder and Benchmark mode agree.
8. As a Designer, I want the Guide to call it a Measurement, so that its answers match the screen.
9. As a Designer, I want **Delete Benchmark** to say it deletes "Measurement summaries", so that the old name doesn't linger in a confirmation.
10. As a Designer, I want **Start as Reference Run** to keep its name, so that I know I am starting a real Run that may be discarded, not a Case yet.
11. As a Designer, I want the word "Benchmark Case" to appear only once I freeze, so that a discarded Reference Run never looks like a lost Case.
12. As a Designer, I want a **Delete** control on each finished Measurement in the band, so that I can remove one measured on a broken Setup.
13. As a Designer, I want Delete to be unavailable while a Measurement is still measuring, so that I stop it first and nothing is half-deleted.
14. As a Designer, I want a confirmation before a Measurement is deleted, so that one mis-click doesn't lose stats.
15. As a Designer, I want the confirmation to name the Comparisons that use the Measurement, so that I know which verdicts go with it.
16. As a Designer, I want those Comparisons deleted with it, so that no Comparison is left with a missing side.
17. As a Designer, I want the other Measurements' stats untouched when I delete one, so that deleting the middle of my timeline only removes that point.
18. As a Designer, I want to be able to compare the Measurements on either side of a deleted one myself, so that I can rebuild the comparison I care about.
19. As a Designer, I want my Calibration Labels kept when I delete a Measurement whose Trials I labelled, so that my judge calibration is not lost.
20. As a Designer, I want the Trial detail a Measurement kept to be removed with it, so that deleting really frees the disk.
21. As a Designer, I want a deleted Measurement's summary removed from the Benchmarks branch, so that it is gone from my Workspace's record and not only from this screen.
22. As a Designer, I want the deletion to travel with **Share**, so that my team doesn't keep seeing a Measurement I removed.
23. As a Designer on a team, I want a Measurement someone else deleted to stay deleted when our copies are combined, so that it doesn't come back.
24. As a Designer, I want the overview's mean grade and freshness to fall back to the newest remaining Measurement after a delete, so that the overview never shows a deleted one.
25. As a Designer, I want a **Delete all Measurements** control in the Measurements band, so that I can wipe a Workflow's stats and start measuring fresh.
26. As a Designer, I want Delete all to keep my Benchmark Cases, their criteria and my Calibration Labels, so that I don't have to rebuild my Benchmark.
27. As a Designer, I want Delete all's confirmation to give the counts ("Delete 5 Measurements and 3 Comparisons of {Workflow}? Its Benchmark Cases are kept."), so that I know what goes.
28. As a Designer, I want Delete all to be unavailable while one of the Workflow's Measurements is measuring, so that it can't race a running Measurement.
29. As a Designer, I want Delete all to affect only the open Workflow, so that other Workflows' Measurements are safe.
30. As a Designer, I want the band to show its empty state after Delete all, so that I see the Workflow is ready to be measured again.
31. As a Designer, I want to see the first line of what a good result is in the Cases table, so that I can tell my Cases apart by what they expect.
32. As a Designer, I want the narrow Cases list to show it too, so that a narrow window doesn't hide it.
33. As a Designer, I want the Cases table to show the command or the Output field for non-judge Graders, so that every Case shows how it is judged.
34. As a Designer, I want the **Settings** band to say "Each Benchmark Case keeps its own criteria: open a Case to read or change them.", so that I stop looking for them there.
35. As a Designer, I want a frozen Reference Run's view to show its criteria read-only under "Frozen as Benchmark Case …", so that I can read what I wrote without leaving Run mode.
36. As a Designer, I want that read-only view to say the Case's current criteria are changed in Benchmark mode, so that I know where to edit them.
37. As a Designer, I want the judge's text box labelled **What a good result is**, with the hint "The judge grades against this", so that I know what to write without knowing the word "rubric".
38. As a Designer, I want the same label at start, in the Freeze dialog and in the Case panel, so that I recognise it in all three places.
39. As a Designer, I want deleting a Reference Run that hasn't been frozen to warn that it will be lost as a Benchmark Case, so that I don't throw away a Case by accident.
40. As a Designer, I want deleting a frozen or discarded Reference Run to show the ordinary confirmation, so that I am not warned when nothing is lost.
41. As a Designer, I want the Guide to tell me **Start as Reference Run** is there for every Workflow, so that its advice matches the screen.
42. As a Designer, I want the Guide to know about **Delete** and **Delete all Measurements**, so that it can tell me how to clear old stats.
43. As a Designer, I want Measurements recorded before the rename to still be listed, compared and shared, so that upgrading Telemachus loses nothing.
44. As a Designer on a team where some copies run an older Telemachus, I want our Benchmarks branch to keep merging, so that the rename doesn't break Share.

## Implementation Decisions

- **Glossary.** Already done in this change: **Measurement** replaces **Benchmark Run**. Its *Avoid* list names Benchmark Run and says a Measurement is not a Run. The **Judge Grader** grades against "what the Designer wrote a good result is", with "rubric" and "judge instruction" on its *Avoid* list. No new terms beyond these.
- **Rename scope.** "Benchmark Run" becomes "Measurement" in:
  - all UI text, the Guide's know-how, README, docs and CHANGELOG;
  - engine and UI identifiers and module names (the record, store, handle, band and live-data hook);
  - the HTTP routes under one `measurements` resource, replacing the `benchmark-runs` routes;
  - the UI's live event stream.

  ADRs 0018 and 0019 take the new term in place, with one line recording the old name. Research notes in `docs/research` are left as written.
- **Stored names unchanged.** The Measurement summary file on the Benchmarks branch keeps its folder and file naming. Every JSON key already written to disk, locally or on the branch, keeps its name, so existing records load and diverged copies from older Telemachus still merge. A short code comment at the storage boundary says the stored name predates the rename. The local record store keeps reading its existing location.
- **Delete one Measurement.** This is a new engine operation, exposed as a DELETE on the Measurement resource.
  - It refuses with an engine error while the Measurement is measuring. The error code is in the same family as the existing "not finished" errors.
  - It removes, in this order:
    - the Comparisons that use it, as baseline or candidate;
    - the local record and any kept Trial detail;
    - the summary on the Benchmarks branch, as one commit named after the Measurement.
  - It reports which Comparisons it deleted.
  - Calibration Labels are untouched: the Benchmark already keeps its own copy of each labelled result.
- **Delete all Measurements.** This is a new engine operation for one Workflow, exposed as a DELETE on the Measurements collection, filtered by Workflow.
  - It refuses while any of that Workflow's Measurements is measuring.
  - It removes every one of that Workflow's Measurements and Comparisons the same way as a single delete, with one commit on the branch for all the summaries.
  - It returns the counts.
- **Confirmation counts.** The UI computes the counts and Comparison names for both confirmations from the data it already holds (the Measurements and Comparisons timeline). No preview endpoint.
- **Share and merge.** No change. The existing three-way combine already carries a file removed on one side and unchanged on the other. Deleting stays a local commit; only **Share** pushes, per ADR 0019.
- **Criteria display.**
  - The Cases table and list show a one-line criteria summary per Case: the first line of what a good result is for a judge, the command for a command Grader, the field for an Output-field Grader. It is truncated, with the full text as a tooltip.
  - The Settings band gets the one static line.
  - The frozen Reference Run note in the Run view shows the criteria it was frozen with, read-only, from the Run's reference state, which already holds them. A link goes to the Case.
- **Label.** The shared Grader fieldset relabels the judge field **What a good result is**, with the hint. The stored field keeps its name.
- **Reference Run delete warning.** The Run history confirmation adds a warning when the Run is a Reference Run that is still waiting. Engine behaviour is unchanged.
- **Guide know-how.**
  - Fix the sentence about **Start as Reference Run**.
  - Rename Benchmark Run to Measurement.
  - Add **Delete** and **Delete all Measurements** to the Benchmark mode section.
  - Add **What a good result is** where the criteria are described.

  Every bold name must exist on screen in its section.
- **No new ADR.** None of these decisions is hard to reverse. Keeping the old stored names is recorded in the ADR 0019 note and the code comment.

## Testing Decisions

- Good tests here drive behaviour from outside and check what the Designer or another copy of the branch would see: HTTP responses, files on the Benchmarks branch, rendered text and controls. They do not assert internal calls or module structure.
- **Main seam: the HTTP app over a real engine in a fixture Workspace.** This is the same set-up as the existing benchmark editing API and benchmarks API tests, using the benchmark fixture's helpers for measuring and reading the branch. Cover:
  - deleting a finished Measurement removes it from the list and its summary from the branch;
  - deleting a measuring Measurement is refused;
  - Comparisons using it are deleted and reported, and others survive;
  - Calibration Labels survive;
  - Delete all removes only that Workflow's Measurements and Comparisons and keeps Cases and criteria;
  - a summary written under the old stored name still lists and compares;
  - the old `benchmark-runs` routes no longer exist.
- **Sharing.** Extend the existing sharing tests: a Measurement deleted on one copy stays deleted after combining with a copy that didn't change it.
- **UI render tests (jsdom)**, following the Benchmark mode, Grader form and Comparison report tests:
  - the Measurements band's labels, Delete and Delete all, disabled while measuring, and the confirmations' names and counts;
  - the one-line criteria in the Cases table and list for each Grader kind;
  - the Settings line;
  - the read-only criteria on a frozen Reference Run;
  - the **What a good result is** label;
  - the warning only for a waiting Reference Run in Run history.
- **Guide know-how test.** It must pass with the new bold names. No change to its sections unless a new `##` section is added.
- **E2E.** Add one step to the existing benchmark smoke: measure, delete the Measurement, see the band empty.
- Existing tests that name Benchmark Run are renamed along with the code. Their assertions are otherwise unchanged.
- `npm run check` and `npm run test:e2e` pass.

## Out of Scope

- Deleting a single **Comparison** on its own.
- Deleting or editing individual **Trials**.
- Moving a Case's criteria into Benchmark-wide **Settings**, or sharing one rubric across Cases.
- Renaming stored files or JSON keys, or migrating existing data.
- Changing when an ordinary Run can be deleted, or adding Delete to the open Run's view.
- Renaming **Reference Run**, **Benchmark Case** or **Benchmark**.
- Undo for any delete beyond what git history on the Benchmarks branch already allows.

## Further Notes

- Decided with the Designer in a grilling session on 2026-12-20. The glossary changes are already made in this change.
- The rename is the widest part (about 400 occurrences in prose, plus identifiers). Doing it first, as its own ticket, keeps the deletion and criteria work reviewable.
