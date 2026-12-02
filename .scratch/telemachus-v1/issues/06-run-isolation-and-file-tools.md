# 06: Run isolation and file tools

**What to build:** Each Run works in its own git worktree on its own `telemachus/run-<id>` branch, so it never touches the Operator's working copy and several Runs can run at once. Steps can be granted built-in file tools (read, write, edit, search) that work only inside the Run's worktree. Read-only is the default; writing is an explicit per-Step grant, and file access is limited to the Step's declared path patterns, enforced in Telemachus's own tool code. When a Run completes, the Operator sees its diff in the UI and can discard its branch. Telemachus never merges or pushes.

**Blocked by:** 04: Run a one-Step Workflow

**Status:** resolved

- [x] Every Run gets its own worktree and branch; the Operator's working copy is unchanged after any Run
- [x] Two Runs of the same Workflow can run at the same time without interfering
- [x] File tools are read-only unless the Step grants writing
- [x] Access outside a Step's path patterns or outside the worktree is refused, and the refusal is reported to the model
- [x] The UI shows the diff of a completed Run's branch
- [x] The Operator can discard a Run's branch and worktree from the UI
- [x] No code path merges or pushes; tests assert that no remote or other branch changed

## Comments

Implemented and merged on `integration/telemachus-v1`; code review fixes in `fix/code-review`.
