# Workflow Benchmarks

Decided in a design session on 2026-12-13, from the [research note](../../docs/research/workflow-benchmarking.md). The lasting parts are [ADR 0015](../../docs/adr/0015-trials-run-in-sealed-history-free-repositories.md) (sealed Trials) and [ADR 0016](../../docs/adr/0016-a-workflow-version-includes-its-skills-and-model-profiles.md) (what a Workflow Version includes). Terms: **Benchmark**, **Benchmark Case**, **Grader**, **Benchmark Run**, **Trial** and **Benchmark mode** in GLOSSARY.md.

## Problem Statement

A Designer changes a Workflow, for example a stricter instruction, a different Model Profile, or an extra review Step, and wants to know whether the change helped. Today the only evidence is a handful of Runs and the Performance figures of the one Run that is open. Steps run on models that never answer the same way twice, so one Run, or a few, can't tell a real improvement from luck. The research shows single-run differences of 2–6 points between *identical* agent setups. Performance also averages only succeeded Runs, shows no spread, and compares Runs made on whatever inputs happened to be used. There is no way to give two Workflow Versions the same problems, repeat them, grade the result automatically, and get an answer that says "better", "worse", "no meaningful difference" or "can't tell yet".

Two smaller problems sit underneath:

- **A Workflow Version doesn't cover everything it should.** It changes only when the Workflow file changes, so a committed change to a skill or Model Profile it uses doesn't count as a new version.
- **Runs aren't sealed from each other.** A Step's shell can read other Runs' branches and the Workspace's history.

## Solution

A third mode, **Benchmark mode**, beside Builder and Run mode.

The Designer keeps **Benchmarks** in the Workspace, committed and shared with the team. A Benchmark is a named set of **Benchmark Cases**. Each Case is one fixed problem: the Workspace commit it starts from, the Run Inputs it gives, and a **Grader** that judges the result. The Grader is a command (for example hidden tests) or a check on an Output Field.

A **Benchmark Run** compares two committed **Workflow Versions**, a baseline and a candidate, of the same Workflow or of two different Workflows. It runs each one K times on every Case: these Runs are **Trials**. Trials run in random, interleaved order, unattended, each in a sealed repository of its own. Each finished Trial is graded. The Benchmark Run then reports:

- the paired difference in mean grade with a 95% interval
- a verdict decided by a margin the Designer fixed in advance
- reliability figures: pass^k and pass@k
- cost, Turns and duration as guardrails
- a strip of Trial results for each Case, linking to each Trial's transcript and trace

Before anything is spent, Benchmark mode checks the Graders. It also shows how many Trials will run, what they're likely to cost, and the smallest effect the chosen number of Cases and K can detect.

## User Stories

### Versions

1. As a Designer, I want a committed change to a skill my Steps declare to make a new Workflow Version, so that I can compare before and after a skill change.
2. As a Designer, I want a committed change to a Model Profile my Steps name to make a new Workflow Version, so that "same Workflow, different model" can be compared.
3. As a Designer, I want to pick a Workflow Version from a list of the commits that changed the Workflow, its skills or its Model Profiles, each showing its commit message, date and short SHA, so that I can find the version I mean without leaving Telemachus.
4. As a Designer, I want the version list to say which of the three changed in each commit, so that I know what a comparison will test.
5. As a Designer, I want Benchmark mode to refuse an uncommitted Workflow as either side and tell me to commit it, so that every verdict is tied to a commit I can return to.
6. As a Designer, I want Performance to keep Runs before and after a committed skill or Model Profile change apart, so that its figures don't mix two different setups.

### Benchmarks and Benchmark Cases

