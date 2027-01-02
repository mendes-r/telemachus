# Benchmarks

A Workflow has one Benchmark, found by the Workflow's file name: it has no name and no Run Inputs of its own, since its Cases give the Workflow's. Benchmarks are kept on their own branch. Renaming a Workflow (changing its `name`) keeps its file name and so its Benchmark. Deleting a Workflow that has a Benchmark asks whether to keep the Benchmark on the branch (a Workflow made later with the same file name takes it up again) or delete it too; `DELETE /api/workflows/<id>` is refused with `workflow-has-benchmark` until `?benchmark=keep` or `?benchmark=delete` says which.

## Where Benchmarks are kept

They are kept on the branch `telemachus/benchmarks` of the Workspace's repository, not in its working copy ([ADR 0019](adr/0019-benchmark-cases-are-frozen-reference-runs.md)). The branch has a root commit of its own and no history in common with your code, and holds a folder for each Workflow:

```
parser/                 the Benchmark of the Workflow `parser`
  settings.yaml         judges and Trial Confinement
  cases/quoting.yaml    one Benchmark Case
  cases/quoting/...     its hidden files
  labels/...            its Calibration Labels, for a Judge Grader
  runs/<id>.json        the summary of each Measurement
  comparisons/<id>.json each Comparison
```

Saving settings, a Case or a Measurement's summary is one commit on that branch. Telemachus makes it with git's plumbing alone, in the Workspace's own object store, so your working copy, index, HEAD and other branches are never touched, and there is nothing of it for you to commit. It is shared only when you click Share ([Sharing Benchmarks](sharing-benchmarks.md)). Read it with git like any other: `git log telemachus/benchmarks`, `git show telemachus/benchmarks:parser/settings.yaml`. The full record of a Measurement stays on this machine, git-ignored, in `.telemachus/measurements/`; a Trial's own Run record and Trial repository are deleted once it is graded, unless you ask to keep Trial detail (below).

