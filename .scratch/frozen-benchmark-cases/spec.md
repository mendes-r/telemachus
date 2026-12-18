# Frozen Benchmark Cases: measure a Workflow on the work it was really given

Status: ready-for-agent

Read first: [GLOSSARY.md](../../GLOSSARY.md) (**Reference Run**, **Benchmark**, **Benchmark Case**, **Simulated Operator**, **Trial**, **Trial repository**, **Setup**), [ADR 0019](../../docs/adr/0019-benchmark-cases-are-frozen-reference-runs.md) and [ADR 0020](../../docs/adr/0020-trials-see-history-up-to-the-case-commit.md). ADR 0017 (Trial Confinement) still holds. ADR 0015 and parts of ADR 0018 are superseded. Tickets go in `issues/`.

## Problem Statement

A **Designer** who wants to know whether a change to a **Workflow** made it better has to invent **Benchmark Cases** by hand: a commit or a folder of **Starting Files**, the **Run Inputs**, a **Grader**. Those are made-up problems, not the work the team really gives the **Workflow** in its own repository, and writing them is slow enough that few get written.

The measurement itself can also be gamed by the model without anyone noticing. A **Trial** today is recognisable from inside a **Step**: its repository has a single commit with no history, it sits under a folder named `trials`, an **Operator Question** comes back "not answered: no Operator was available", and if **Benchmarks** were committed beside the code a later **Trial** could find them in its history. A model that can tell it is being benchmarked may behave differently than it does on real work, so the **Verdict** says less than it seems to.

Finally, a **Setup** can only be read from the working copy, so measuring an older version means checking it out, and every **Benchmark Run** keeps a full copy of the **Setup**'s files.

## Solution

The **Designer** flags a **Run** as a **Reference Run** before it starts and writes what a good result is for that task. The **Run** goes on exactly like any other. When it finishes, its **Grader** grades it, the **Designer** gives their own grade, and then freezes it as a **Benchmark Case** of that **Workflow**, or discards it. The case is the commit the **Run** started from and the **Run Inputs** it was given. Each later version of the **Workflow**, read from the working copy or from any commit, can be measured on every case frozen so far, and two such measurements compared as today.

Inside a **Trial**, nothing gives the benchmark away. The repository has the **Workspace**'s real history up to the case's commit, lies where a **Run**'s worktree would, on a branch named as a **Run**'s would be. A **Simulated Operator** answers **Operator Questions**, briefed with what the **Designer** answered during the **Reference Run**. **Benchmarks** are kept on an orphan branch, `telemachus/benchmarks`, that no **Trial** can reach. Telemachus fetches it, shows what is shared and what is not, pushes it when the **Designer** clicks Share, and combines diverged copies.

Storage is small: cases and summaries are small files, repository states are git refs, **Setups** are commit ids or git trees, and a **Trial** keeps only its measurements, grade, the **Grader**'s reasoning and a compressed diff.

## User Stories

### Reference Runs

1. As a **Designer**, I want to flag a **Run** as a **Reference Run** when I start it, so that its task becomes a **Benchmark Case** of its **Workflow** when it finishes.
2. As a **Designer**, I want to write the criteria of a good result when I flag the **Reference Run**, before I see its result, so that the criteria are not bent to what the **Run** produced.
3. As a **Designer**, I want to choose the kind of **Grader** for the case (a check command, an **Output Field** rule, or a **Judge Grader** rubric), so that each task is judged in the way that fits it.
4. As an **Operator**, I want a **Reference Run** to behave exactly like an ordinary **Run** (same **Run panel**, same **Operator Questions**, same **Guards**), so that what is frozen is a real piece of work.
5. As a **Designer**, I want a **Reference Run** to be graded automatically when it finishes, so that I do not have to grade it myself first.
6. As a **Designer**, I want to give my own grade (a **Calibration Label**) to the **Reference Run**'s result, so that later I can see whether the **Judge Grader** agrees with me.
7. As a **Designer**, I want to edit the criteria before freezing, so that a badly worded rubric does not become permanent.
8. As a **Designer**, I want to discard a **Reference Run** instead of freezing it, so that a **Run** that went wrong or a badly worded task does not pollute the **Benchmark**.
9. As a **Designer**, I want a failed **Reference Run** to be freezable, so that the tasks a **Workflow** fails on become cases it is measured on.
10. As a **Designer**, I want a **Draft Run** to be flaggable as a **Reference Run**, so that I can collect cases while I am still changing the **Workflow**.
11. As a **Designer**, I want ordinary **Runs** never to be graded, so that no judge cost is spent on **Runs** I did not flag.
12. As a **Designer**, I want a finished **Reference Run** that I have not yet frozen or discarded to be listed as waiting for me, so that I do not forget it.