7. As a Designer, I want to create a named Benchmark in Benchmark mode, so that a set of problems can be reused across many comparisons.
8. As a Designer, I want Benchmarks committed in the Workspace, so that my team compares on the same problems.
9. As a Designer, I want a Benchmark to declare its own Run Inputs, so that any Workflow taking the same inputs can be compared on it.
10. As a Designer, I want to add a Benchmark Case by hand, by choosing a commit, filling in the Run Inputs and setting a Grader, so that I can turn a known problem into a test.
11. As an Operator or Designer, I want "Make a Benchmark Case from this Run" in the Run view, taking that Run's base commit and Run Inputs, so that real problems become Cases with little effort.
12. As a Designer, I want to edit and delete Cases, so that the Benchmark keeps up with my work.
13. As a Designer, I want Benchmark files to be plain YAML I can write by hand or review in a pull request, so that Benchmarks fit the usual git workflow.
14. As a Designer, I want each Case to keep its hidden files (for example tests) inside its Benchmark, out of reach of any Trial, so that a Workflow can't pass by reading the answer.
15. As a Designer, I want to attach an optional reference commit or patch to a Case, so that Telemachus can prove the Case can be solved and the Grader accepts a correct solution.
16. As a Designer, I want a Benchmark Run to refuse an uncommitted Benchmark and name the uncommitted files, so that the verdict is reproducible.

### Graders

17. As a Designer, I want a command Grader that runs after the Trial, in its result, with the Case's hidden files copied in, so that I can grade with real tests.
18. As a Designer, I want exit code 0 to mean pass, or a printed score from 0 to 1, so that both pass/fail and partial credit work.
19. As a Designer, I want a timeout per Case for the Grader, defaulting to 10 minutes, so that a hanging test can't stall the Benchmark Run.
20. As a Designer, I want the Grader's output kept with each Trial, so that I can see why it failed.
21. As a Designer, I want an Output Field Grader that compares a named field, read from the Step the Trial ended on, with an expected value, so that Workflows whose result is a verdict or a choice can be graded without a script.
22. As a Designer, I want the Output Field Grader to use exact match for choices, yes/no and numbers, and exact match or a pattern for text, so that the rule is plain.
23. As a Designer, I want each Grader checked before any Trial runs: it must fail on the untouched Case commit, and pass on the reference when there is one. That way a broken or already-solved Case is caught before I spend anything.
24. As a Designer, I want a warning when a Case has no reference, without being blocked, so that I can still start quickly.
25. As a Designer, I want a Case marked **suspect** when every Trial on both sides fails it, so that I check the Case before blaming the Workflow.

### Comparing

26. As a Designer, I want to compare two Workflow Versions of the same Workflow, so that I know whether my edit helped.
27. As a Designer, I want to compare Workflow Versions of two different Workflows on the same Benchmark, so that I can choose between two designs.
28. As a Designer, I want comparisons refused when a Workflow's Run Inputs don't match the Benchmark's, with each mismatch listed, so that both sides get exactly the same problem.
29. As a Designer, I want comparisons refused when an Output Field Grader names a field the Workflow's ending Steps don't declare, so that a Trial can't fail for a reason that has nothing to do with quality.
30. As a Designer, I want one side marked baseline and the other candidate, so that the verdict reads "the candidate is better or worse than the baseline".
31. As a Designer, I want to set K, the number of Trials per side per Case, with a default of 5, so that I trade cost against certainty.
32. As a Designer, I want to set a margin, the smallest gain worth having, defaulting to 5 points, so that "better" means better by an amount that matters.
33. As a Designer, I want K and the margin fixed once the Benchmark Run starts, so that I can't move the goalposts after seeing results.
34. As a Designer, I want to see before starting the number of Trials, an estimated cost (from past Runs of each Workflow Version where they exist), and the smallest effect this setup can detect, so that I know what my budget can prove.
35. As a Designer, I want an optional budget that stops the Benchmark Run when it's exceeded, so that a benchmark can't run up an unexpected bill.
36. As a Designer, I want a Stop button, so that I can end a Benchmark Run and still get a verdict over the Trials completed so far.
37. As a Designer, I want to set how many Trials run at once (1 to 8, default 2), so that I stay within rate limits.

### Running Trials