`settings.yaml` holds what [Trial Confinement](#trial-confinement) lets a Trial reach, how long it may run, and the judges:

```yaml
allowedHosts: [registry.npmjs.org] # none by default
allowedEnv: [NPM_TOKEN] # none by default
timeLimitMinutes: 60 # the default
```

Change them in Benchmark mode, in the **Settings** band.

A Benchmark Case, as freezing a Reference Run writes it, has the commit the Run started from, its Run Inputs, which are the Workflow's own, and its Grader (with the `referenceRun` described [below](#making-them-in-telemachus)):

```yaml
commit: 4f2a91c0d7e6b5a4938271605f4e3d2c1b0a9f8e # a commit id, not a branch or HEAD
inputs:
  issue: Quoted fields lose their commas.
grader:
  type: command
  setup: npm ci # optional, a command run before `run`
  run: npx vitest run hidden
  timeoutSeconds: 600 # the default, for the setup command and run together
```

Instead of a command, a Grader can check a field of the Output. It reads the field from the Step the Trial ended on, and grades 1 or 0:

```yaml
grader:
  type: output-field
  field: verdict
  equals: approve # or, for a text field: pattern: "^Approved"
```

Give `equals` or `pattern`, one of the two. A choice, yes/no (`yes` or `no`) or number field matches by exact value, and a text field by exact value or by a JavaScript regular expression found anywhere in it (anchor it with `^` and `$` to match the whole text). A list can't be compared. A field the Output left out is a grade of 0.

A third kind, the Judge Grader, has a model grade the result against what you wrote a good result is (the `rubric` key), for work no script can check:

```yaml
grader:
  type: judge
  rubric: The release notes name every user-visible change in the diff, and invent none.
  scale: pass-fail # the default, or: score, from 0 to 1
```

The judge is named once, in `settings.yaml`, and grades every such Case of the Benchmark, so that every Measurement is judged alike. It is a list of [Model Profile](adr/0014-model-profiles.md) names: one, or three to five for a [Judge Panel](#judge-panels).

```yaml
judges: [Grading]
```

See [Judge Graders](#judge-graders).

A Step of a Trial that asks an Operator Question is answered by the **Simulated Operator**, a Model Profile named in `settings.yaml` (or in the Benchmark's Settings, **Simulated Operator**). It is told the Run Inputs of the Case and the question, and answers as the person who started the Run would, in plain text. The answer reaches the Step as an ordinary answer, and the Run's record shows it as one. A Measurement is refused when a Step of the Workflow may ask and no Simulated Operator is named. If the Simulated Operator fails, the Trial fails as an infrastructure failure (it is run again once, like any such failure), not as the Workflow's. What it spends counts against the budget. Guards of a Trial are approved automatically, and the Step never sees it.

```yaml
simulatedOperator: Stand-in # a Model Profile name
```

A command Grader's Case may also give a `reference`, a known solution: `{ commit: <id> }`, or `{ patch: <text> }` to apply to what the Case starts from.

## Making them in Telemachus

A Benchmark Case is made only by freezing a **Reference Run** ([ADR 0019](adr/0019-benchmark-cases-are-frozen-reference-runs.md)), never by hand. In Run mode, the start sheet has a **Reference Run** switch (a Workflow with no Run Inputs has **Start as Reference Run** beside its start button). It asks for the criteria, before the Run starts and so before you see its result: the kind of Grader and its fields. The Run then goes on exactly like any other (the same Run panel, Operator Questions and Guards, and nothing the Run's model receives mentions it), and a Draft Run can be one too.

When it succeeds or fails, it is graded against its own worktree with its Grader, outside any Trial: a command is run in the worktree, an Output Field is read from the Run's Output, a Judge Grader's judges (the Benchmark's, named in the **Settings** band) are shown what the Run changed. Ordinary Runs are never graded. The Run view then offers **Freeze or discard…**: the grade and the Grader's reasoning, the criteria (which can be changed and **Grade again with these criteria**), and your own grade, a Calibration Label. **Freeze** writes the Case to the Benchmark of the Run's Workflow, as one commit on the branch, and keeps the commit the Run started from and the last commit of its branch under `refs/telemachus/cases/<id>/start` and `/result`, so a rebase or a garbage collection can't lose them (these refs are local and never pushed). **Discard** writes nothing. While it is being graded, or graded again, it can't be frozen, discarded or deleted, so that a Case never misses its grade. Reference Runs that have ended and are neither frozen nor discarded are listed under **Reference Runs waiting**, in the Runs band. A failed Reference Run can be frozen: the problems a Workflow fails on are the ones to measure it on.

The Case file keeps, beside the commit, Run Inputs and Grader, what the Reference Run did, as a reference to read and never as the baseline of a Comparison:

```yaml
referenceRun:
  grade: 1 # what its Grader gave
  reasoning: ... # what the Grader printed or said
  label: pass # your grade, if you gave one
  measurements: { turns: 4, latencyMs: 31200, visits: 1, costUsd: 0.21 } # latencyMs is its duration
  questions: # the Operator Questions it asked, and what you answered
    - { question: Which number?, answer: Forty-two }
```

A Case's hash, used to pair Trials in a Comparison, covers its start commit, Run Inputs and Grader, and nothing of `referenceRun`. The Simulated Operator of a Trial of the Case is briefed with those questions and answers, in text only: images in an answer are not kept, and a question answered with images alone is left out.

In Benchmark mode, the **Benchmark Cases** band lists the open Workflow's Benchmark Cases, a table once the band is wide enough: each with its commit, its Grader, its Reference Run's grade and whether it is ready or what it still needs. Clicking a Case opens it in the same band, in place of the list (**All Benchmark Cases** goes back), to follow that one Benchmark Case across versions: what its Reference Run did (a reference only: no Verdict or Comparison ever uses it), then every Measurement's Trials on it, newest first, each with the version it measured, how its Trials scored, and a note when a Comparison leaves it out of this Case (its criteria changed since: `GET /api/benchmarks/<workflow>/cases/<case>`) or when the Case was excluded from that Measurement (see Compatibility). Below are its criteria, which can be changed (**Save criteria**: Measurements made before are then left out of Comparisons on that Case, as their Grader hash differs). The **Settings** band changes its judge or Judge Panel (**Add a judge**), which writes `judges` in `settings.yaml` for every Judge Grader Case at once, its Simulated Operator and its Trial Confinement. **Delete Benchmark Case**, at the foot of an open Case, removes it from the branch, and so from later Measurements. **Delete Benchmark**, at the foot of the **Benchmark Cases** band, removes its folder from the branch, with its Cases, Calibration Labels and Measurement summaries, after asking; the full records of its Measurements stay on this machine, and it is refused while one is running.

## A Measurement

A Measurement measures one Setup: a Workflow as its files are in the working copy when the run starts, committed or not, or as a chosen commit has them. It runs it K times on every Case (the Trials), in random order, and gives no verdict. A [Comparison](#the-verdict) of two Measurements of the same Workflow's Benchmark gives that, later and as often as you like, with a Margin and Guardrails chosen then. These are fixed once the Measurement starts:

| Setting        | Default | Range                           |
| -------------- | ------- | ------------------------------- |
| K              | 5       | 1 or more                       |
| Trials at once | 2       | 1 to 8                          |
| Budget         | none    | above 0 USD                     |
| Run unconfined | no      | see [below](#trial-confinement) |

With a Judge Grader, a judge or Judge Panel that is not [calibrated](#calibration) well enough marks the Measurement **unverified judge**.

**Setup.** A Setup is a Workflow file, the whole folder of each skill its Steps declare and the Model Profiles they name, committed or not ([ADR 0018](adr/0018-benchmark-runs-measure-a-setup-by-content-hash.md)). It is identified by a hash of their content (the Provider and model of the Model Profiles named, not the rest of that file), and it is kept so it can be opened later (`GET /api/measurements/<id>/setup/setup`). The Measure sheet's **Setup from** chooses where it is read: the working copy, or a commit, read with git's plumbing and never checked out, so the working copy, index and `HEAD` are untouched. Two readings of identical content have the same hash. A Setup from a commit (`commit` in `POST /api/measurements` and in a `setup` side of the check) is stored as that commit's id, and its Trials are given that commit's Workflow file, declared skills and Model Profiles; the report and the Measurements band name the commit. A Setup from the working copy is written into git as a tree under `refs/telemachus/setups/<hash>`, so skills unchanged between Measurements are stored once (these refs are local and are never pushed). Edits made while it runs do not reach its Trials, which are given what was read at the start. A Setup that is exactly a commit's is marked with that Workflow Version; one that is not is a draft, and _Check Graders_ lists what is uncommitted. The record also keeps a hash of each Benchmark Case and of its Grader (with its hidden files), to tell later whether either changed.

**Compatibility.** Nothing is run unless the Workflow can be given the Benchmark's problems and graded on them. It, as its Setup has it, must be runnable. A Case whose Run Inputs it can't be given (it requires one the Case does not give, or the Case gives one it does not declare, or of another type) is not a mismatch: the Case is listed as excluded, with why, on the Measurement (`excluded`), on the Measure sheet and in the Case's panel, and the other Cases are measured. Changing a Workflow's inputs therefore loses no Case. Only when no Case fits is the start refused. For an `output-field` Grader, every Step the Workflow can end on (one with no Transition leaving it) must declare the field, with a type and options that can give the expected value. Every mismatch is listed.

**Grader check.** Before any Trial, each Grader is run on the untouched start of the Case (its commit) and must fail (a grade below 1), and on the reference, if there is one, and must pass (a grade of 1). A setup command that fails, a timeout, or a command the shell can't run (exit code 126 or 127, with no printed score) is not a fail: the Grader never judged the start. A Case that fails this blocks the start. A Case without a reference only warns. The check spends no tokens, but it does run your Grader commands, [confined](#trial-confinement) as they are in a Trial (unconfined only with **Run unconfined**; where Trials can't be confined and that is not ticked, _Check Graders_ runs none and says so). The Measure sheet runs it as soon as a Benchmark is chosen, and it can be run on its own (_Check Graders_), which also lists, for the Workflows picked, everything under _Compatibility_ above that would refuse the start, and what of each Setup is not committed.

An `output-field` Grader is not tried: neither the untouched start nor a reference has an Output to read, so it fails on the one by its nature and could never pass on the other. A Judge Grader is not tried either: there is no Trial on an untouched start to judge. A reference on such a Case is not used, and the Case is not reported as lacking one.

**Judges.** A start is refused when the judge can't be asked here (no key or login), or its Model Profile has uncommitted changes. The judge is the Model Profile as committed.

## Stopping, budget and limits

**Stop** and an exceeded budget do the same: no more Trials start, running ones finish (with their infrastructure retry, if they need one), and what the Measurement reports covers the completed Trials. Trials that were left out are _not run_, and the report says why.

**Budget.** It is compared, after each Run of a Trial ends, with everything the Trials have spent, retried and interrupted Runs included: money, plus the API-equivalent estimate a `claude-code` Step reports. Running Trials still finish, so the total can end above the budget. What the judges spend counts against it too. It is refused at the start when what a Step or a judge spends can't be counted in USD: a `copilot` Step (AI credits), or an API Provider's Step whose model has no price. The `telemachus` command gives no prices, so today only Workflows that run wholly on `claude-code` take a budget; a program that opens the engine can pass `pricing`.

**Subscription limits.** When a Trial hits one, the whole Measurement pauses: no Trial starts until the reset time. Then the interrupted Trial is run again, as an infrastructure retry that never counts against it. When the Provider gives no reset time (Copilot never does), Telemachus tries again after 15 minutes, then 30, then every hour, until a Trial gets through or you press **Stop**. A pause lasts only as long as Telemachus runs: close it, and the Measurement is failed when it is next opened.

## Grading

When a Trial succeeds, a command Grader has the Case's hidden files copied into its Trial repository (`cases/quoting/hidden/x.test.ts` becomes `hidden/x.test.ts`), and its `setup` command and `run` are run there with a POSIX shell. Exit code 0 is a grade of 1 and any other a grade of 0. A last line of standard output of the form `{"score": 0.5}`, from 0 to 1, overrides the exit code. A failed setup or a timeout is a grade of 0.

A Trial that does not succeed:

- A Step that ran out of attempts, or a Run that failed by the Workflow's doing (all its Turns used, the context window outgrown, a loop that never ended), is a grade of 0.
- Any other failure, such as an error from the Provider or an MCP server that would not start, is taken to be the infrastructure's. The Trial is run once more, and if that fails too it gets no grade.
- A Trial stopped by a subscription limit is run again (above).
- A Trial that runs over the Benchmark's `timeLimitMinutes` is cancelled and graded 0. The limit is for one Run of the Trial, not for the time spent paused.
- A Trial that is cancelled gets no grade.
- A Trial whose judge could not be asked gets no grade (see [Judge Graders](#judge-graders)), as does a judged Trial whose changes can't be read (below).

The grade follows the Run alone. The diff is taken with a git directory that Telemachus keeps for itself, out of the Trial's reach, so a Trial that damaged or removed its `.git` still has one. When it can't be taken (a file git can't read, say), the Trial is graded as above, without its diff, except by a Judge Grader: a judge shown the final Output alone would grade what the Trial claims, so it is not asked, and the Trial gets no grade, with the reason shown.

## Judge Graders

When a Trial succeeds, each judge is asked once about that Trial alone. It is never asked which of two Trials is better: a grade given alone is harder to sway with wordy or assertive text, and can be used again in a later comparison. It is shown:

- what a good result is (the `rubric` key);
- the Trial's diff, up to 60,000 characters;
- the files it changed, as they ended up, up to 20,000 characters each and 60,000 together (a binary or very large file is named, not shown, and a symbolic link is shown as its target, never followed);
- the Output of the Step the Trial ended on, up to 20,000 characters.

Whatever is cut or left out is stated to the judge. It never sees the transcript, the hidden files or another Trial. Those limits are fixed. It has no tools but the one it answers with: its reasoning, then `pass` or `fail`, or a score from 0 to 1. The result it reads was written by the Workflow being judged, so it is told to take none of it as an instruction; that lowers the risk of being talked into a pass, and does not remove it.

The record keeps what the judge was shown, its grade and its reasoning, and the report shows the reasoning beside each Trial. A judge call that fails (an error, no answer in the form asked for, or 10 minutes without one) is made once more. If that fails too, the Trial has no grade and the report says so; the Trial is not run again. At a subscription limit the Measurement pauses as it does for a Trial, then asks the judge again; if you press **Stop** meanwhile, that Trial gets no grade.

What judge calls spend is shown apart from the Trials' cost and is not in the guardrails' cost figures. It is not given for a model Telemachus has no price for. A failed call that ended in an error may have spent tokens that are not counted.

Judge Graders and Judge Panels are so far tried only with scripted models.

## Judge Panels

Instead of one judge, name three to five, from at least three different Providers:

```yaml
name: Release notes
judges: [Grading, Second opinion, Third opinion] # Model Profile names
```

A Benchmark is refused, with the reason, when it names two judges or more than five, fewer than three Providers, one Model Profile twice, or two Profiles for the same model of the same Provider (that would be one judge with two votes). Telemachus counts Providers, not model families: `anthropic` and `claude-code` are two Providers that both run Claude, and judges of one family tend to err together.

Each member grades a Trial on its own, as above, one after another, and the Trial's grade is:

- for pass/fail, the majority, and a tie (possible with four members) is a fail;
- for a score, the mean of the members' scores.

Every member's grade and reasoning are kept and shown beside the Trial. A member that could not be asked, after its retry, leaves the Trial with **no grade**, whatever the others said: a grade from the rest would be another panel's, and its calibration would not be this one's. What the others said is still kept.

The report lists the **Trials the panel split on**, ready to label: those that some members passed and others failed. For scores, that is members on either side of 0.5; scores that only differ are not a split.

A panel costs a judge call per member for every Trial. It is not reliably better than the best single judge, because models' mistakes are correlated ([research note](research/llm-judge-panels.md)), so compare each member's κ with the panel's.

## Calibration

A judge, or a panel, is trusted as far as it agrees with you. In the report, **Label this result**, under Every Trial, shows what the judge was shown of a Trial, and takes your own grade of it: pass or fail, or a score from 0 to 1 for a judge that scores. Each label is one file in the Benchmark, committed to its branch as you save it:

```yaml
case: notes
label: fail # or pass, or a score
judged: # what each judge made of the same result, written by Telemachus
  - { provider: anthropic, model: claude-haiku-4-5, grade: 1 }
shown: |
  # Rubric
  ...
```

The file is named after the Case and the copy, so Trials with the same result share one label, and labelling it again replaces your grade.

Agreement is **Cohen's κ** between your labels and the judge's grades, both read as pass or fail (a score is a pass from 0.5): 1 is full agreement and 0 no better than chance. Each judge's κ rests on the labels that carry a grade of its own Provider and model, from any Measurement of the Benchmark. It can't be measured while every label and grade is a pass, so label plenty of fails: only they show up a lenient judge.

For a Judge Panel, κ is given for each member and for the panel. The panel's compares your labels with the grade its **current** members come to (the majority, or the mean, read as pass or fail), over the labels that carry a grade from every one of them. The thresholds below apply to that κ and that count only: a member's own are shown, and refuse nothing.

| The judge or panel has                    | A Measurement                                                     |
| ----------------------------------------- | ----------------------------------------------------------------- |
| under 30 labels, or κ below 0.4 (or none) | runs marked unverified, or is refused if labels are required      |
| at least that                             | runs, and says _Judge not yet fully calibrated (n labels, κ = …)_ |
| at least 100 labels and κ 0.6             | runs                                                              |

A Benchmark can raise these in `settings.yaml`, never lower them:

```yaml
calibration: { minLabels: 40, minKappa: 0.5, trustedLabels: 150, trustedKappa: 0.7 }
```

A Measurement reads the labels as committed, and records the calibration it ran under. The report also shows the calibration as your working copy has it now.

A report of a panel says _Judge Panel not yet fully calibrated (n labels, κ = …)_.

**Getting the first labels.** A new judge has none. To label before comparing anything, tick **Only collect results to label** when you start (`collectLabels` in the engine). The Trials run and are judged however little the judge is calibrated, at the usual cost, and the Measurement gives no verdict. Label its results, and start again. Trials that give the same result count once, so 30 labels need 30 different results.

**Measuring without labels.** **Measure without requiring labels**, under **Judges**, is ticked to begin with, so a judge or panel that has not met the thresholds is measured with all the same. The Measurement is summarised and can be compared like any other, and is marked **unverified judge** in the Measurements list, its report, a Benchmark Case's history, the Compare sheet, and every Comparison and verdict it is a side of ([ADR 0026](adr/0026-a-measurement-can-use-an-unverified-judge-and-says-so.md)). A judge that meets the thresholds is not marked. The mark stays after you label results: measure again to lose it. Untick it (`allowUnverifiedJudge: false` in `POST /api/measurements`) to have such a Measurement refused before anything is spent. **Only collect results to label** overrides it. A verdict still needs at least two Benchmark Cases.

**What a label measures.** The judge's grade is kept in the label when you write it. **A newly added judge, or one changed to another Provider or model, has graded none of the labels you already have, and starts at 0.** Telemachus does not ask it about old results. A panel counts only the labels all its members have graded, so adding one member puts the whole panel back at 0, and turning a single judge into a panel does too: collect results to label again. Labelling a result that a new run gave the new judge adds its grade to the label. A label written for a Trial on which a member could not be asked does not count for the panel. Removing a member keeps the labels. Changing what a good result is does not drop the labels made under the old one: delete those files if they no longer say what you mean.

## The verdict

A Comparison of two Measurements ends in a verdict, which rests on how often the candidate beats the baseline on the same Case. The **Margin**, the smallest gain worth having, is the number of pairs out of 100 the candidate must win more than lose (10 by default; in the engine and the record it is a share, so 10 is `0.1`, from 0 to 100). It is chosen when you compare, and kept with the Comparison. Within a Case, the baseline's Trial _i_ is paired with the candidate's Trial _i_, and the pair is scored +1 when the candidate's grade is higher, -1 when it is lower and 0 when they are equal, whatever the Grader. A Trial whose partner has no grade is left out. The **win score** is the average of these per Case, then over the Cases: the share of pairs the candidate won less the share it lost. It has a 95% interval (Student's t across the Cases), and there is no bootstrap, which is overconfident at these sizes ([research note](research/llm-judge-panels.md#4-from-pairwise-preferences-to-a-verdict-with-a-confidence-interval)). The report shows the win score as a _net, in pairs out of 100_.

| Verdict                       | When the win score's interval                                   |
| ----------------------------- | --------------------------------------------------------------- |
| Better                        | is wholly above the Margin                                      |
| Better, but not by the margin | is above 0, not above the Margin                                |
| Worse                         | is wholly below 0                                               |
| No meaningful difference      | lies within the Margin either side of 0                         |
| Can't tell                    | does none of these, or there are fewer than 2 Cases with a pair |

**The check.** An exact sign-flip permutation test on the per-Case averages is reported beside the interval (for Cases of more than 10 pairs it rounds to 1/2520). It does not change the verdict. When it disagrees with the interval about whether the sides differ (p above 0.05 while the interval is clear of 0, or the reverse), the report says to treat the verdict with caution. Its p can't go below 2 in 2^N for N Cases, so it takes 6 Cases to confirm any difference.

The mean grade of each side and their paired difference are given too, over every graded Trial of the Cases graded on both sides.

When every grade is a pass or a fail, the report also gives **pass^k** (how often k Trials of a Case all pass) and **pass@k** (how often at least one does), averaged over the Cases. k is 3, or the fewest graded Trials a compared Case has on a side, if that is fewer.

A Case that every graded Trial of both sides fails is marked suspect: check the Case before blaming the Workflow.

A small Benchmark detects only large effects, and the form states the figure before you start (at K = 5, about 34 pairs in 100 with 10 Cases, and 20 with 30). It is worked out as 2.8 × √((0.05 + 0.5 / K) / Cases), which assumes that the true win score varies by 0.05 between Cases and one pair's score by 0.5, the most a pass/fail pair can. Scores that seldom tie can vary up to 1, and then less can be detected than it says. After a _Can't tell_, the report's estimate of the Cases needed goes by the spread measured.

## Guardrails

The report sets cost, Turns, duration and Visits per Run beside each other, each with the paired difference of the per-Case means and its 95% interval. Every graded Trial counts, the failed ones too; a Trial with no grade does not, and nor does a Run that a retry replaced, after an infrastructure failure or a subscription limit.

**Duration** is a Run's elapsed time: the time in which at least one of its Steps was working. Steps that worked at the same time, in Parallel Paths, count once, so it can be shorter than their times added up. Waits for the Operator (or the Simulated Operator), at a Guard or for an answer, are left out unless another Step was working meanwhile, and so is the time between Steps. A Step's own duration is the time it worked. A Run or Measurement recorded before elapsed time was kept uses the sum of its Steps' times, which is the same to within some milliseconds when nothing overlapped, so the two can be compared. Like the rest of what a Run measured, it leaves out a Step the Run was cancelled in, such as at the time limit.

Money charged, a subscription's estimate and Copilot AI credits are kept apart. Sides billed in different units are not set against each other. If a Step of any Trial called a model and no cost was counted, because Telemachus has no price for it, no cost is given at all. The command-line `telemachus` sets no prices, so the API Providers (`anthropic`, `openai`, `azure-openai`, `ollama`) have no cost figure.

When you compare, you may put a limit on each: the most, in percent, the candidate's mean may be above the baseline's (`guardrails` in the engine and record, as shares: `{ turns: 0.2 }`). A limit does not change the verdict's statistics. A better candidate that breaks one is reported as both, such as _Better, but over the Turns guardrail_.

## Before you start

The form states the number of Trials, the smallest effect they can likely detect, and a cost estimate: the mean cost of past Runs of each Workflow Version (those Performance counts: succeeded, not Draft Runs, not Trials) times its Trials. A Version with no past Run, or no known price, has no estimate. Graders' own costs are not included.

## What a Trial sees

Nothing a Trial's model is sent says it is measured: not its prompts, tool descriptions, tool results, error texts or paths, which use none of the words benchmark, trial, grader or judge, and never say that no Operator is available. A test keeps it so (`test/engine/benchmark-simulated-operator.test.ts`). A Step that may not ask is told "No Operator is available during this Step", as in any Run.

A Trial repository is a separate clone that holds the Workspace's history up to the Case commit and nothing after it: no later commit, no other branch, no other Run's branch, and no way to read an object of one by its id. It lies where a Run's worktree would, `.telemachus/worktrees/run-<id>`, on the branch `telemachus/run-<id>`. The tree is the Case commit's, with the Setup's Workflow file, declared skills and Model Profiles laid over it as uncommitted changes, and without the Run records. `AGENTS.md` and the MCP configuration are the Case's: its commit's. It has no dependencies installed beyond what is committed. Whatever the Workspace committed before the Case commit can be read, so a Case whose answer was committed earlier and reverted can be looked up. See [ADR 0020](adr/0020-trials-see-history-up-to-the-case-commit.md).

The Trial's own commits are not kept: after its diff is taken, the `.git` of a Trial repository is replaced by Telemachus's, so that a kept repository runs nothing the Trial configured. Its changes show as uncommitted. The diff leaves out the Setup laid over the commit. A repository the Trial made inside it loses its `.git` before the diff is taken and before the Grader runs: its files are in the diff like any other. A submodule of the Case commit is an empty folder.

## Trial Confinement

Every process a Trial starts runs in the operating system's sandbox ([ADR 0017](adr/0017-trial-confinement-by-the-operating-system.md)): `sandbox-exec` on macOS, `bubblewrap` on Linux. That is each shell command, each stdio MCP server and each command of its Grader, in the Grader check too. The sandbox holds the process, and everything it starts, to:

- **Files.** The Trial repository and a `HOME` and temporary folder of its own, to read and write; the system's executables and libraries, and the Node that runs Telemachus, to read. Not the rest of the Workspace, other Trials, Run records or your home folder. So a toolchain or MCP server installed under your home folder (rustup, pyenv, pipx) is not there. A Grader also has the Case's hidden files, copied into the repository, and a new empty `HOME`: nothing the Trial put in its own reaches it.
- **Network.** The hosts in `allowedHosts`, each a name or address, optionally `:port`. No sandbox can filter by host name, so Telemachus runs a filtering proxy and the sandbox reaches nothing else: **only programs that use `HTTP_PROXY`/`HTTPS_PROXY` reach a listed host** (curl, npm, pip and most others do; `ssh` and raw sockets don't; Node's own `fetch` only from Node 24). There is no DNS inside. With no host listed there is no network at all.
- **Environment.** `PATH`, `HOME`, `LANG`, `TMPDIR` and the variables in `allowedEnv`, taken from the environment Telemachus was started in (not the Workspace's `.env`). The proxy variables are added when a host is listed. An MCP server also gets the `env` of its configuration.

**After the Trial's Run**, a confined Trial repository is moved to a new path, which no sandbox of the Trial allows, before Telemachus reads it or the Grader runs, so that nothing the Trial left running can read the hidden files or change what is graded. A kept repository is moved once more after grading, out of reach of what the Grader left running. The path the repository had is left as a link to the new one, so that what names it (the scripts of a virtual environment, say) still works for the Grader. A tool that compares the path it recorded with where it now is, such as a CMake build folder, sees a moved project.

**MCP servers.** A `${NAME}` in the configuration of a Trial's server is filled in only for a variable in `allowedEnv` (here the `.env` counts too), or `PATH`, `HOME` or `LANG`. A remote (`http` or `sse`) server, which Telemachus asks itself, must be on a listed host, and no redirect is followed. A server that can't start under these rules leaves its Trials ungraded, as an infrastructure failure. One fetched with `npx` needs `registry.npmjs.org` listed, and is fetched again for every Trial.

**Parallel Paths.** As in any Run, each Parallel Path that could change files works on files of its own, on the branch `telemachus/run-<id>-path-<n>` in `.telemachus/worktrees/run-<id>-path-<n>`. In a Trial that is a clone of the Trial repository, not a linked worktree, and it has a confinement of its own: its commands and MCP servers reach neither the Trial repository nor another path's files. It starts with a copy of the `HOME` and temporary folder of the Trial, which is not brought back. Making the clones and merging them, conflicts and all, is done by git inside the sandbox, so that what the Trial configured there (hooks, filters, merge drivers) runs nowhere else, and counts toward the Trial's one time limit. The Grader sees the joined result. Parallel Paths that change files need git 2.38 or newer: with an older one the start is refused. Each clone takes disk space while its path runs: a copy of the git history and of ignored files such as `node_modules`, for every path of every Trial running at once. Where the file system can clone files (APFS, Btrfs, XFS) they share what neither has changed. See [ADR 0017](adr/0017-trial-confinement-by-the-operating-system.md).

The model's own process is never confined, so a Subscription Provider's login works, and the file tools were already held to the Trial repository.

**Before a start**, Telemachus runs the sandbox to see that it works. If it can't (Windows; Linux without `bubblewrap`), the start is refused. **Run unconfined** starts anyway: commands, MCP servers and Graders then see your whole machine and environment (commands and Graders less the variables that lead back to the Workspace), and the Measurement is marked unconfined in its record, history and report. The time limit still applies.

**What it does not do yet, or at all:**

- A git repository nested in the Trial repository is copied for each path and brought back as in any Run ([ADR 0025](adr/0025-a-parallel-path-works-in-its-own-worktree.md)), by a program inside the sandbox.
- The changes of Parallel Paths that never joined are not kept: of a Trial that failed or ran out of time before that, the diff shows only what was in its Trial repository.
- On macOS a process that detaches itself (a daemon a command or an MCP server leaves behind) is not ended with its Trial. It stays inside its sandbox, without the Trial repository once the Trial's Run has ended, and goes on using the machine until it ends by itself.
- While a Trial runs, the file tools work outside the sandbox. They refuse a path that leads out of the Trial repository, but a command or MCP server still running could swap a link between that check and the use of the file.
- On macOS a command can't listen on, or connect to, a port of this machine, so a test that starts a local server fails. On Linux the sandbox has a loopback of its own.
- A tool that searches parent folders for its configuration may report "operation not permitted" on macOS.
- A tunnel to a listed host is not looked into: whatever that host forwards or serves can be reached through it.
- CPU, memory and disk are not limited.
- The Linux sandbox is not yet tried on a real machine.

**Measuring one Setup, comparing later.** `POST /api/measurements` with a `workflowId` measures one Setup: K Trials on every Case, no verdict. When it finishes it keeps a small summary, `<workflow>/runs/<id>.json` on the `telemachus/benchmarks` branch (the Setup's hash, the Benchmark, each Case's grades and pass rate, what the Runs measured, the hash of each Case and Grader, and for each Trial its grade, the Grader's output or the judges' reasoning, its measurements and its diff, gzipped and base64 encoded in `diff`). What the judges were shown stays only in the local record, which is what a Calibration Label is made from. `POST /api/benchmark-comparisons` sets two of them of the same Benchmark side by side (`GET /api/benchmark-results?workflow=<id>` lists them), with the Margin (0.1 by default) and Guardrails given then. It pairs only Cases and Graders whose hashes match on both sides, lists the rest as `excluded` (`case-changed`, `grader-changed`, `only-baseline`, `only-candidate`), and says can't tell (`tooFewPairs`) when fewer than two Cases are left. A Comparison is kept in `<candidate workflow>/comparisons/` on the branch, and one made again with other values leaves the earlier one.

**Keeping Trials small.** Once a Trial is graded, its Run record and its Trial repository are deleted: the summary above is what is left of it, and Comparisons and reports need no more. A Trial that could not be graded keeps its Run record to investigate. Tick **Keep Trial detail** on the Measure sheet (`keepTrialRepositories: true` in `POST /api/measurements`) to keep every Trial's Run record, which opens from the report, and its repository, in `.telemachus/worktrees/`, as before.

**Deleting a Measurement.** `DELETE /api/measurements/<id>` deletes a finished one (refused with `measurement-not-finished` while it is measuring: stop it first) and answers `{ "comparisons": [...] }`, the ids of the Comparisons it deleted along with it, as baseline or candidate. Its summary and those Comparisons are removed in one local commit on `telemachus/benchmarks`; then its full record and any kept Trial detail go. Cases, their criteria and Calibration Labels are untouched. Nothing is pushed: the deletion reaches teammates with Share, and a Measurement deleted on one copy stays deleted when it is combined with a copy that did not change it.

**Deleting all of a Workflow's Measurements.** `DELETE /api/measurements?workflow=<id>` does that for every Measurement of one Workflow, in one local commit on `telemachus/benchmarks`, and answers `{ "measurements": [...], "comparisons": [...] }`. It is refused with `measurement-not-finished`, deleting nothing, while any of that Workflow's Measurements is measuring. Cases, their criteria, Calibration Labels and other Workflows' Measurements are kept.

Full records are kept in `.telemachus/measurements/`, git-ignored. Each record keeps the report's validity notes: an uncalibrated judge, Trials it could not grade, infrastructure errors, suspect Cases, Cases every Trial passed, and Cases without a reference.
