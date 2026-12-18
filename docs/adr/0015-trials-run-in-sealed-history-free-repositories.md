# Trials run in sealed, history-free repositories

A **Trial** must not see what would let it pass without doing the work: the **Benchmark**'s hidden files, another **Trial**'s solution to the same **Benchmark Case**, or an earlier **Run**'s branch. An ordinary **Run** is a worktree of the **Workspace**'s own repository, so a **Step**'s shell can reach all three with `git log --all` or `git show`. Anthropic reports exactly this leak inflating agent scores ([research note](../research/workflow-benchmarking.md), §1 and §4). So each **Trial** runs in a repository of its own, under `.telemachus/trials/`, that holds a single commit with no parent and no other branches. The commit holds the **Benchmark Case**'s commit, with the **Workflow Version**'s Workflow file, declared skills and Model Profiles laid over it, and `.telemachus/benchmarks/` and `.telemachus/runs/` removed. A **Benchmark Case** with **Starting Files** has their tree in place of a commit's, with the same overlay and removals. The **Grader** copies its hidden files in only after the **Trial** ends. The repository is deleted once it is graded, unless the **Designer** asks to keep it.

## Considered Options

- **A worktree, as for an ordinary Run, with each Trial's branch deleted after grading and the hidden files kept outside git**: less new machinery, but the **Workspace**'s history and every other **Run** branch stay readable, so a later **Trial** can still find an earlier one's answer.
- **A shallow clone of the Case commit**: still carries that commit's tree, including `.telemachus/benchmarks/` when it was committed there, readable through `git show`.

## Consequences

- A **Step** in a **Trial** has no git history: `git log` and `git blame` show one commit. That is a small difference from a real **Run**, and every Benchmark Run report states it.
- **Trials** are the only **Runs** sealed this way. An ordinary **Run** can still read other **Runs**' branches. That is a known gap, left to its own decision, because changing it would change what users see in their repository.
- What this seals is git history and the **Trial** repository's files, not the machine. The repository lies inside the **Workspace**'s folder, so a path out of it leads to the hidden files, other **Trial** repositories and Run records. [ADR 0017](0017-trial-confinement-by-the-operating-system.md) closes that with an operating-system sandbox around a **Step**'s shell, a **Trial**'s stdio MCP servers and its **Grader**. An unconfined **Benchmark Run** confines nothing.
- Telemachus takes a **Trial**'s diff with a git directory of its own beside the repository, never the repository's `.git`: what a **Trial** configures there would otherwise be run by Telemachus, outside any sandbox. That directory then replaces the **Trial**'s `.git`.
- A **Trial**'s Run record names its **Trial** repository rather than a `telemachus/run-<id>` branch of the **Workspace**. What survives the repository is its diff against the **Benchmark Case**'s commit, kept with the **Benchmark Run**.

## Superseded by ADR 0020

A **Trial repository** now holds the **Workspace**'s history up to the **Benchmark Case**'s commit, with the **Setup** as uncommitted changes, so that a **Trial** looks like an ordinary **Run** ([ADR 0020](0020-trials-see-history-up-to-the-case-commit.md)). This ADR describes the code until that lands, and is deleted with it.