38. As a Designer, I want Trials run in random order with the two sides interleaved, so that provider drift and rate limits hit both sides alike.
39. As a Designer, I want every Trial to start from the Case's commit with the Workflow Version's Workflow file, skills and Model Profiles laid over it, so that only the Workflow differs between the sides.
40. As a Designer, I want `AGENTS.md` and MCP configuration taken from the Case's commit, so that both sides work in the same repository.
41. As a Designer, I want each Trial sealed in its own repository with no history, no other branches and no Benchmark files, so that no Trial can read a hidden test or another Trial's answer.
42. As a Designer, I want Operator Questions in a Trial closed as unanswered, so that no human answer adds variance.
43. As a Designer, I want approval Guards in a Trial approved automatically, so that Workflows with Guards can be benchmarked without a human introducing bias.
44. As a Designer, I want the report to say that questions went unanswered, Guards were approved automatically and Trials had no git history, so that I read the verdict with those differences in mind.
45. As a Designer, I want a Benchmark Run to pause when a Trial hits a subscription limit and resume itself at the reset time, so that an overnight benchmark finishes without me.
46. As a Designer, I want a Trial interrupted by a limit retried, never counted as a failure, so that limits don't bias the verdict.
47. As a Designer, I want a Trial whose Step ran out of attempts counted as a failed Trial, so that unreliability shows in the result.
48. As a Designer, I want a Trial that fails for an infrastructure reason retried once and then reported separately, so that a crash isn't scored as the Workflow's fault.
49. As a Designer, I want each Trial's diff and Grader output kept and its sealed repository deleted after grading, so that disk use stays small.
50. As a Designer, I want an option to keep Trial repositories, so that I can inspect one in full when something looks odd.

### Reading the result

51. As a Designer, I want the headline to show the mean grade of each side and the paired difference with its 95% interval, so that I see the size and the certainty together.
52. As a Designer, I want a verdict of **better**, **better, but not by the margin**, **worse**, **no meaningful difference** or **can't tell**, decided by rules fixed in advance, so that I don't have to interpret the statistics myself.
53. As a Designer, I want "can't tell" to say how many more Cases would likely settle it, using the spread just measured, so that I know what to do next.
54. As a Designer, I want pass^k and pass@k for each side when the grades are pass/fail, so that I see how reliable each version is, not just its average.
55. As a Designer, I want cost per Run, Turns, duration and Visits for each side, with paired intervals and failed Trials included, so that I see what a gain costs.
56. As a Designer, I want the verdict to say plainly when the candidate is better but costs more than a guardrail I set, so that I make the trade-off knowingly.
57. As a Designer, I want a strip per Case showing each Trial's result on both sides, so that I see where the change helped or hurt.
58. As a Designer, I want each Trial to open in the normal Run view with its trace, so that I can read the transcripts behind a disagreement.
59. As a Designer, I want validity notes listing infrastructure errors, suspect Cases, Cases at 0% or 100% on both sides, and Cases without a reference, so that I know how far to trust the verdict.
60. As a Designer, I want a history of Benchmark Runs, newest first, each with its verdict, so that I can follow a Workflow's progress over many changes.
61. As a Designer, I want to see a Benchmark Run's progress live (Trials done, running and waiting, and any pause with its reset time), so that I know when it will finish.

### Modes and isolation from the rest of Telemachus

62. As a Designer, I want a Benchmark mode button beside Builder and Run, so that benchmarking has its own place.
63. As an Operator, I want Trials kept out of Run mode's lists and out of Performance, so that my everyday Runs aren't buried under benchmark noise.
64. As a Designer, I want Benchmark Run records kept locally and git-ignored, like Run records, so that results don't clutter the repository.

## Implementation Decisions

- **Workflow Version identity (ADR 0016).** A Workflow Version is the newest commit that touched the Workflow file, a skill its Steps declare, or the Model Profiles file when a Model Profile its Steps name changed there. Draft detection keeps its three reasons. Performance's grouping follows the new identity. Runs recorded before the change keep their stored version. Git stays the only versioning: Telemachus never creates commits in the user's branches.
- **Version listing.** A new engine query lists the Workflow Versions of a Workflow, newest first. Each entry has the commit, message, date, and which of Workflow, skills or Model Profiles changed. It is built on git history, the same way `fileAt`-style helpers are today.
- **Benchmark storage.** Each Benchmark is a folder in the Workspace's `.telemachus/benchmarks/`, committed. It holds:
  - one file naming the Benchmark and declaring its Run Inputs, in the same form a Workflow declares them
  - one YAML file per Benchmark Case: id, Workspace commit, Run Inputs, Grader and an optional reference
  - each Case's hidden files

  A Benchmark is read only at a commit. An uncommitted Benchmark is refused, naming the files.
