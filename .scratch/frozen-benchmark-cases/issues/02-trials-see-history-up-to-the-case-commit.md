# 02: Trials see the real history up to the case's commit

**What to build:** A **Trial repository** becomes a separate clone that holds the **Workspace**'s history up to the **Benchmark Case**'s commit and nothing after it, with no shared object store. It lies where an ordinary **Run**'s worktree would, on a branch named as an ordinary **Run**'s would be, with the **Setup** laid over it as uncommitted changes. Seen from inside a **Step**, it looks like an ordinary **Run**'s worktree. **Trial Confinement** (ADR 0017), the diff taken with Telemachus's own git directory and the move before grading keep working. See ADR 0020.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] In a **Trial**, `git log` shows the **Workspace**'s history up to the case's commit
- [ ] No later commit, no `telemachus/run-*` branch, no `telemachus/benchmarks` and no other ref is present, and an object of a later commit cannot be read by its id
- [ ] The repository's path and branch name follow those of an ordinary **Run**; the **Setup**'s files show as uncommitted changes
- [ ] `.telemachus/runs/` is not in the tree
- [ ] A **Trial**'s Run record is still kept apart from ordinary Run records and does not appear in **Run mode**
- [ ] The existing confinement tests still pass
- [ ] ADR 0015 deleted; `docs/benchmarks.md` and the comments that cite ADR 0015 point at ADR 0020; `npm run check` passes