### Benchmarks

13. As a **Designer**, I want each **Workflow** to have one **Benchmark** that grows by one case per freeze, so that I never have to create or name a **Benchmark**.
14. As a **Designer**, I want to see every case of the open **Workflow**'s **Benchmark**, with its task, its start commit and the **Reference Run**'s grade and measurements, so that I know what my **Workflow** is measured on.
15. As a **Designer**, I want to open a case and see what the **Reference Run** did, so that I remember what the task was about.
16. As a **Designer**, I want to edit a case's criteria after it is frozen, knowing that earlier **Benchmark Runs** are then excluded from comparisons on that case, so that I can fix a rubric without being misled.
17. As a **Designer**, I want to remove a case, so that a task that no longer matters stops being measured.
18. As a **Designer**, I want to set the **Benchmark**'s settings (time limit, network hosts, environment variables, **Judge Panel**, **Margin** default, **Simulated Operator**) in **Benchmark mode**, so that they apply to every case of the **Workflow**.
19. As a **Designer**, I want a case whose **Run Inputs** no longer fit the version being measured to be listed as excluded rather than dropped, so that changing a **Workflow**'s inputs does not lose my cases.
20. As a **Designer**, I want a **Benchmark** to follow its **Workflow** when I rename it, so that renaming does not lose my cases.
21. As a **Designer**, I want to be asked whether to keep a **Workflow**'s **Benchmark** when I delete the **Workflow**, so that I do not lose cases by accident.

### Measuring

22. As a **Designer**, I want to measure the working copy's **Setup** on every case of the **Benchmark**, so that I can check a change before committing it.
23. As a **Designer**, I want to measure the **Setup** of any commit without checking it out, so that I can measure an older version or one on another branch.
24. As a **Designer**, I want two **Setups** with the same content to count as the same, whether read from a commit or from the working copy, so that I do not measure the same thing twice.
25. As a **Designer**, I want a **Benchmark Run** from a commit to be labelled with that commit, so that I know which version it measured.
26. As a **Designer**, I want each case run several times per **Setup**, so that the **Verdict** rests on repeated **Trials** rather than one sample.
27. As a **Designer**, I want to compare two **Benchmark Runs** of the same **Workflow** as today, paired case by case, so that I get a **Verdict**.
28. As a **Designer**, I want to see, for one case, every **Benchmark Run**'s **Trials** on it beside the **Reference Run**'s numbers, so that I can follow one task across versions.
29. As a **Designer**, I want the **Reference Run**'s numbers shown only as a reference and never used in the **Verdict**, so that one sample does not decide.
30. As a **Designer**, I want to keep a **Trial**'s full Run record and repository when I ask for it when starting a **Benchmark Run**, so that I can investigate a surprising result.

### Not knowing it is a benchmark

