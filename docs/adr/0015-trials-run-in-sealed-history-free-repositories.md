# Trials run in sealed, history-free repositories

A **Trial** must not see what would let it pass without doing the work: the **Benchmark**'s hidden files, another **Trial**'s solution to the same **Benchmark Case**, or an earlier **Run**'s branch. An ordinary **Run** is a worktree of the **Workspace**'s own repository, so a **Step**'s shell can reach all three with `git log --all` or `git show`. Anthropic reports exactly this leak inflating agent scores ([research note](../research/workflow-benchmarking.md), §1 and §4). So each **Trial** runs in a repository of its own, under `.telemachus/trials/`, that holds a single commit with no parent and no other branches. The commit holds the **Benchmark Case**'s commit, with the **Workflow Version**'s Workflow file, declared skills and Model Profiles laid over it, and `.telemachus/benchmarks/` and `.telemachus/runs/` removed. A **Benchmark Case** with **Starting Files** has their tree in place of a commit's, with the same overlay and removals. The **Grader** copies its hidden files in only after the **Trial** ends. The repository is deleted once it is graded, unless the **Designer** asks to keep it.

## Considered Options

- **A worktree, as for an ordinary Run, with each Trial's branch deleted after grading and the hidden files kept outside git**: less new machinery, but the **Workspace**'s history and every other **Run** branch stay readable, so a later **Trial** can still find an earlier one's answer.
- **A shallow clone of the Case commit**: still carries that commit's tree, including `.telemachus/benchmarks/` when it was committed there, readable through `git show`.

## Consequences

- A **Step** in a **Trial** has no git history: `git log` and `git blame` show one commit. That is a small difference from a real **Run**, and every Benchmark Run report states it.
- **Trials** are the only **Runs** sealed this way. An ordinary **Run** can still read other **Runs**' branches. That is a known gap, left to its own decision, because changing it would change what users see in their repository.
- What is sealed is git history and the **Trial** repository's files, not the machine. The repository lies inside the **Workspace**'s folder, and a shell is not confined to it: a **Step** that follows a path out can still read the hidden files, other **Trial** repositories and Run records. Closing that needs an operating-system sandbox: see [ADR 0017](0017-trial-confinement-by-the-operating-system.md).
- A **Trial**'s Run record names its **Trial** repository rather than a `telemachus/run-<id>` branch of the **Workspace**. What survives the repository is its diff against the **Benchmark Case**'s commit, kept with the **Benchmark Run**.
