# 07: Shell tool

**What to build:** A Step can be granted a shell tool. Its commands run inside the Run's worktree using a POSIX shell. If no POSIX shell is available (for example Windows without Git Bash or WSL), Telemachus says so clearly before a Run that needs it starts, rather than failing mid-Run. Steps without the grant can't run commands.

**Blocked by:** 06: Run isolation and file tools

**Status:** resolved

- [x] The shell tool is offered only to Steps that grant it
- [x] Commands run with the Run's worktree as working directory
- [x] A missing POSIX shell is reported clearly before the Run starts
- [x] Command output and exit codes are returned to the model and shown in the Run view
- [x] Engine tests cover a granted Step, a denied Step, and missing-shell detection

## Comments

Implemented and merged on `integration/telemachus-v1`; code review fixes in `fix/code-review`.
