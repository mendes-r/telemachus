# 08: Trials with Parallel Paths

**What to build:** A Workflow with Parallel Paths can be measured.

A Trial works in a confined clone of its own, and Telemachus reads it with a git directory the Trial can't reach (`trial-repository.ts`, ADR 0017). A linked worktree shares its repository's `.git`, which a Trial can write to. To settle first: a separate clone per path or a linked worktree, and how Telemachus merges without running anything the Trial configured.

**Blocked by:** 07

**Status:** resolved

- [x] The choice above is recorded in ADR 0017 or 0025.
- [x] Each path's processes reach only that path's files, under the Trial's one time limit.
- [x] Nothing a Trial writes in a git configuration, hook or attribute runs outside the sandbox during a merge.
- [x] The Grader sees the joined result.
- [x] Measurements of such Workflows are no longer refused.
- [x] A Benchmark of the same work in sequence and in parallel shows the difference in duration.
