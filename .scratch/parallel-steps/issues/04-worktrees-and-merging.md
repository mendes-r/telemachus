# 04: A worktree per path, and merging

**What to build:** Paths that could change files work apart, and their work is brought together before the Joining Step starts.

A Step with the shell may commit, or switch branches, in its worktree: merge what the worktree holds, whatever its branch says. The merge is a graph node of its own, so a retry of the Joining Step doesn't merge again. MCP servers are started once per Run today (`startMcpHost`).

**Blocked by:** 02, 03

**Status:** resolved

- [x] Only paths that could change files get a worktree; the others read the Run's.
- [x] File tools, shell and stdio MCP servers of a path all work in its worktree.
- [x] Ignored files are copied in, and never come back.
- [x] Changes that don't conflict are all in the Run's diff. The order of merging doesn't depend on which path finished first.
- [x] A Joining Step that leaves a conflict marker is tried again, told where; out of attempts, the Run pauses.
- [x] Conflicts without markers are named to the Joining Step.
- [x] A pause and a restart keep every path's work.
- [x] Merged branches are removed; those of a Run that ended before joining are kept, and go when it is discarded.
- [x] No branch but the Run's own is ever changed, and a test says so.
- [x] README, AGENTS.md and the comments that say Telemachus never merges say what it does merge.
