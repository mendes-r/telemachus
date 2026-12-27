# 02: The engine runs Parallel Paths

**What to build:** Paths run at the same time, each at its own pace, and the Joining Step waits for those that were started. All use the Run's worktree for now.

Each path is a LangGraph subgraph. Two traps:

- `retry`, `next`, `previous`, `limit` and `exhausted` in the graph state hold one value for the Run, and their reducers let the last write win without an error. Each path needs its own.
- A subgraph hands back its whole state. The `{...a, ...b}` reducers would then put a path's old copy of another path's Output over the new one. A path must hand back only what its own Steps changed.

**Blocked by:** 01

**Status:** resolved

- [x] A fast path's second Step starts while a slow path's first is still running.
- [x] Only the paths the Output picked start, and the Joining Step waits for no other.
- [x] In a loop around the parallel part, the Joining Step never receives an earlier round's Output from a path not started this time.
- [x] A Step that fails the Run stops the others at once; they are measured, and are not shown as failed.
- [x] `runState` matches each event to its own Step's Visit, not to the last one, and old records fold as before.
- [x] A Kept Context and a Context Bound inside a path work as they do outside.
