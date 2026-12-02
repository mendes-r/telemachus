# 15: Workflow Versions and Draft Runs

**What to build:** Every Run records the git commit of the Workflow file it used: its Workflow Version. If the Workflow file has uncommitted changes when a Run starts, the Run is a Draft Run: it is allowed, is clearly marked as Draft in the UI and in Run history, and has no Workflow Version.

**Blocked by:** 06: Run isolation and file tools

**Status:** resolved

- [x] Runs of a committed Workflow record its Workflow Version
- [x] Runs started with uncommitted Workflow changes are marked Draft and have no Workflow Version
- [x] Draft Runs are visibly marked in the Run view and in Run history
- [x] Engine tests cover committed, modified and never-committed Workflow files

## Comments

Implemented and merged on `integration/telemachus-v1`; code review fixes in `fix/code-review`.