31. As a **Designer**, I want a **Trial** to see the **Workspace**'s real git history up to the case's commit, so that `git log` and `git blame` look like an ordinary **Run**'s.
32. As a **Designer**, I want a **Trial** to see nothing committed after the case's commit, no other **Run**'s branch and no `telemachus/benchmarks`, so that it cannot find the answer.
33. As a **Designer**, I want a **Trial**'s repository to lie where an ordinary **Run**'s worktree would, on a branch named as a **Run**'s would be, so that paths do not give it away.
34. As a **Designer**, I want the **Setup** laid over a **Trial**'s repository as uncommitted changes, so that the repository looks like a fresh worktree with the **Workflow**'s files.
35. As a **Designer**, I want a **Simulated Operator** to answer a **Trial**'s **Operator Questions**, briefed with the **Reference Run**'s questions and **Answers**, so that a **Step** that asks gets an answer like a person's.
36. As a **Designer**, I want no prompt, tool description, tool result or path a **Trial**'s model receives to mention a benchmark, a trial, a grader or an unavailable **Operator**, so that the model has no reason to suspect it is measured.
37. As a **Designer**, I want a **Trial**'s **Guards** approved automatically, invisibly to its **Steps**, so that approvals do not give it away.
38. As a **Designer**, I want **Trial Confinement** to keep working as today, so that a **Trial** still cannot read outside its repository.

### Sharing with the team

39. As a member of the team, I want Telemachus to fetch `telemachus/benchmarks` from the **Workspace**'s remote when **Benchmark mode** opens, so that I see cases my teammates froze.
40. As a member of the team, I want **Benchmark mode** to say where the **Benchmark** is kept, how many cases are not shared and how many came from teammates, so that I understand the branch without reading git.
41. As a **Designer**, I want a Share button that pushes `telemachus/benchmarks` and nothing else, so that I can share cases without using git.
42. As a member of the team, I want two diverged copies of `telemachus/benchmarks` combined automatically, so that cases frozen at the same time on two machines are both kept.
43. As a **Designer**, I want to choose a side when the same case was edited on both copies, so that a real conflict is decided by a person.
44. As a member of the team, I want to measure a teammate's case when I have its start commit, and see "reference result not on this machine" when I do not have the **Reference Run**'s result, so that a missing reference never stops a measurement.
45. As a member of the team, I want a case whose start commit I do not have to be listed as unavailable, so that I know to fetch.
46. As a member of the team, I want my working copy and my own branches never touched by any of this, so that **Benchmarks** stay out of my way.
47. As a new user, I want the README and `docs/` to explain the branch, so that I know it is there and how to share it.

### Cleaning up

48. As a **Designer**, I want hand-written cases and **Starting Files** gone from **Benchmark mode**, so that there is one way to make a case.
49. As a **Designer**, I want existing hand-written **Benchmarks**, their **Benchmark Runs** and legacy two-sided records removed, so that nothing half-supported remains.

## Implementation Decisions

