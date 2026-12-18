# Trials see the Workspace's history up to the case's commit

Seen from inside a **Step**, a **Trial** must not be told apart from an ordinary **Run** ([ADR 0019](0019-benchmark-cases-are-frozen-reference-runs.md)). [ADR 0015](0015-trials-run-in-sealed-history-free-repositories.md) gave each **Trial** one commit with no parent, which kept the answer out of reach but told any model that looked at `git log` that this was no ordinary repository. Since a **Benchmark Case** is a **Reference Run** frozen at the commit it started from, what could give the answer away lies only after that commit: the **Reference Run**'s own branch, the merge that followed, other **Trials**. So a **Trial repository** is a separate clone that holds the whole history of the **Workspace** up to the case's commit and nothing after it: no later commit, no `telemachus/run-*` branch, no other ref, and never `telemachus/benchmarks`. The **Setup** is laid over it as uncommitted changes, as a **Run**'s own edits to a worktree would be. It lies where an ordinary **Run**'s worktree would, on a branch named as that **Run**'s would be.

## Considered Options

- **One commit with no parent** (ADR 0015, which this replaces): no history to search, and no history to look ordinary either; `git log` and `git blame` show a single commit.
- **A worktree of the Workspace**, as for an ordinary **Run**: it shares the **Workspace**'s object store, so any object can be read by its id, later commits and other **Runs**' branches included.
- **A shallow clone of the last commits**: less disk and time on a large repository, but the oldest commit is marked as grafted, and the history is cut where a real one is not.

## Consequences

- A clone of the whole history up to the commit costs disk and time per **Trial** on a large repository. It is temporary: the **Trial repository** is deleted once graded (ADR 0019).
- Whatever was committed before the case's commit is readable. A **Designer** who froze a task whose answer was already committed earlier, and reverted, has frozen a case its **Trials** can look up.
- The clone's `.git` is a folder, where a worktree's is a file pointing at the **Workspace**: a difference a model can still notice.
- [ADR 0017](0017-trial-confinement-by-the-operating-system.md) still confines every process of a **Trial**, and Telemachus still takes its diff with a git directory of its own and moves the repository before grading it.
- Ordinary **Runs** still read other **Runs**' branches. That stays the known gap ADR 0015 named.