- **Grader shape.** A Grader is one of two kinds. A **command** Grader has setup, run and a timeout (default 10 minutes); exit 0 means a grade of 1, and a last output line of `{"score": x}` with 0 ≤ x ≤ 1 overrides it. An **output-field** Grader has a field name and an expected value or pattern. Every grade is a number from 0 to 1. A judge Grader is left for later, and the format leaves room for it.
- **Compatibility checks** run before a Benchmark Run starts:
  - each Workflow declares the Benchmark's Run Inputs, with the same names and kinds
  - for an output-field Grader, every Step a Workflow can end on declares that field
  - both sides are committed Workflow Versions
  - the Benchmark is committed

  Each failure is listed separately.
- **Grader check before spending.** Each Grader is run on the untouched Case commit and must fail (grade below 1). When a reference exists, it is run on the reference and must pass. A Case that fails the check blocks the start, with the reason. A Case without a reference only warns.
- **Sealed Trials (ADR 0015).** A new Trial repository module builds a repository containing a single parentless commit. That commit holds the Case commit's tree, overlaid with the Workflow Version's Workflow file, declared skills and Model Profiles file, and with `.telemachus/benchmarks/` and `.telemachus/runs/` removed. `AGENTS.md` and MCP configuration come from the Case commit. The Run engine starts a Run in a given repository and at a given Workflow Version, instead of a new worktree from HEAD. That is the one new way into the Run engine; every other Run behaviour is unchanged. After grading, the module records the diff against the Case commit and deletes the repository, unless "keep Trial repositories" is set.
- **Trial behaviour.** A Trial is a Run started with answering off and with Guards approved automatically by the Benchmark Run. Each automatic approval is recorded in the Run record as an approval by the Benchmark Run. A Trial's Run record is marked as a Trial and names its Benchmark Run, and Run mode's lists and Performance leave it out.
- **Benchmark Run engine.** It takes the Benchmark (at its commit), a baseline and a candidate Workflow Version, K, the margin, optional guardrails, the concurrency (1–8, default 2), an optional budget, and "keep Trial repositories". It then:
  1. runs the compatibility checks and the Grader check
  2. plans Cases × 2 × K Trials in an order drawn from an injected random source, with the two sides interleaved
  3. runs them under the concurrency limit
  4. grades each one as it finishes
  5. saves the record after every change

  On a Trial's limit pause, the whole Benchmark Run pauses and resumes at the reset time by an injected clock. The interrupted Trial is rerun and labelled as an infrastructure retry. An "exhausted" pause or a failed Run gives a grade of 0. An infrastructure failure is retried once and then reported separately, with no grade. When the budget is exceeded or Stop is pressed, no new Trials start, running ones finish, and the verdict covers the completed Trials.
- **New injection points on `openEngine`:** a clock and a random source, defaulting to the real ones.
- **Verdict module.** A pure module: given grades per Case and side, K, the margin and the guardrails, it returns:
  - each side's mean grade
  - the paired mean difference
  - the 95% interval: Student's t on the per-Case differences, clustered on the Case
  - the verdict
  - pass^k and pass@k when all grades are 0 or 1
  - paired intervals for each guardrail measurement
  - the smallest detectable effect for the planned Cases and K
  - for "can't tell", an estimate of the Cases needed

  The rule:
  - **better** when the lower bound is above the margin
  - **better, but not by the margin** when it is above 0 but not above the margin
  - **worse** when the upper bound is below 0
  - **no meaningful difference** when the interval lies wholly inside ±margin
  - **can't tell** otherwise

  The formulas are in the research note, §2.
- **Benchmark Run record.** One JSON file per Benchmark Run, in a git-ignored folder beside the Run records. It holds:
  - the Benchmark and its commit, the two Workflow Versions and the models they resolved to
  - K, the margin, the guardrails, the budget and the concurrency
  - the planned order
  - per Trial: Case, side, Run id, grade, status, error kind, diff, Grader output and measurement totals
  - the verdict
  - the validity notes