- **One Benchmark per Workflow.** A **Benchmark** is addressed by its **Workflow**, not by a name of its own. Its **Run Inputs** are the **Workflow**'s; the separate input declaration of a **Benchmark** goes. Its settings keep the existing fields (allowed hosts, allowed environment, time limit, judges, calibration thresholds) and gain the **Margin** default and the **Simulated Operator**'s **Model Profile**.
- **The benchmarks branch is a store module.** A new deep module owns `telemachus/benchmarks`: read a **Workflow**'s **Benchmark**, write a case, settings or a **Benchmark Run** summary as one commit, fetch, report sharing status (ahead, behind, diverged), push, and combine diverged copies. It writes with git's plumbing (blobs, trees, commits, ref updates) and never checks out, touches the index or the working copy, or reads the machine's git configuration beyond what git needs to reach the remote. Layout on the branch: one folder per **Workflow**, holding its settings, one file per case named by its id, hidden **Grader** files beside the case, and one summary per **Benchmark Run** named by its id. A combine takes every file from both sides; only a file changed on both sides is a conflict, reported to the caller to resolve. Push and combine apply to this branch only (AGENTS.md exception, ADR 0019).
- **Case file.** Start commit, **Run Inputs**, the **Grader** (existing grader kinds unchanged), the **Reference Run**'s grade and the **Grader**'s reasoning, the **Calibration Label**, the **Reference Run**'s measurements (cost, **Turns**, duration, **Visits**) and its **Operator Questions** and **Answers**. The case's hash, used to pair **Trials** in a **Comparison**, covers start commit, **Run Inputs** and **Grader**; not the reference data. Repository states are refs: `refs/telemachus/cases/<id>/start` and `refs/telemachus/cases/<id>/result` (the **Reference Run**'s last commit). These refs are local and never pushed.
- **Reference Run flag.** Starting a **Run** takes an optional reference request holding the criteria. The Run record says it is a **Reference Run**. When it ends (succeeded or failed), the engine grades it with its **Grader** against its own worktree, outside any **Trial** machinery, and records the grade. Freeze and discard are engine operations; freeze writes the case to the branch and the refs. A **Reference Run** not yet frozen or discarded is listed as such. The flag is never visible to the **Run**'s model.
- **Setup from a commit.** The **Setup** module reads a **Setup** either from the working copy or from a given commit (with `git show`-style reads, never a checkout). The content hash is unchanged in definition, so both readings of identical content agree. A **Setup** from a commit is stored as its commit id; one from the working copy is written as a git tree under `refs/telemachus/setups/<hash>`. The copy under `.telemachus/benchmark-runs/<id>/setup/` goes, and the endpoint that opens a stored **Setup** reads from the commit or tree.
- **Trial repository.** Replaces the single-parentless-commit builder: a separate clone that copies only objects reachable from the case's start commit (no shared object store, no alternates), with no ref but one branch named as an ordinary **Run**'s, placed where an ordinary **Run**'s worktree is placed. The **Setup** is written over it as uncommitted changes. The removal of `.telemachus/runs/` from the tree stays. ADR 0017's confinement, own-git-directory diff and move-before-grading are kept. The **Trial**'s Run record is kept apart from ordinary Run records as today, so a **Trial** does not appear in Run mode.
- **Simulated Operator.** A new answerer behind the existing **Operator Questions** seam: in a **Trial**, a question is sent to the **Simulated Operator**'s **Model Profile** with the case's task, the **Reference Run**'s questions and **Answers** and the question, and its reply is given back as an ordinary answered **Answer**. The `no-operator` outcome and its text never reach a **Trial**'s model. If the **Simulated Operator** fails, the **Trial** fails as an infrastructure failure, not as the **Workflow**'s failure.
- **Leaks audit.** Every string the engine gives a **Trial**'s model (system text, tool descriptions, tool results, error texts, paths) is free of benchmark vocabulary; this is a tested property, not a review item.
- **Trial retention.** After grading, a **Trial** keeps measurements, grade, **Grader** reasoning and its diff (compressed) in the **Benchmark Run**'s summary; its full Run record and **Trial repository** are deleted unless the **Benchmark Run** was started with "keep Trial detail".
- **Comparison.** Unchanged in statistics. It pairs by case hash and **Grader** hash as today, now within one **Workflow**'s **Benchmark**. Legacy two-sided **Benchmark Runs** and their code are removed.
- **Server API.** Run start accepts the reference request; new operations to freeze, discard and edit criteria; **Benchmark** read and settings write by **Workflow**; case remove; sharing status, fetch, Share and conflict resolution; **Benchmark Run** start accepts a commit for the **Setup**. Case authoring endpoints for hand-written cases and **Starting Files** go.
- **UI.**
  - Run mode's start sheet gets a "Reference Run" switch that reveals the criteria (**Grader** kind and its fields).
  - A finished **Reference Run** shows its grade and a freeze dialog: edit criteria, give the **Calibration Label**, Freeze or Discard.
  - **Benchmark mode**: the Benchmarks band becomes the open **Workflow**'s cases; a status line at the top names the branch, cases not shared, cases from teammates, and a Share button; a conflict opens a pick-a-side sheet. The Measure wizard gains a **Setup** source: working copy or a commit. The case form and **Starting Files** editor go.
  - Update `guide-know-how.md` and the `SECTIONS` of its test for every label added, renamed or removed.
- **Removal.** Delete **Starting Files** support, hand-written case authoring, `.telemachus/benchmarks/`, `.telemachus/benchmark-runs/`, `.telemachus/benchmark-results/` handling and the repository's own copies of them (`best-benchmark`, Benchmark Run `0bed261c…`). No migration.
- **Docs.** Update README (where **Benchmarks** live, Share, the branch), `docs/benchmarks.md`, delete ADR 0015 and fold ADR 0018's superseded parts once the code lands.

## Testing Decisions

- A good test drives Telemachus from the outside and asserts what a **Designer**, an **Operator** or a **Trial**'s model would observe: Run records, **Benchmark Run** records, the git state of the **Workspace** and of a remote, and the messages the scripted model received. It does not assert on internal module calls.
- **Engine seam (main).** `openEngine` with `test/support/benchmark-fixture.ts` (a real temporary git **Workspace** and a `ScriptedChatModel`), as in `benchmark-run.test.ts`, `benchmark-trials.test.ts` and `benchmark-confinement.test.ts`. Covers:
  - flag, grade, label, freeze and discard of a **Reference Run**, including a failed one and a **Draft Run**; ordinary **Runs** are never graded;
  - the branch: a freeze is one commit on `telemachus/benchmarks`, the working copy, index, `HEAD` and every other branch unchanged;
  - fetch, Share and combine against a bare repository in a temp directory as the remote, including a same-case conflict;
  - **Trial repository** shape: `git log` shows the history up to the case's commit, no later commit, no `telemachus/run-*`, no `telemachus/benchmarks`, no object of a later commit readable by id, the **Setup** as uncommitted changes, the path and branch name of an ordinary **Run**;
  - the **Simulated Operator** answers, briefed with the **Reference Run**'s questions and **Answers**;
  - the leaks audit: across a **Trial** that asks a question, runs tools and fails a tool call, nothing the scripted model received contains benchmark vocabulary, `.telemachus/trials`, or the no-operator text;
  - **Setup** from a commit and from the working copy give the same hash for the same content, and no file copy is stored;
  - retention: only the summary survives by default, everything with "keep Trial detail";
  - **Comparison** of two **Benchmark Runs** over cases frozen at different commits, and exclusion of a case whose criteria changed or whose **Run Inputs** no longer fit.
- **Server seam.** Extend `test/server/benchmarks-api.test.ts` and `test/server/runs-api.test.ts` for the HTTP contract only.
- **UI seam.** The existing view-model tests (`benchmark-mode`, `benchmark-bands-model`, `benchmark-settings-form`, `compare-sheet`), Playwright e2e for the Reference Run switch, the freeze dialog and the Share status line, and `test/ui/guide-know-how.test.ts`.
- Tests of removed behaviour are deleted, not rewritten: `benchmark-starting-files`, `benchmark-case-form`, and the hand-written case parts of `benchmark-editing` and `example-benchmarks`.
- `npm run check` and `npm run test:e2e` pass. The smoke tests are not run.

## Out of Scope

- Harbor, containers, or any export or import of cases in another format (ADR 0019).
- Freezing a **Run** that was not flagged before it started.
- Copying a **Benchmark** into another **Workspace**.
- Telemachus pushing or merging anything but `telemachus/benchmarks`.
- Sealing ordinary **Runs** from each other's branches (the known gap of ADR 0015/0020).
- Hiding that a **Trial repository**'s `.git` is a folder rather than a worktree's file.
- A command-line interface for **Benchmarks**.
- Changes to the **Verdict**'s statistics, **Margin**, **Guardrails** or **Judge Panel** voting.

## Further Notes

- A teammate's **Reference Run** result exists only where it was frozen: the case's `result` ref is local. The UI says so instead of failing.
- Anything committed before a case's start commit is readable by its **Trials** (ADR 0020). The freeze dialog may warn when the **Reference Run**'s result already appears in earlier history, if that turns out cheap to detect; otherwise it is documented.
- A clone of full history per **Trial** costs time and disk on large repositories; it is temporary. Measure it on a large repository before tuning.
- Delete `.scratch/frozen-benchmark-cases/` in the change that resolves its last ticket.
