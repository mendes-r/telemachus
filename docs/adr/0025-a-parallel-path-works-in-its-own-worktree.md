# A Parallel Path works in its own worktree, and the Joining Step settles conflicts

**Parallel Paths** ([ADR 0024](0024-parallel-paths-start-at-one-step-and-meet-at-one-step.md)) that shared the **Run**'s worktree would overwrite each other's files and test each other's half-done work. So each path that could change files, because a **Step** in it may write files, has the shell or uses an MCP tool, works in a worktree and git branch of its own, made from the **Run**'s branch when the path starts. When all have arrived, Telemachus merges them into the **Run**'s branch, in the order the **Workflow** lists their **Transitions**. Where they conflict, the **Joining Step** settles it: Telemachus tells it which files conflict and doesn't accept its **Output** while a conflict marker is left in one of them.

Telemachus still never merges or pushes a branch of the user's. It merges only a **Run**'s own path branches into that **Run**'s own branch.

In a **Trial** each path works in a separate clone instead of a linked worktree, and is merged by a git inside the **Trial**'s sandbox: [ADR 0017](0017-trial-confinement-by-the-operating-system.md) says why.

## Nested git repositories

git keeps none of the files of a repository inside another (a populated submodule, a clone a **Step** made, a `git init`), so no merge brings them. What a path does in one is still never lost silently:

- A path gets a copy of each nested repository in the **Run**'s worktree, with its history. When the paths have arrived, Telemachus compares each with what the path was given.
- One that a single path changed, made or removed, or that several left the same, takes its place in the **Run**'s worktree, files and history.
- When several changed it differently, the first path's stands there, and another's is put beside it, in the folder `<name>~<first Step of the path>`. So is one that other files are in the way of. The **Joining Step** is told both places, as with any conflict, and Run mode shows them to the **Operator**. If one path removed what another changed, the changed one stays.
- When the **Run** ends before its paths join, a path with such changes keeps its worktree, and the **Run**'s record and Run mode say that they are only there.
- One without a commit can't be listed in the **Run**'s branch, so it is left out of the commit, and the rest is committed. It is treated as above otherwise.

Telemachus never merges two versions of a nested repository: they can be on unrelated histories, and it would run git with a configuration a **Step** wrote. Its git looks into none, for that reason: it stages a worktree without them, then lists each at its commit.

A **Run**'s branch still holds only the commit a nested repository is at. Its files are in the **Run**'s worktree, for as long as that is kept.

## A Workflow edited while its Run is paused

A paused **Run** goes on with the **Workflow** as it is then, so an edit can change which paths could change files, and which there are.

- A path that could not change files when it started, and now can, gets its worktree before its next **Step** runs. Nothing changes the **Run**'s own while paths are under way, so it is still the one they started from. A path that has a worktree and may no longer write is merged like any other.
- A path added to those under way is taken the next time they start.
- An edit that takes away where the **Run** is, such as the first **Step** of a path under way, their **Joining Step** or the approval that is waited for, is refused when the **Operator** goes on. The **Run** stays paused, and says what to put back. LangGraph would otherwise end the **Run** there as succeeded, with **Steps** left out. This holds for a **Run** without **Parallel Paths** too.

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
- A nested repository counts as changed when any of its files, its current commit, a branch, tag or stash, or its configuration is: what a path only staged, and is in no file any more, doesn't bring it back. One that the Workspace's `.gitignore` covers is an ignored file like any other, copied to each path and never brought back. A linked worktree of another repository is copied as files, without its history.
- A repository a path makes in a folder whose files the **Run**'s branch already holds brings those files, but not its history.
- A path's branch and worktree are removed once merged. If the **Run** ends before that, its work is committed and kept until the **Run** is discarded. A path that changed nothing leaves nothing to keep.
- What a path's files hold is merged, whatever its **Steps** did with git: commits, another branch checked out, a merge left half done. Telemachus commits it to the path's own branch, without running the user's hooks or asking for a signature.
- The merges are made in git's object store with `git merge-tree`, and the **Run**'s branch and files then move to the result in one step. So a **Run** stopped halfway has its paths unmerged, not half merged. This needs git 2.38 or newer, and a **Run** that would need it is refused on an older one.
- Of the ignored files, Telemachus's own (anything under a `.telemachus` folder) and other git worktrees are not copied. A link is copied as a link, and one that leads into the **Run**'s worktree by its full path is made to lead into the copy.
