# Portable, judged and confined Benchmarks

Decided in a design session on 2026-12-14, building on Workflow Benchmarks (PR #43). Evidence: the [benchmarking research note](../../docs/research/workflow-benchmarking.md) and the [LLM judge panels note](../../docs/research/llm-judge-panels.md). The lasting parts are [ADR 0017](../../docs/adr/0017-trial-confinement-by-the-operating-system.md) (Trial Confinement). Terms: **Starting Files**, **Judge Grader**, **Judge Panel**, **Calibration Label**, **Trial Confinement**, **Verdict** and **Margin** in GLOSSARY.md.

## Problem Statement

A Designer wants to know which of two Workflows is better, on any kind of work and in any project, and to trust the answer. Benchmark mode, as PR #43 built it, falls short in three ways:

- **A Benchmark only works in its own repository.** Every Benchmark Case starts from a commit of the Workspace, so a Benchmark can't be copied into another project, shared with another team, or used for work that has nothing to do with one repository's code.
- **Only work that a script can check can be graded.** Command and Output Field Graders cover tests and known answers. Release notes, reviews, plans and other text have no Grader, so most non-code Workflows can't be benchmarked at all.
- **The environment isn't controlled.** A Trial's shell can leave its Trial repository and read the hidden files, other Trials' work and Run records; it inherits network access and the Designer's environment, secrets included. A verdict from such a Trial can be quietly wrong.

And the verdict answers a slightly different question from the one the Designer asks. It compares mean grades; the Designer's first question is which Workflow wins more often on the same problem.

## Solution

- **Starting Files.** A Benchmark Case can carry the files it starts from inside its Benchmark, instead of naming a Workspace commit. A Benchmark made only of such Cases is portable: copy its folder into any Workspace's `.telemachus/benchmarks/` and it runs there unchanged.
- **Judge Grader.** A Grader that has a model, through a Model Profile named in the Benchmark, grade what one Trial left behind against the Designer's rubric. By default one judge; optionally a **Judge Panel** of 3–5 judges from different providers, combined by vote. Every judge's reasoning is kept.
- **Calibration Labels.** The Designer grades some Trials' results by hand. The labels, with a copy of what they grade, are committed in the Benchmark. Telemachus measures each judge's agreement with them (Cohen's κ) and shows how far to trust the judge.
- **Trial Confinement.** The operating system holds every tool a Trial runs, its MCP servers and its Grader to the Trial repository and hidden files, the network hosts and environment variables its Benchmark names, and a time limit.
- **A win-based verdict.** The headline of every Benchmark Run is how often the candidate's Trials beat the baseline's on the same Case, with a 95% interval, and the Verdict and Margin are stated in those terms. The mean-grade comparison stays as a secondary figure.

## User Stories

### Portable Benchmarks

1. As a Designer, I want a Benchmark Case to start from Starting Files kept in its Benchmark, so that the Case doesn't depend on any one repository's history.
2. As a Designer, I want to copy a Benchmark folder into another Workspace and run it there unchanged, so that teams and projects can share Benchmarks.
3. As a Designer, I want copying the folder to be the whole mechanism, with no import, export or registry, so that Benchmarks travel the way any other file does.
4. As a Designer, I want `AGENTS.md` and MCP configuration for a Case with Starting Files to come only from those Starting Files, so that the Case is self-contained and both sides get the same repository.
5. As a Designer, I want the Workflow Version's Workflow file, skills and Model Profiles laid over the Starting Files as they are over a commit, so that only the Workflow differs between the sides.
6. As a Designer, I want a Case with Starting Files to take a reference as a patch kept in the Benchmark, so that its reference travels with it.
7. As a Designer, I want hidden files to work the same for both kinds of Case, so that grading doesn't depend on where a Case starts.
8. As a Designer, I want Cases that start from a commit to keep working as they do, so that existing Benchmarks need no change.
9. As a Designer, I want "Make a Benchmark Case from this Run, with Starting Files", copying the Run's base commit's files into the Benchmark, so that a real problem becomes a portable Case.
10. As a Designer, I want a warning with the size before Starting Files are copied from a Run, so that I don't commit a whole large tree by accident.
11. As a Designer, I want to add, edit and remove Starting Files of a Case in Benchmark mode, so that I can build a portable Case by hand.
12. As a Designer, I want the Grader check (fails on the untouched start, passes on the reference) to work on Starting Files as on a commit, so that a broken portable Case is caught before I spend anything.

### Judge Graders

13. As a Designer, I want a Judge Grader that grades what a Trial left behind against a rubric I write, so that I can benchmark Workflows whose results no script can check.
14. As a Designer, I want the judge to see only the Trial's diff, the files it changed and its final Output, plus my rubric, and never the transcript, so that a Workflow can't talk its way to a pass.
15. As a Designer, I want a judge to grade each Trial on its own, pass/fail or a score, never beside another Trial, so that the grade resists wordy or assertive text and can be reused in later comparisons.
16. As a Designer, I want the judge's Model Profile named in the Benchmark and committed with it, so that both sides and every later Benchmark Run are judged alike.
17. As a Designer, I want each judge's reasoning kept with every grade and shown beside it in the report, so that I can find a judge that is grading the wrong thing.
18. As a Designer, I want to use a Judge Panel of 3–5 judges from different providers, combined by majority for pass/fail and by mean for scores, so that I can spread the risk of one judge's quirks.
19. As a Designer, I want each panel member's vote kept, so that I can see where the judges disagree.
20. As a Designer, I want Trials on which a panel splits listed for my review, so that I can label the hard ones.
21. As a Designer, I want the Benchmark Run refused when a judge is from a provider that only one side uses, so that a judge's leaning toward its own provider can't decide the verdict.
22. As a Designer, I want a judge from a provider both sides use, or neither uses, allowed, so that I can compare Workflows on the same models with the judge I trust.
23. As a Designer, I want judge calls counted in the Benchmark Run's cost, apart from the Trials' own, so that I see what grading costs.
24. As a Designer, I want a judge call that fails for an infrastructure reason retried, and then reported separately with no grade, so that a provider outage isn't scored against a Workflow.

### Calibration

25. As a Designer, I want to label a finished Trial's result pass or fail (or with a score) from the report, so that I can measure the judge against my own judgement.
26. As a Designer, I want each Calibration Label committed in the Benchmark with a copy of the result it labels, so that the calibration travels with the Benchmark and my team shares it.
27. As a Designer, I want to see each judge's (and the panel's) agreement with my labels as Cohen's κ, with how many labels it rests on, so that I know how far to trust it.
28. As a Designer, I want a Benchmark Run with a Judge Grader refused while it has fewer than 30 labels or a clearly bad κ, so that I don't spend on a judge I have no reason to trust.
29. As a Designer, I want the judge trusted fully only from 100 labels with κ of at least 0.6, and every report before that to say "judge not yet fully calibrated (n labels, κ = …)", so that I can start early but read the verdict accordingly.
30. As a Designer, I want to raise those thresholds for a Benchmark but not lower them, so that a team can be stricter than the defaults.
31. As a Designer, I want a reminder to label plenty of fails, so that a lenient judge is caught.
32. As a Designer, I want labels from Trials of any Benchmark Run of that Benchmark to count, so that calibration grows as I use it.

### Trial Confinement

33. As a Designer, I want a Trial's shell, file tools, MCP servers and Grader able to read and write only its own Trial repository (and the Grader its hidden files), so that no Trial can read a hidden test, another Trial's work or a Run record.
34. As a Designer, I want a Trial to have no network by default, with my Benchmark listing the hosts it may reach, so that a Trial can't fetch the answer, and I can see in the Benchmark what it may reach.
35. As a Designer, I want a Trial's shell and Grader to see only `PATH`, `HOME` inside the Trial, `LANG` and the environment variables my Benchmark names, so that my API keys and tokens don't leak into Trials.
36. As a Designer, I want a wall-clock limit per Trial, set in the Benchmark and defaulting to 60 minutes, with a Trial over it counted as the Workflow's failure, so that a Workflow that never finishes is scored as worse.
37. As a Designer, I want Graders confined the same way as Trials, so that a Benchmark someone else wrote can't harm my machine.
38. As a Designer, I want Trial Confinement to use the operating system's own sandbox (on macOS and Linux) with nothing else to install on macOS, so that it works for a local tool.
39. As a Designer, I want a Benchmark Run refused where Trial Confinement isn't available (Windows, or Linux without `bubblewrap`), with what to install named, so that I never get an unconfined verdict by accident.
40. As a Designer, I want an explicit "run unconfined" option, so that I can still benchmark where confinement isn't available.
41. As a Designer, I want an unconfined Benchmark Run marked as such in its history and its report, so that nobody reads its verdict as confined.
42. As a Designer, I want my model's own calls (including a Subscription Provider's process) left outside the confinement, so that my Claude or Copilot login keeps working.

