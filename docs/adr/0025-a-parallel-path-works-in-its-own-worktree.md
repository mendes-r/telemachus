# A Parallel Path works in its own worktree, and the Joining Step settles conflicts

**Parallel Paths** ([ADR 0024](0024-parallel-paths-start-at-one-step-and-meet-at-one-step.md)) that shared the **Run**'s worktree would overwrite each other's files and test each other's half-done work. So each path that could change files, because a **Step** in it may write files, has the shell or uses an MCP tool, works in a worktree and git branch of its own, made from the **Run**'s branch when the path starts. When all have arrived, Telemachus merges them into the **Run**'s branch, in the order the **Workflow** lists their **Transitions**. Where they conflict, the **Joining Step** settles it: Telemachus tells it which files conflict and doesn't accept its **Output** while a conflict marker is left in one of them.

Telemachus still never merges or pushes a branch of the user's. It merges only a **Run**'s own path branches into that **Run**'s own branch.

## Considered Options

- **One shared worktree, with at most one path that may write**: much simpler, and enough for parallel reviews. It rules out parallel implementation, and can't hold a path that has the shell, since a command can write anything.
- **One shared worktree with no rule**: lost edits, and test results that depend on timing.
- **Pause for the Operator on every conflict**: safest, but no unattended **Run** or **Trial** could get past one.
- **Fail the Run on a conflict**: throws away finished work over what a model can usually settle.

## Consequences

- A **Workflow** in which two or more paths could change files needs a **Joining Step** that may write files. Validation says so.
- A merge without conflicts can still be wrong, and Telemachus doesn't check that. The **Joining Step**'s instruction should, by running the tests for example.
- Some conflicts have no markers: a binary file, or a file one path changed and another deleted. The **Run**'s version is kept, and the **Joining Step** is told, but nothing can check that it acted.
- A **Run**'s branch no longer holds a single commit: the work so far is committed when paths start, and each path's when it arrives.
- Files git ignores, such as `node_modules`, are copied from the **Run**'s worktree into each path's, and never brought back. What a path installs must be installed again after the **Joining Step** starts.
- Stdio MCP servers start in a worktree, so each path that uses them has servers of its own.
- A path that can't change files reads the **Run**'s worktree, which nothing changes while the paths run.
- A path's branch and worktree are removed once merged. If the **Run** ends before that, its work is committed and kept until the **Run** is discarded.