- **Server.** New routes for listing, reading and saving Benchmarks and Cases, listing Workflow Versions, checking a planned Benchmark Run, and starting, stopping and reading a Benchmark Run. Progress is streamed the way Run events are. All routes are local-only, like the rest of the server (ADR 0013).
- **Benchmark mode UI.** The mode type gains a third value, and the mode toggle gains a third button. Benchmark mode has a dock with three bands, plus a main area:
  - **Benchmarks**: the list, and each Benchmark's Cases, with forms for Run Inputs and Grader
  - **Benchmark Runs**: history with verdict chips
  - **New Benchmark Run**: Benchmark, baseline and candidate pickers using the version list; K, margin, guardrails, concurrency and budget; then the number of Trials, the cost estimate, the smallest detectable effect, and the Grader check results
  - **main area**: the open Benchmark Run's report and live progress

  The Run view gains "Make a Benchmark Case from this Run".
- **Not changed:** the Performance band in Run mode (apart from the version identity fix), Builder mode, and the Guide's know-how.

## Testing Decisions

A good test drives Telemachus from the outside and checks what a user could observe: records, grades, verdicts, files in the Workspace, and what a Step could read. It never checks internal calls. The three seams:

1. **The engine API, the main seam.** Tests open the engine on a fixture Workspace with a scripted model, as the run-isolation, performance, draft-detection and subscription-limit tests do. Benchmark tests do the same through the new engine calls. They cover:
   - **Versions:** identity and listing
   - **Storage:** Benchmark storage and refusal when uncommitted
   - **Compatibility:** the checks across different Workflows
   - **The Grader check:** failing on the untouched commit, passing on the reference
   - **Sealing:** a scripted Step tries `git log --all`, `git show`, and reading `.telemachus/benchmarks`, and finds nothing
   - **Unattended Trials:** auto-approved Guards and unanswered questions
   - **Order:** interleaving under a seeded random source
   - **Pauses:** a limit pause and its resume under a fake clock
   - **Failures:** exhausted and infrastructure failures
   - **Stopping:** budget and Stop
   - **Cleanup:** deleting or keeping Trial repositories
   - **Lists:** Trials left out of Run lists and Performance
2. **The verdict module.** Direct table tests:
   - the research note's worked example (12 Cases, K = 5, interval about [+4, +26] points, verdict "better", and "better, but not by the margin" at a 5-point margin)
   - one case for each verdict
   - pass^k and pass@k against hand-computed values
   - scores between 0 and 1
   - a single Case
   - all-equal differences, where the standard error is 0
3. **Server routes and the interface.** Server routes are tested through the app's request helper, as the other API tests do. The UI gets a unit test of the report view-model (verdict wording, strips, validity notes). One end-to-end smoke test switches to Benchmark mode, starts a one-Case Benchmark Run with a scripted model, and sees a verdict.

Fixture Graders are small shell commands, so tests need no real test runner.

## Out of Scope

- A judge Grader (a Model Profile scoring against a rubric) and its calibration against human labels.
- Mirroring grades to Langfuse as scores.
- Comparing three or more Workflow Versions in one Benchmark Run.
- Sealing ordinary Runs from other Runs' branches. It's a known gap with its own decision.
- A "Benchmark this Workflow" entry in Builder mode, and anything the Guide says about benchmarks.
- Benchmarking an uncommitted Workflow, Benchmark, skill or Model Profile.
- Changes to the Performance band beyond the version identity fix.
- Sequential "stop when it looks significant" testing. K and the Cases are fixed in advance.
- Setting temperature or seeds. Telemachus leaves each Provider's defaults, and replication is the control.

## Further Notes

- **Besides code:**
  - **README:** a short Benchmark mode section covering what it is, where Benchmarks are kept (`.telemachus/benchmarks/`, committed), and where results and Trial repositories go (local, git-ignored).
  - **Workspace preparation:** mention whatever a Workspace needs before a Benchmark Run.
  - **guide-know-how.md:** stays unchanged, because Builder mode doesn't change.
- **Statistics:** the research note §2 has the formulas, the power table and the worked example. The verdict module follows it.
- **Cost:** a small suite (10–30 Cases) can detect effects of about 15–20 points, not 5. Benchmark mode shows this before the start, so nobody pays for a run that can't answer the question.
- **Known gap:** Runs can read other Runs' branches.