### The verdict

43. As a Designer, I want the headline of every Benchmark Run to be how often the candidate beats the baseline on the same Case, with a 95% interval, so that the first thing I see answers "which Workflow is better".
44. As a Designer, I want every Grader kind to feed that headline (within a Case, baseline Trial *i* against candidate Trial *i*: the higher grade wins, equal grades tie), so that one verdict covers Benchmarks that mix Graders.
45. As a Designer, I want the Margin stated as how many more pairs out of 100 the candidate must win than lose, defaulting to 10, so that "better" means better by an amount I chose in advance.
46. As a Designer, I want the five Verdicts (better, better but not by the margin, worse, no meaningful difference, can't tell) kept, applied to the win score, so that I read results the same way as before.
47. As a Designer, I want the mean-grade difference kept as a secondary figure where grades exist, so that I still see the size of the change.
48. As a Designer, I want the verdict checked with an exact sign-flip permutation test, and no bootstrap, so that a small Benchmark doesn't get an overconfident answer.
49. As a Designer, I want the smallest detectable effect and the "Cases needed" estimate in win-score terms, so that the pre-start estimate matches the headline.
50. As a Designer, I want Benchmark Runs recorded before this change to keep their mean-grade verdict, so that my history still reads correctly.

## Implementation Decisions

- **Benchmark Case start.** A Case declares either a `commit` or Starting Files, never both. Starting Files live in the Case's folder in the Benchmark, beside its hidden files and apart from them. The Trial repository module builds its single parentless commit from the Starting Files' tree exactly as from a commit's tree, with the same overlay and removals; `AGENTS.md` and MCP configuration come from the Starting Files.
- **Reference.** A Case with Starting Files takes a reference as a patch only. A Case with a commit keeps both forms.
- **Benchmark settings.** The Benchmark file gains: the allowed network hosts, the allowed environment variable names, the Trial time limit (default 60 minutes), the judge Model Profiles and calibration thresholds when a Case uses a Judge Grader. All committed.
- **Judge Grader.** A third Grader kind beside command and output-field: a rubric and either one judge or a panel (a list of 3–5 Model Profile names), and pass/fail or a score from 0 to 1. Telemachus gives the judge the Trial's diff, the changed files (bounded in size, with truncation stated), the Output of the Step the Trial ended on, and the rubric. It asks for a reasoned grade in a fixed structured form, parsed like an Output. A panel's grade is the majority for pass/fail (ties count as fail) and the mean for scores. Every member's grade and reasoning are kept in the Benchmark Run record.
- **Judge provider rule.** Before the start: every judge's provider must be used by both sides or by neither; otherwise the start is refused, naming the judge and the side. A panel needs members from at least 3 different providers.
- **The Grader check for a Judge Grader** is not run (there is no Trial on an untouched start to judge), as for Output Field Graders; calibration takes its place.
- **Calibration Labels.** Kept in the Benchmark, one file per label: the Case, the label (pass/fail or score), and a copy of what the judge would see. Agreement is Cohen's κ (for scores, after rounding to pass/fail at 0.5), per judge and for the panel, with the count. Defaults: refuse below 30 labels or κ below 0.4; fully trusted from 100 labels and κ ≥ 0.6. A Benchmark may raise the thresholds, never lower them. The Benchmark Run record stores the calibration state it ran under, and the validity notes carry it.
- **Trial Confinement (ADR 0017).** One module that, given a Trial, wraps a process launch: macOS's built-in sandbox profile, Linux `bubblewrap`. It allows reading and writing the Trial repository (and, for a Grader, its hidden-files copy), reading the system's executables and libraries, network only to the listed hosts, and an environment of `PATH`, `HOME` inside the Trial, `LANG` and the listed variables. Every shell command, stdio MCP server and Grader command of a Trial launches through it. File tools already stay inside the Trial repository. The model's own process is not wrapped. A probe at Benchmark Run start decides whether confinement is available; if not, the start is refused unless "run unconfined" is set, which the record and report mark. The time limit cancels the Trial's Run and grades it as the Workflow's failure.
- **Verdict.** The verdict module gains the win score: for each Case, pair baseline Trial *i* with candidate Trial *i* in planned order, score +1, 0 or −1, and average; then the existing paired t-interval across Cases on those averages, with an exact sign-flip permutation test as the check. Unpaired Trials (after Stop or an ungraded Trial) are left out. The Margin is on the same scale (default 0.10). The mean-grade comparison stays as a secondary figure. Records written before this change keep their stored verdict and are shown with it.
- **Server and UI.** Routes for Starting Files, Calibration Labels and the calibration state; the check route reports confinement availability and the judge rules. Benchmark mode: the Case form gains the start kind, Starting Files and the Judge Grader (rubric, judges, pass/fail or score); the Benchmark gains its settings; the report gains the win headline, each Trial's judge reasoning and votes, "label this result", the calibration panel, and the unconfined mark.

## Testing Decisions

The same seams as Workflow Benchmarks: drive Telemachus from outside and check what a user could observe.

1. **The engine API.** Fixture Workspaces with a scripted model, as the Benchmark tests do now. They cover a Case with Starting Files (overlay, `AGENTS.md` from the Starting Files, patch reference, Grader check), a Benchmark folder copied into a second fixture Workspace and run there, the Judge Grader with a scripted judge (single and panel, votes, reasoning kept, provider rule, judge infrastructure failure), Calibration Labels and κ thresholds, and the win-score verdict end to end.
2. **Trial Confinement.** Engine tests where a scripted Step's shell tries to read outside its Trial repository, reach a host not listed, and print an unlisted environment variable, and fails each time; and a Grader that tries the same. They run only where the platform's sandbox is available and are skipped otherwise, saying so; CI runs them on macOS and Linux. The refusal and "run unconfined" are tested by faking an unavailable sandbox at the engine's options.
3. **The verdict module.** Table tests for the win score: hand-computed pairs, ties, unequal Trial counts, a single Case, zero spread, each Verdict, the permutation test against a hand enumeration, and κ against hand-computed values.
4. **Server routes and the interface.** Routes through the app's request helper; the report view-model's win headline, judge reasoning and calibration notes as unit tests; one end-to-end test that labels a result and sees the calibration count change.

## Out of Scope

- Asking a judge "which of these two is better". Judges grade each Trial on its own.
- A shared Benchmark registry, import or export.
- Confining ordinary Runs. Trial Confinement applies to Trials and their Graders only.
- Confinement on Windows (only "run unconfined" there).
- Prediction-powered inference (combining human labels with judge labels in the verdict itself).
- Shipping ready-made Benchmarks with Telemachus.
- Comparing three or more Workflow Versions.

## Further Notes

- **README:** what Starting Files make possible, the Judge Grader and calibration, Trial Confinement and what to install on Linux, and that judged and confined Benchmark Runs are not yet tried against real Providers until they are.
- **guide-know-how.md:** unchanged, as Builder mode doesn't change.
- **Evidence quality:** the case against panels and pairwise judging rests partly on 2026 single-author preprints; the defaults (single judge, 30/100 labels, κ 0.6, margin 10) are recommendations, recorded as such in the research note.
